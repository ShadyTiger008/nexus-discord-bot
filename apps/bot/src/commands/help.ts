import {
  ApplicationCommandOptionType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { Command } from './types.js';

export const helpData = new SlashCommandBuilder()
  .setName('help')
  .setDescription('See what Nexus can do.')
  .setContexts(InteractionContextType.Guild)
  .toJSON();

/** One line per command or subcommand, built from the registered definitions so it cannot go stale. */
export function helpText(commands: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[]) {
  return commands
    .map((c) => {
      const subs = (c.options ?? []).filter(
        (o) => o.type === ApplicationCommandOptionType.Subcommand,
      );
      if (subs.length === 0) return `\`/${c.name}\` ${c.description}`;
      return subs.map((s) => `\`/${c.name} ${s.name}\` ${s.description}`).join('\n');
    })
    .join('\n\n');
}

export function createHelpCommand(
  commands: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[],
): Command {
  return {
    data: helpData,
    // No database work, so this replies directly.
    async execute(i) {
      await i.reply({
        embeds: [new EmbedBuilder().setTitle('Nexus commands').setDescription(helpText(commands))],
        flags: MessageFlags.Ephemeral,
      });
    },
  };
}
