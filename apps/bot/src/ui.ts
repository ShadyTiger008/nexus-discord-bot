import { MessageFlags, escapeMarkdown } from 'discord.js';

export const EPHEMERAL = MessageFlags.Ephemeral;

export function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/**
 * Render user-authored text safely inside markdown/embeds: neutralize formatting and masked links,
 * and break `<@id>`/`<#id>` tokens so stored text cannot impersonate mentions. (Pings are
 * additionally blocked globally via `allowedMentions: { parse: [] }`.)
 */
export function safe(s: string, max: number): string {
  // escapeMarkdown leaves `[text](url)` masked links alone; escape brackets so a shared note cannot
  // disguise a link (phishing). Bare URLs stay visible as-is.
  return clip(escapeMarkdown(s).replace(/[[\]]/g, '\\$&').replace(/</g, '<\u200b'), max);
}

/** Discord relative timestamp, e.g. "2 hours ago". */
export function rel(d: Date): string {
  return `<t:${Math.floor(d.getTime() / 1000)}:R>`;
}

/** Discord absolute date. */
export function day(d: Date): string {
  return `<t:${Math.floor(d.getTime() / 1000)}:D>`;
}
