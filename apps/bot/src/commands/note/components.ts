import { AppError } from '@nexus/core';
import type { ComponentHandler, CommandDeps } from '../types.js';
import { EPHEMERAL } from '../../ui.js';
import { noteModal } from './modals.js';
import {
  decodeCursor,
  deleteConfirmReply,
  listReply,
  listTitle,
  noteReply,
  type ListKind,
} from './render.js';

const asKind = (s: string | undefined): ListKind => (s === 'shared' ? 'shared' : 'mine');

/**
 * customId grammar (prefix `note`): add | edit:<id> | del:<id> | delyes:<id> | delno |
 * open | page:<mine|shared>:<cursor|->. Every action re-authorizes inside NoteService.
 */
export function createNoteComponents({ notes }: CommandDeps): ComponentHandler {
  return {
    prefix: 'note',

    async button(i, actor, [action, arg, cursor]) {
      // Discord allows 3s to acknowledge: do it before any database work.
      // 'edit' opens a modal, which cannot follow a defer.
      if (action !== 'edit') await i.deferUpdate();
      switch (action) {
        case 'edit': {
          const { note, access } = await notes.get(actor, arg);
          if (access === 'VIEW')
            throw new AppError('FORBIDDEN', 'You only have view access to this note.');
          await i.showModal(noteModal(`note:edit:${note.id}`, 'Edit note', note));
          return;
        }
        case 'del': {
          const { note, access } = await notes.get(actor, arg);
          if (access !== 'OWNER')
            throw new AppError('FORBIDDEN', 'Only the owner can delete a note.');
          await i.editReply(deleteConfirmReply(note.id));
          return;
        }
        case 'delyes':
          await notes.delete(actor, arg);
          await i.editReply({ content: 'Note deleted.', embeds: [], components: [] });
          return;
        case 'delno':
          await i.editReply({ content: 'Cancelled.', embeds: [], components: [] });
          return;
        case 'page': {
          const kind = asKind(arg);
          const after = decodeCursor(cursor);
          const page = await (kind === 'mine'
            ? notes.listOwned(actor, after)
            : notes.listSharedWithMe(actor, after));
          await i.editReply(
            listReply(listTitle(kind), page.items, {
              kind,
              nextCursor: page.nextCursor,
              isFirst: after === null,
            }),
          );
          return;
        }
        default:
          throw new AppError('NOT_FOUND', 'That control is no longer available.');
      }
    },

    async select(i, actor, [action]) {
      if (action !== 'open')
        throw new AppError('NOT_FOUND', 'That control is no longer available.');
      await i.deferReply({ flags: EPHEMERAL });
      const view = await notes.get(actor, i.values[0]);
      await i.editReply(noteReply(view));
    },

    async modal(i, actor, [action, id]) {
      const input = {
        title: i.fields.getTextInputValue('title'),
        body: i.fields.getTextInputValue('body'),
      };
      await i.deferReply({ flags: EPHEMERAL });
      if (action === 'add') {
        const note = await notes.create(actor, input);
        await i.editReply({ ...noteReply({ note, access: 'OWNER' }), content: 'Saved.' });
        return;
      }
      if (action === 'edit') {
        await notes.update(actor, id, input);
        const view = await notes.get(actor, id);
        await i.editReply({ ...noteReply(view), content: 'Updated.' });
        return;
      }
      throw new AppError('NOT_FOUND', 'That form is no longer available.');
    },
  };
}
