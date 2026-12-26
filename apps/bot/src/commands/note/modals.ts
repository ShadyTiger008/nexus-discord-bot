import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { NOTE_LIMITS } from '@nexus/core';

export function noteModal(
  customId: string,
  heading: string,
  prefill?: { title: string; body: string },
): ModalBuilder {
  const title = new TextInputBuilder()
    .setCustomId('title')
    .setLabel('Title')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(NOTE_LIMITS.titleMax)
    .setRequired(true);
  const body = new TextInputBuilder()
    .setCustomId('body')
    .setLabel('Note')
    .setStyle(TextInputStyle.Paragraph)
    .setMinLength(1)
    .setMaxLength(NOTE_LIMITS.bodyMax)
    .setRequired(true);
  if (prefill) {
    title.setValue(prefill.title);
    body.setValue(prefill.body);
  }
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(heading)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(title),
      new ActionRowBuilder<TextInputBuilder>().addComponents(body),
    );
}
