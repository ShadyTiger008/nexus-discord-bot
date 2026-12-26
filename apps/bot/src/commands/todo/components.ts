import { AppError, type TodoScope } from '@nexus/core';
import type { CommandDeps, ComponentHandler } from '../types.js';
import { EPHEMERAL } from '../../ui.js';
import { deleteConfirmReply, listReply, todoReply, type StatusFilter } from './render.js';

const gone = () => new AppError('NOT_FOUND', 'That control is no longer available.');
const asScope = (s: string | undefined): TodoScope => (s === 'GUILD' ? 'GUILD' : 'PERSONAL');
const asStatus = (s: string | undefined): StatusFilter =>
  s === 'DONE' || s === 'ALL' ? s : 'OPEN';

/**
 * customId grammar (prefix `todo`): done:<id> | reopen:<id> | del:<id> | delyes:<id> | delno |
 * open | page:<PERSONAL|GUILD>:<OPEN|DONE|ALL>:<lastId|->. Every action re-authorizes in TodoService.
 */
export function createTodoComponents({ todos }: CommandDeps): ComponentHandler {
  return {
    prefix: 'todo',

    async button(i, actor, [action, a, b, c]) {
      // Discord allows 3s to acknowledge: do it before any database work.
      await i.deferUpdate();
      switch (action) {
        case 'done':
          await i.editReply(todoReply(await todos.complete(actor, a)));
          return;
        case 'reopen':
          await i.editReply(todoReply(await todos.reopen(actor, a)));
          return;
        case 'del':
          await i.editReply(deleteConfirmReply((await todos.get(actor, a)).id));
          return;
        case 'delyes':
          await todos.delete(actor, a);
          await i.editReply({ content: 'To-do deleted.', embeds: [], components: [] });
          return;
        case 'delno':
          await i.editReply({ content: 'Cancelled.', embeds: [], components: [] });
          return;
        case 'page': {
          const scope = asScope(a);
          const status = asStatus(b);
          const after = c === undefined || c === '-' ? null : c;
          const page = await todos.list(
            actor,
            { scope, status: status === 'ALL' ? null : status },
            after,
          );
          await i.editReply(listReply(scope, status, page.items, page.nextCursor, after === null));
          return;
        }
        default:
          throw gone();
      }
    },

    async select(i, actor, [action]) {
      if (action !== 'open') throw gone();
      await i.deferReply({ flags: EPHEMERAL });
      await i.editReply(todoReply(await todos.get(actor, i.values[0])));
    },
  };
}
