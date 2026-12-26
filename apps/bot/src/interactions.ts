import {
  MessageFlags,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { RateLimiter } from '@nexus/core';
import type { Logger } from '@nexus/shared';
import { actorFromInteraction } from './actor.js';
import type { Command, ComponentHandler } from './commands/types.js';
import { toUserMessage } from './errors.js';

export interface InteractionRouterDeps {
  commands: ReadonlyMap<string, Command>;
  components: ReadonlyMap<string, ComponentHandler>;
  /** Slash commands and modal submits (they write data). */
  limiter: RateLimiter;
  /** Autocomplete, buttons and selects: cheaper, higher allowance so paging feels instant. */
  lightLimiter: RateLimiter;
  log: Logger;
}

type Repliable =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | StringSelectMenuInteraction
  | ModalSubmitInteraction;

export function createInteractionRouter({
  commands,
  components,
  limiter,
  lightLimiter,
  log,
}: InteractionRouterDeps) {
  async function respondError(i: Repliable, content: string): Promise<void> {
    try {
      if (i.deferred || i.replied) await i.followUp({ content, flags: MessageFlags.Ephemeral });
      else await i.reply({ content, flags: MessageFlags.Ephemeral });
    } catch (err) {
      // Interaction expired (3s) or channel gone. Nothing more to tell the user; keep the record.
      log.warn({ err, kind: i.type }, 'failed to deliver error response');
    }
  }

  async function runCommand(i: ChatInputCommandInteraction): Promise<void> {
    const command = commands.get(i.commandName);
    if (command === undefined) {
      log.warn({ command: i.commandName }, 'unknown command received');
      await respondError(i, 'That command is not available.');
      return;
    }
    if (!limiter.tryConsume(i.user.id)) {
      await respondError(i, 'You are using commands too quickly. Please slow down.');
      return;
    }
    try {
      await command.execute(i, actorFromInteraction(i));
    } catch (err) {
      await respondError(i, toUserMessage(err, log));
    }
  }

  async function runAutocomplete(i: AutocompleteInteraction): Promise<void> {
    const command = commands.get(i.commandName);
    // Autocomplete must always answer within 3s; an empty list is the safe failure mode.
    if (command?.autocomplete === undefined || !lightLimiter.tryConsume(i.user.id)) {
      await i.respond([]).catch((err: unknown) => log.warn({ err }, 'autocomplete respond failed'));
      return;
    }
    try {
      await command.autocomplete(i, actorFromInteraction(i));
    } catch (err) {
      log.error({ err, command: i.commandName }, 'autocomplete failed');
      await i
        .respond([])
        .catch((e: unknown) => log.warn({ err: e }, 'autocomplete respond failed'));
    }
  }

  async function runComponent(
    i: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction,
  ): Promise<void> {
    const [prefix = '', ...parts] = i.customId.split(':');
    const handler = components.get(prefix);
    const supported =
      handler !== undefined &&
      (i.isModalSubmit()
        ? handler.modal !== undefined
        : i.isButton()
          ? handler.button !== undefined
          : handler.select !== undefined);
    if (!supported) {
      await respondError(i, 'This control is no longer available. Please run the command again.');
      return;
    }
    if (!(i.isModalSubmit() ? limiter : lightLimiter).tryConsume(i.user.id)) {
      await respondError(i, 'You are doing that too quickly. Please slow down.');
      return;
    }
    try {
      const actor = actorFromInteraction(i);
      if (i.isModalSubmit()) await handler.modal?.(i, actor, parts);
      else if (i.isButton()) await handler.button?.(i, actor, parts);
      else await handler.select?.(i, actor, parts);
    } catch (err) {
      await respondError(i, toUserMessage(err, log));
    }
  }

  return async function route(interaction: Interaction): Promise<void> {
    if (interaction.isChatInputCommand()) return runCommand(interaction);
    if (interaction.isAutocomplete()) return runAutocomplete(interaction);
    if (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) {
      return runComponent(interaction);
    }
  };
}
