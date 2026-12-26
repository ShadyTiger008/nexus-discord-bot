import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
  StringSelectMenuInteraction,
} from 'discord.js';
import type { Actor, GuildService, MusicService, NoteService, TodoService } from '@nexus/core';

export interface CommandDeps {
  guilds: GuildService;
  music: MusicService;
  notes: NoteService;
  todos: TodoService;
}

export interface Command {
  readonly data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: ChatInputCommandInteraction, actor: Actor): Promise<void>;
  autocomplete?(interaction: AutocompleteInteraction, actor: Actor): Promise<void>;
}

/**
 * Handles buttons, selects and modals whose customId is `<prefix>:<part>:<part>...`.
 * customIds carry opaque ids only. Handlers must treat every part as untrusted input:
 * authorization happens in the service on every interaction, never because "the button was shown".
 */
export interface ComponentHandler {
  readonly prefix: string;
  button?(i: ButtonInteraction, actor: Actor, parts: string[]): Promise<void>;
  select?(i: StringSelectMenuInteraction, actor: Actor, parts: string[]): Promise<void>;
  modal?(i: ModalSubmitInteraction, actor: Actor, parts: string[]): Promise<void>;
}
