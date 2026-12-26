import { Writable } from 'node:stream';
import { vi } from 'vitest';
import type { NoteService, TodoService } from '@nexus/core';
import { createLogger } from '@nexus/shared';

export const IDS = {
  user: '111111111111111111',
  other: '333333333333333333',
  guild: '222222222222222222',
  bot: '444444444444444444',
  note: '0194e1b0-0000-7000-8000-000000000001',
  todo: '0194e1b0-0000-7000-8000-000000000002',
};

export function capturingLog() {
  const lines: string[] = [];
  const log = createLogger(
    { level: 'info', service: 't' },
    new Writable({
      write(c: Buffer, _e, cb) {
        lines.push(c.toString());
        cb();
      },
    }),
  );
  return { log, lines };
}

type Kind = 'command' | 'autocomplete' | 'button' | 'select' | 'modal';

/**
 * Structural fake of a Discord interaction. Only the fields our code touches exist; the single
 * cast to the discord.js type lives at each call site that needs it.
 */
export function fakeInteraction(kind: Kind, over: Record<string, unknown> = {}) {
  const fake = {
    commandName: 'test',
    customId: 'x',
    type: 2,
    user: { id: IDS.user, bot: false },
    guildId: IDS.guild,
    memberPermissions: { has: () => false },
    replied: false,
    deferred: false,
    values: [] as string[],
    reply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn(() => {
      fake.deferred = true;
      return Promise.resolve();
    }),
    deferUpdate: vi.fn(() => {
      fake.deferred = true;
      return Promise.resolve();
    }),
    editReply: vi.fn().mockResolvedValue(undefined),
    respond: vi.fn().mockResolvedValue(undefined),
    showModal: vi.fn().mockResolvedValue(undefined),
    isChatInputCommand: () => kind === 'command',
    isAutocomplete: () => kind === 'autocomplete',
    isButton: () => kind === 'button',
    isStringSelectMenu: () => kind === 'select',
    isModalSubmit: () => kind === 'modal',
    ...over,
  };
  return fake;
}

export type FakeInteraction = ReturnType<typeof fakeInteraction>;

/** Slash-command options bag. */
export function options(
  sub: string,
  values: Record<string, string | boolean | { id: string; bot: boolean } | null> = {},
  focused = '',
) {
  const get = (name: string) => values[name] ?? null;
  return {
    getSubcommand: () => sub,
    getFocused: () => focused,
    getString: (name: string, required?: boolean) => {
      const v = get(name);
      if (v === null && required) throw new Error(`missing required option ${name}`);
      return typeof v === 'string' ? v : null;
    },
    getBoolean: (name: string) => {
      const v = get(name);
      return typeof v === 'boolean' ? v : null;
    },
    getUser: (name: string) => {
      const v = get(name);
      return typeof v === 'object' ? v : null;
    },
  };
}

export const fields = (v: Record<string, string>) => ({
  getTextInputValue: (k: string) => v[k] ?? '',
});

/** Service stubs: authorization is tested in @nexus/core; here we verify wiring and presentation. */
export function stubNotes() {
  const s = {
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    listOwned: vi.fn(),
    listSharedWithMe: vi.fn(),
    search: vi.fn(),
    autocomplete: vi.fn(),
    share: vi.fn(),
    unshare: vi.fn(),
    listShares: vi.fn(),
  };
  return Object.assign(s, { asService: s as unknown as NoteService });
}

export function stubTodos() {
  const s = {
    create: vi.fn(),
    get: vi.fn(),
    list: vi.fn(),
    complete: vi.fn(),
    reopen: vi.fn(),
    edit: vi.fn(),
    delete: vi.fn(),
    autocomplete: vi.fn(),
  };
  return Object.assign(s, { asService: s as unknown as TodoService });
}
