import {
  InteractionContextType,
  SlashCommandBuilder,
  type SlashCommandStringOption,
} from 'discord.js';
import { AppError, TODO_LIMITS } from '@nexus/core';
import type { Command, CommandDeps } from '../types.js';
import { EPHEMERAL, clip } from '../../ui.js';
import { clearable, parseDueDate } from './parse.js';
import {
  deleteConfirmReply,
  listReply,
  scopeLabel,
  todoReply,
  type StatusFilter,
} from './render.js';

const scopeChoices = [
  { name: 'personal', value: 'PERSONAL' },
  { name: 'server', value: 'GUILD' },
] as const;

const scopeOption = (o: SlashCommandStringOption) =>
  o
    .setName('scope')
    .setDescription('Default: personal')
    .addChoices(...scopeChoices);
const todoOption = (o: SlashCommandStringOption) =>
  o.setName('todo').setDescription('Pick a to-do').setRequired(true).setAutocomplete(true);
const dueOption = (o: SlashCommandStringOption) =>
  o.setName('due').setDescription('Due date, YYYY-MM-DD').setMaxLength(10);

export const todoData = new SlashCommandBuilder()
  .setName('todo')
  .setDescription('Personal and server to-do lists.')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('add')
      .setDescription('Add a to-do.')
      .addStringOption((o) =>
        o
          .setName('title')
          .setDescription('What needs doing')
          .setRequired(true)
          .setMaxLength(TODO_LIMITS.titleMax),
      )
      .addStringOption((o) =>
        o.setName('details').setDescription('More detail').setMaxLength(TODO_LIMITS.detailsMax),
      )
      .addStringOption(dueOption)
      .addStringOption(scopeOption),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setDescription('Show a list.')
      .addStringOption(scopeOption)
      .addStringOption((o) =>
        o
          .setName('status')
          .setDescription('Default: open')
          .addChoices(
            { name: 'open', value: 'OPEN' },
            { name: 'done', value: 'DONE' },
            { name: 'all', value: 'ALL' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('done')
      .setDescription('Mark a to-do as done.')
      .addStringOption(todoOption)
      .addStringOption(scopeOption),
  )
  .addSubcommand((s) =>
    s
      .setName('reopen')
      .setDescription('Reopen a done to-do.')
      .addStringOption(todoOption)
      .addStringOption(scopeOption),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Change a to-do. Use - to clear details or the due date.')
      .addStringOption(todoOption)
      .addStringOption(scopeOption)
      .addStringOption((o) =>
        o.setName('title').setDescription('New title').setMaxLength(TODO_LIMITS.titleMax),
      )
      .addStringOption((o) =>
        o
          .setName('details')
          .setDescription('New details, or -')
          .setMaxLength(TODO_LIMITS.detailsMax),
      )
      .addStringOption(dueOption),
  )
  .addSubcommand((s) =>
    s
      .setName('delete')
      .setDescription('Delete a to-do.')
      .addStringOption(todoOption)
      .addStringOption(scopeOption),
  )
  .toJSON();

export function createTodoCommand({ todos }: CommandDeps): Command {
  return {
    data: todoData,

    async execute(i, actor) {
      // Discord allows 3s to acknowledge: do it before any database work.
      await i.deferReply({ flags: EPHEMERAL });
      const scope = i.options.getString('scope') ?? 'PERSONAL';
      switch (i.options.getSubcommand()) {
        case 'add': {
          const due = i.options.getString('due');
          const todo = await todos.create(actor, {
            scope,
            title: i.options.getString('title', true),
            details: i.options.getString('details') ?? undefined,
            dueAt: due === null ? undefined : parseDueDate(due),
          });
          await i.editReply({
            ...todoReply(todo),
            content: `Added to your ${scopeLabel(todo.scope)} list.`,
          });
          return;
        }
        case 'list': {
          const status = (i.options.getString('status') ?? 'OPEN') as StatusFilter;
          const page = await todos.list(actor, { scope, status: status === 'ALL' ? null : status });
          await i.editReply({
            ...listReply(
              scope === 'GUILD' ? 'GUILD' : 'PERSONAL',
              status,
              page.items,
              page.nextCursor,
              true,
            ),
          });
          return;
        }
        case 'done':
          await i.editReply({
            ...todoReply(await todos.complete(actor, i.options.getString('todo', true))),
          });
          return;
        case 'reopen':
          await i.editReply({
            ...todoReply(await todos.reopen(actor, i.options.getString('todo', true))),
          });
          return;
        case 'edit': {
          const patch = {
            title: i.options.getString('title') ?? undefined,
            details: clearable(i.options.getString('details'), (s) => s),
            dueAt: clearable(i.options.getString('due'), parseDueDate),
          };
          const todo = await todos.edit(actor, i.options.getString('todo', true), patch);
          await i.editReply({ ...todoReply(todo), content: 'Updated.' });
          return;
        }
        case 'delete': {
          const todo = await todos.get(actor, i.options.getString('todo', true));
          await i.editReply({ ...deleteConfirmReply(todo.id) });
          return;
        }
        default:
          throw new AppError('NOT_FOUND', 'That subcommand is not available.');
      }
    },

    async autocomplete(i, actor) {
      const items = await todos.autocomplete(
        actor,
        i.options.getString('scope') ?? 'PERSONAL',
        i.options.getFocused(),
      );
      await i.respond(
        items.map((t) => ({
          name: clip(`${t.status === 'DONE' ? '✅ ' : ''}${t.title}`, 100),
          value: t.id,
        })),
      );
    },
  };
}
