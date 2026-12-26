import {
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type SlashCommandStringOption,
} from 'discord.js';
import { AppError, type ShareTarget } from '@nexus/core';
import type { Command, CommandDeps } from '../types.js';
import { EPHEMERAL, clip } from '../../ui.js';
import { deleteConfirmReply, listReply, listTitle, noteReply } from './render.js';
import { noteModal } from './modals.js';

const noteOption = (o: SlashCommandStringOption) =>
  o.setName('note').setDescription('Pick a note').setRequired(true).setAutocomplete(true);

const permissionChoices = [
  { name: 'view only', value: 'VIEW' },
  { name: 'can edit', value: 'EDIT' },
] as const;

export const noteData = new SlashCommandBuilder()
  .setName('note')
  .setDescription('Your private notes, with optional sharing.')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('add').setDescription('Write a new note.'))
  .addSubcommand((s) =>
    s
      .setName('list')
      .setDescription('List your notes (or notes shared with you).')
      .addBooleanOption((o) => o.setName('shared').setDescription('Show notes shared with you')),
  )
  .addSubcommand((s) =>
    s.setName('view').setDescription('Read a note.').addStringOption(noteOption),
  )
  .addSubcommand((s) =>
    s.setName('edit').setDescription('Edit a note.').addStringOption(noteOption),
  )
  .addSubcommand((s) =>
    s.setName('delete').setDescription('Delete one of your notes.').addStringOption(noteOption),
  )
  .addSubcommand((s) =>
    s
      .setName('share')
      .setDescription('Share one of your notes with a user or this server.')
      .addStringOption(noteOption)
      .addUserOption((o) => o.setName('user').setDescription('Share with this user'))
      .addBooleanOption((o) =>
        o.setName('server').setDescription('Share with everyone in this server'),
      )
      .addStringOption((o) =>
        o
          .setName('permission')
          .setDescription('Default: view only')
          .addChoices(...permissionChoices),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('unshare')
      .setDescription('Stop sharing a note with a user or this server.')
      .addStringOption(noteOption)
      .addUserOption((o) => o.setName('user').setDescription('Stop sharing with this user'))
      .addBooleanOption((o) => o.setName('server').setDescription('Stop sharing with this server')),
  )
  .addSubcommand((s) =>
    s
      .setName('search')
      .setDescription('Search your notes and notes shared with you.')
      .addStringOption((o) =>
        o.setName('query').setDescription('Words to look for').setRequired(true).setMaxLength(100),
      ),
  )
  .toJSON();

/** Exactly one of `user` / `server:true`. Bots can never be share targets. */
export function readShareTarget(i: ChatInputCommandInteraction): ShareTarget {
  const user = i.options.getUser('user');
  const server = i.options.getBoolean('server') === true;
  if ((user !== null) === server) {
    throw new AppError(
      'VALIDATION',
      'Choose either a user or `server: True`, not both or neither.',
    );
  }
  if (user !== null) {
    if (user.bot) throw new AppError('VALIDATION', 'You cannot share notes with a bot.');
    return { type: 'USER', userId: user.id };
  }
  return { type: 'GUILD' };
}

export function createNoteCommand({ notes }: CommandDeps): Command {
  return {
    data: noteData,

    async execute(i, actor) {
      const sub = i.options.getSubcommand();
      // Discord allows 3s to acknowledge: do it before any database work.
      // 'add' and 'edit' answer with a modal, which Discord only accepts as the first response.
      if (sub !== 'add' && sub !== 'edit') await i.deferReply({ flags: EPHEMERAL });
      switch (sub) {
        case 'add':
          await i.showModal(noteModal('note:add', 'New note'));
          return;
        case 'list': {
          const kind = i.options.getBoolean('shared') === true ? 'shared' : 'mine';
          const page = await (kind === 'mine'
            ? notes.listOwned(actor)
            : notes.listSharedWithMe(actor));
          await i.editReply({
            ...listReply(listTitle(kind), page.items, {
              kind,
              nextCursor: page.nextCursor,
              isFirst: true,
            }),
          });
          return;
        }
        case 'view': {
          const view = await notes.get(actor, i.options.getString('note', true));
          await i.editReply({ ...noteReply(view) });
          return;
        }
        case 'edit': {
          const { note, access } = await notes.get(actor, i.options.getString('note', true));
          if (access === 'VIEW')
            throw new AppError('FORBIDDEN', 'You only have view access to this note.');
          await i.showModal(noteModal(`note:edit:${note.id}`, 'Edit note', note));
          return;
        }
        case 'delete': {
          // Confirmation is a button so a stray slash command cannot destroy data.
          const { note, access } = await notes.get(actor, i.options.getString('note', true));
          if (access !== 'OWNER')
            throw new AppError('FORBIDDEN', 'Only the owner can delete a note.');
          await i.editReply({ ...deleteConfirmReply(note.id) });
          return;
        }
        case 'share': {
          const id = i.options.getString('note', true);
          const target = readShareTarget(i);
          await notes.share(actor, id, target, i.options.getString('permission') ?? 'VIEW');
          await i.editReply({
            content: `Shared with ${target.type === 'USER' ? `<@${target.userId}>` : 'this server'}.`,
          });
          return;
        }
        case 'unshare': {
          const target = readShareTarget(i);
          await notes.unshare(actor, i.options.getString('note', true), target);
          await i.editReply({
            content: `No longer shared with ${target.type === 'USER' ? `<@${target.userId}>` : 'this server'}.`,
          });
          return;
        }
        case 'search': {
          const items = await notes.search(actor, i.options.getString('query', true));
          await i.editReply({ ...listReply('Search results', items) });
          return;
        }
        default:
          throw new AppError('NOT_FOUND', 'That subcommand is not available.');
      }
    },

    async autocomplete(i, actor) {
      const items = await notes.autocomplete(actor, i.options.getFocused());
      await i.respond(
        items.map((n) => ({
          name: clip(n.ownerUserId === actor.userId ? n.title : `${n.title} (shared)`, 100),
          value: n.id,
        })),
      );
    },
  };
}
