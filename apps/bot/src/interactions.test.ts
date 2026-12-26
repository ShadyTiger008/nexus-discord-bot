import type { Interaction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { AppError, InMemoryRateLimiter, type Actor } from '@nexus/core';
import type { Command, ComponentHandler } from './commands/types.js';
import { createInteractionRouter } from './interactions.js';
import { IDS, capturingLog, fakeInteraction, type FakeInteraction } from './testkit.testkit.js';

const EPHEMERAL = 64;
const asI = (i: FakeInteraction) => i as unknown as Interaction;

function setup(opts: {
  execute?: Command['execute'];
  autocomplete?: Command['autocomplete'];
  component?: Partial<ComponentHandler>;
  limit?: number;
  lightLimit?: number;
}) {
  const { log, lines } = capturingLog();
  const command: Command = {
    data: { name: 'test', description: 'd' },
    execute: opts.execute ?? (() => Promise.resolve()),
    ...(opts.autocomplete && { autocomplete: opts.autocomplete }),
  };
  const route = createInteractionRouter({
    commands: new Map([['test', command]]),
    components: new Map([['feat', { prefix: 'feat', ...opts.component }]]),
    limiter: new InMemoryRateLimiter(opts.limit ?? 100, 10_000),
    lightLimiter: new InMemoryRateLimiter(opts.lightLimit ?? 100, 10_000),
    log,
  });
  return { route: (i: FakeInteraction) => route(asI(i)), lines };
}

describe('router: slash commands', () => {
  it('runs the command with an actor derived from the interaction, not from options', async () => {
    let seen: Actor | undefined;
    const { route } = setup({
      execute: (_i, actor) => {
        seen = actor;
        return Promise.resolve();
      },
    });
    await route(fakeInteraction('command'));
    expect(seen).toEqual({ userId: IDS.user, guildId: IDS.guild, canManageGuild: false });
  });

  it('marks managers only with ManageGuild; DMs have no guild', async () => {
    const seen: Actor[] = [];
    const { route } = setup({
      execute: (_i, a) => {
        seen.push(a);
        return Promise.resolve();
      },
    });
    await route(fakeInteraction('command', { memberPermissions: { has: () => true } }));
    await route(
      fakeInteraction('command', {
        guildId: null,
        memberPermissions: null,
        user: { id: IDS.other },
      }),
    );
    expect(seen[0]?.canManageGuild).toBe(true);
    expect(seen[1]).toMatchObject({ guildId: null, canManageGuild: false });
  });

  it('replies ephemerally with AppError text; hides and logs unexpected errors', async () => {
    const a = setup({ execute: () => Promise.reject(new AppError('FORBIDDEN', 'Not allowed.')) });
    const i1 = fakeInteraction('command');
    await a.route(i1);
    expect(i1.reply).toHaveBeenCalledWith({ content: 'Not allowed.', flags: EPHEMERAL });

    const b = setup({ execute: () => Promise.reject(new Error('secret stack detail')) });
    const i2 = fakeInteraction('command');
    await b.route(i2);
    expect((i2.reply.mock.calls[0]?.[0] as { content: string }).content).not.toContain('secret');
    expect(b.lines.join('')).toContain('secret stack detail');
  });

  it('uses followUp after a reply; survives a failing error response', async () => {
    const { route, lines } = setup({
      execute: () => Promise.reject(new AppError('VALIDATION', 'Bad.')),
    });
    const replied = fakeInteraction('command', { replied: true });
    await route(replied);
    expect(replied.followUp).toHaveBeenCalledOnce();
    const broken = fakeInteraction('command', {
      reply: vi.fn().mockRejectedValue(new Error('Unknown interaction')),
    });
    await expect(route(broken)).resolves.toBeUndefined();
    expect(lines.join('')).toContain('failed to deliver error response');
  });

  it('rate-limits per user without running the command', async () => {
    const execute = vi.fn().mockResolvedValue(undefined);
    const { route } = setup({ execute, limit: 1 });
    await route(fakeInteraction('command'));
    const second = fakeInteraction('command');
    await route(second);
    await route(fakeInteraction('command', { user: { id: IDS.other } }));
    expect(execute).toHaveBeenCalledTimes(2);
    expect((second.reply.mock.calls[0]?.[0] as { content: string }).content).toMatch(/too quickly/);
  });

  it('answers unknown commands', async () => {
    const { route } = setup({});
    const i = fakeInteraction('command', { commandName: 'nope' });
    await route(i);
    expect(i.reply).toHaveBeenCalledOnce();
  });
});

describe('router: autocomplete', () => {
  it('delegates to the command with the actor', async () => {
    const autocomplete = vi.fn().mockResolvedValue(undefined);
    const { route } = setup({ autocomplete });
    await route(fakeInteraction('autocomplete'));
    expect(autocomplete).toHaveBeenCalledOnce();
    expect(autocomplete.mock.calls[0]?.[1]).toMatchObject({ userId: IDS.user });
  });

  it.each([
    ['unknown command', {}, { commandName: 'nope' }],
    ['command without autocomplete', {}, {}],
  ])('answers with an empty list for %s', async (_n, opts, over) => {
    const { route } = setup(opts);
    const i = fakeInteraction('autocomplete', over);
    await route(i);
    expect(i.respond).toHaveBeenCalledWith([]);
  });

  it('fails soft: error -> empty list + log; rate limited -> empty list, handler not run', async () => {
    const failing = setup({ autocomplete: () => Promise.reject(new Error('db down')) });
    const i = fakeInteraction('autocomplete');
    await failing.route(i);
    expect(i.respond).toHaveBeenCalledWith([]);
    expect(failing.lines.join('')).toContain('autocomplete failed');

    const autocomplete = vi.fn().mockResolvedValue(undefined);
    const limited = setup({ autocomplete, lightLimit: 1 });
    await limited.route(fakeInteraction('autocomplete'));
    const second = fakeInteraction('autocomplete');
    await limited.route(second);
    expect(autocomplete).toHaveBeenCalledOnce();
    expect(second.respond).toHaveBeenCalledWith([]);
  });
});

describe('router: components', () => {
  it('routes buttons, selects and modals by customId prefix with the remaining parts', async () => {
    const button = vi.fn().mockResolvedValue(undefined);
    const select = vi.fn().mockResolvedValue(undefined);
    const modal = vi.fn().mockResolvedValue(undefined);
    const { route } = setup({ component: { button, select, modal } });
    await route(fakeInteraction('button', { customId: 'feat:edit:abc' }));
    await route(fakeInteraction('select', { customId: 'feat:open' }));
    await route(fakeInteraction('modal', { customId: 'feat:add' }));
    expect(button.mock.calls[0]?.[2]).toEqual(['edit', 'abc']);
    expect(select.mock.calls[0]?.[2]).toEqual(['open']);
    expect(modal.mock.calls[0]?.[2]).toEqual(['add']);
  });

  it('tells the user when the control is unknown or unsupported (stale message after restart)', async () => {
    const { route } = setup({ component: { button: vi.fn() } });
    for (const over of [
      { customId: 'ghost:x' },
      { customId: 'feat:x', isButton: () => false, isStringSelectMenu: () => true },
    ]) {
      const i = fakeInteraction('button', over);
      await route(i);
      expect((i.reply.mock.calls[0]?.[0] as { content: string }).content).toMatch(
        /no longer available/,
      );
    }
  });

  it('handler errors become ephemeral replies', async () => {
    const { route } = setup({
      component: {
        button: () => Promise.reject(new AppError('NOT_FOUND', 'That note was not found.')),
      },
    });
    const i = fakeInteraction('button', { customId: 'feat:del:forged' });
    await route(i);
    expect(i.reply).toHaveBeenCalledWith({ content: 'That note was not found.', flags: EPHEMERAL });
  });

  it('buttons use the light limiter; modals use the command limiter', async () => {
    const button = vi.fn().mockResolvedValue(undefined);
    const modal = vi.fn().mockResolvedValue(undefined);
    const { route } = setup({ component: { button, modal }, limit: 1, lightLimit: 3 });
    for (let n = 0; n < 3; n++) await route(fakeInteraction('button', { customId: 'feat:a' }));
    await route(fakeInteraction('modal', { customId: 'feat:a' }));
    await route(fakeInteraction('modal', { customId: 'feat:a' }));
    expect(button).toHaveBeenCalledTimes(3);
    expect(modal).toHaveBeenCalledTimes(1);
  });
});
