import { createHelpCommand, helpData } from './help.js';
import { createMusicCommands, musicData } from './music.js';
import { createNoteComponents } from './note/components.js';
import { createNoteCommand, noteData } from './note/command.js';
import { createPingCommand, pingData } from './ping.js';
import { createSettingsCommand, settingsData } from './settings.js';
import { createTodoComponents } from './todo/components.js';
import { createTodoCommand, todoData } from './todo/command.js';
import type { Command, CommandDeps, ComponentHandler } from './types.js';

/** Static definitions: enough to register commands with Discord without any services. */
export const commandData = [helpData, pingData, settingsData, noteData, todoData, ...musicData];

export function buildCommands(deps: CommandDeps): Map<string, Command> {
  const commands = [
    createHelpCommand(commandData),
    createPingCommand(),
    createSettingsCommand(deps),
    createNoteCommand(deps),
    createTodoCommand(deps),
    ...createMusicCommands(deps),
  ];
  return new Map(commands.map((c) => [c.data.name, c]));
}

export function buildComponents(deps: CommandDeps): Map<string, ComponentHandler> {
  const handlers = [createNoteComponents(deps), createTodoComponents(deps)];
  return new Map(handlers.map((h) => [h.prefix, h]));
}
