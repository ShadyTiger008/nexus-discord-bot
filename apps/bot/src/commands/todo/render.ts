import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type InteractionReplyOptions,
} from 'discord.js';
import type { Todo, TodoScope, TodoStatus } from '@nexus/core';
import { clip, day, safe } from '../../ui.js';

type Reply = Pick<InteractionReplyOptions, 'embeds' | 'components' | 'content'>;
export type StatusFilter = TodoStatus | 'ALL';

export const scopeLabel = (s: TodoScope): string => (s === 'GUILD' ? 'server' : 'personal');

export function todoReply(t: Todo): Reply {
  const embed = new EmbedBuilder()
    .setTitle(`${t.status === 'DONE' ? '✅ ' : ''}${safe(t.title, 250)}`)
    .setFooter({ text: `${scopeLabel(t.scope)} to-do` });
  if (t.details) embed.setDescription(safe(t.details, 1000));
  if (t.dueAt) embed.addFields({ name: 'Due', value: day(t.dueAt), inline: true });
  if (t.scope === 'GUILD')
    embed.addFields({ name: 'Created by', value: `<@${t.ownerUserId}>`, inline: true });
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        t.status === 'OPEN'
          ? new ButtonBuilder()
              .setCustomId(`todo:done:${t.id}`)
              .setLabel('Done')
              .setStyle(ButtonStyle.Success)
          : new ButtonBuilder()
              .setCustomId(`todo:reopen:${t.id}`)
              .setLabel('Reopen')
              .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`todo:del:${t.id}`)
          .setLabel('Delete')
          .setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}

export function deleteConfirmReply(id: string): Reply {
  return {
    content: 'Delete this to-do permanently?',
    embeds: [],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`todo:delyes:${id}`)
          .setLabel('Delete')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('todo:delno')
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

export function listReply(
  scope: TodoScope,
  status: StatusFilter,
  items: readonly Todo[],
  nextCursor: string | null,
  isFirst: boolean,
): Reply {
  if (items.length === 0) return { content: 'Nothing here.', embeds: [], components: [] };
  const lines = items.map(
    (t, i) =>
      `**${i + 1}.** ${t.status === 'DONE' ? '✅ ' : ''}${safe(t.title, 100)}${t.dueAt ? ` (due ${day(t.dueAt)})` : ''}`,
  );
  const rows: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('todo:open')
        .setPlaceholder('Open a to-do…')
        .addOptions(
          items.map((t, i) => ({ label: clip(`${i + 1}. ${t.title}`, 100), value: t.id })),
        ),
    ),
  ];
  const nav: ButtonBuilder[] = [];
  const key = `${scope}:${status}`;
  if (!isFirst)
    nav.push(
      new ButtonBuilder()
        .setCustomId(`todo:page:${key}:-`)
        .setLabel('First page')
        .setStyle(ButtonStyle.Secondary),
    );
  if (nextCursor !== null)
    nav.push(
      new ButtonBuilder()
        .setCustomId(`todo:page:${key}:${nextCursor}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Primary),
    );
  if (nav.length > 0) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(nav));
  return {
    embeds: [
      new EmbedBuilder()
        .setTitle(`${scope === 'GUILD' ? 'Server' : 'Your'} to-dos`)
        .setDescription(lines.join('\n')),
    ],
    components: rows,
    content: '',
  };
}
