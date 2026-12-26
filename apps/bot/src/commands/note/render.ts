import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type InteractionReplyOptions,
} from 'discord.js';
import type { NoteCursor, NoteSummary, NoteView, Page } from '@nexus/core';
import { clip, rel, safe } from '../../ui.js';

export type ListKind = 'mine' | 'shared';

const CURSOR_RE = /^(\d{1,15})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const encodeCursor = (c: NoteCursor): string => `${c.updatedAt.getTime()}.${c.id}`;

/** `-` means "first page". Anything malformed also means first page (never an error path). */
export function decodeCursor(raw: string | undefined): NoteCursor | null {
  const m = raw === undefined ? null : CURSOR_RE.exec(raw);
  return m?.[1] && m[2] ? { updatedAt: new Date(Number(m[1])), id: m[2] } : null;
}

type Reply = Pick<InteractionReplyOptions, 'embeds' | 'components' | 'content'>;

export function noteReply(view: NoteView): Reply {
  const { note, access } = view;
  const embed = new EmbedBuilder()
    .setTitle(safe(note.title, 256))
    .setDescription(safe(note.body, 3800))
    .setFooter({
      text:
        access === 'OWNER'
          ? note.visibility === 'SHARED'
            ? 'Your note (shared)'
            : 'Your note (private)'
          : `Shared with you (${access === 'EDIT' ? 'can edit' : 'view only'})`,
    })
    .setTimestamp(note.updatedAt);
  if (access !== 'OWNER') embed.addFields({ name: 'Owner', value: `<@${note.ownerUserId}>` });

  const buttons: ButtonBuilder[] = [];
  if (access !== 'VIEW') {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`note:edit:${note.id}`)
        .setLabel('Edit')
        .setStyle(ButtonStyle.Primary),
    );
  }
  if (access === 'OWNER') {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`note:del:${note.id}`)
        .setLabel('Delete')
        .setStyle(ButtonStyle.Danger),
    );
  }
  return {
    embeds: [embed],
    components:
      buttons.length > 0 ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [],
  };
}

export function deleteConfirmReply(noteId: string): Reply {
  return {
    content: 'Delete this note permanently? Anyone it is shared with loses access.',
    embeds: [],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`note:delyes:${noteId}`)
          .setLabel('Delete')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('note:delno')
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

function line(n: NoteSummary, idx: number): string {
  const preview = n.preview.replace(/\s+/g, ' ').trim();
  return `**${idx + 1}.** ${safe(n.title, 100)}${preview ? ` — ${safe(preview, 80)}` : ''} (${rel(n.updatedAt)})`;
}

/** List/search results: numbered embed + a select menu to open one + paging for lists. */
export function listReply(
  title: string,
  items: readonly NoteSummary[],
  paging?: { kind: ListKind; nextCursor: NoteCursor | null; isFirst: boolean },
): Reply {
  if (items.length === 0) return { content: 'No notes here yet.', embeds: [], components: [] };
  const embed = new EmbedBuilder().setTitle(title).setDescription(items.map(line).join('\n'));
  const rows: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('note:open')
        .setPlaceholder('Open a note…')
        .addOptions(
          items.map((n, i) => ({ label: clip(`${i + 1}. ${n.title}`, 100), value: n.id })),
        ),
    ),
  ];
  if (paging && (paging.nextCursor !== null || !paging.isFirst)) {
    const nav: ButtonBuilder[] = [];
    if (!paging.isFirst) {
      nav.push(
        new ButtonBuilder()
          .setCustomId(`note:page:${paging.kind}:-`)
          .setLabel('First page')
          .setStyle(ButtonStyle.Secondary),
      );
    }
    if (paging.nextCursor !== null) {
      nav.push(
        new ButtonBuilder()
          .setCustomId(`note:page:${paging.kind}:${encodeCursor(paging.nextCursor)}`)
          .setLabel('Next')
          .setStyle(ButtonStyle.Primary),
      );
    }
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(nav));
  }
  return { embeds: [embed], components: rows, content: '' };
}

export const listTitle = (k: ListKind): string => (k === 'mine' ? 'Your notes' : 'Shared with you');
export type { Page };
