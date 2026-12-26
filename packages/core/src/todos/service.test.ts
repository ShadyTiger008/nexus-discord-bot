import { describe, expect, it } from 'vitest';
import type { Actor } from '../actor.js';
import { AppError, type AppErrorCode } from '../errors.js';
import { TodoService } from './service.js';
import { FakeTodoRepository } from './todo-repository.fake.js';
import { TODO_LIMITS } from './types.js';

const U = {
  alice: '100000000000000001',
  bob: '100000000000000002',
  manager: '100000000000000003',
};
const G = { home: '200000000000000001', other: '200000000000000002' };

const actor = (userId: string, guildId: string | null = G.home, canManageGuild = false): Actor => ({
  userId,
  guildId,
  canManageGuild,
});

async function codeOf(p: Promise<unknown>): Promise<AppErrorCode | 'NO_THROW'> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return 'NO_THROW';
}

function setup() {
  const repo = new FakeTodoRepository();
  return { repo, svc: new TodoService(repo), alice: actor(U.alice), bob: actor(U.bob) };
}

describe('TodoService.create', () => {
  it('creates personal to-dos with no guild', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, { scope: 'PERSONAL', title: ' Buy milk ' });
    expect(t).toMatchObject({
      scope: 'PERSONAL',
      title: 'Buy milk',
      guildId: null,
      status: 'OPEN',
      details: null,
      dueAt: null,
    });
  });

  it('creates guild to-dos bound to the actor’s current guild', async () => {
    const { svc } = setup();
    const t = await svc.create(actor(U.alice, G.other), { scope: 'GUILD', title: 'Ship it' });
    expect(t.guildId).toBe(G.other);
  });

  it('rejects guild to-dos outside a server and ignores a smuggled guildId', async () => {
    const { svc } = setup();
    expect(await codeOf(svc.create(actor(U.alice, null), { scope: 'GUILD', title: 'x' }))).toBe(
      'FORBIDDEN',
    );
    const t = await svc.create(actor(U.alice), { scope: 'GUILD', title: 'x', guildId: G.other });
    expect(t.guildId).toBe(G.home);
  });

  it.each([
    [{}],
    [{ scope: 'PERSONAL' }],
    [{ scope: 'PERSONAL', title: '  ' }],
    [{ scope: 'NOPE', title: 'x' }],
    [{ scope: 'PERSONAL', title: 'x'.repeat(TODO_LIMITS.titleMax + 1) }],
    [{ scope: 'PERSONAL', title: 'x', details: 'd'.repeat(TODO_LIMITS.detailsMax + 1) }],
    [{ scope: 'PERSONAL', title: 'x', dueAt: new Date('nope') }],
    [{ scope: 'PERSONAL', title: 'x', dueAt: '2026-01-01' }],
  ])('rejects invalid input %j', async (input) => {
    const { svc, alice, repo } = setup();
    expect(await codeOf(svc.create(alice, input))).toBe('VALIDATION');
    expect(repo.todos.size).toBe(0);
  });

  it('enforces separate personal and per-guild caps', async () => {
    const { svc, alice, repo } = setup();
    for (let i = 0; i < TODO_LIMITS.maxPersonal; i++) {
      await repo.createWithinLimit(
        {
          scope: 'PERSONAL',
          ownerUserId: U.alice,
          guildId: null,
          title: `t${i}`,
          details: null,
          dueAt: null,
        },
        Number.MAX_SAFE_INTEGER,
      );
    }
    expect(await codeOf(svc.create(alice, { scope: 'PERSONAL', title: 'over' }))).toBe(
      'VALIDATION',
    );
    expect(await codeOf(svc.create(alice, { scope: 'GUILD', title: 'guild ok' }))).toBe('NO_THROW');
    expect(await codeOf(svc.create(setup().bob, { scope: 'PERSONAL', title: 'other user' }))).toBe(
      'NO_THROW',
    );
  });
});

describe('TodoService visibility (tenant isolation)', () => {
  it('personal to-dos are invisible to everyone else, in any server', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, { scope: 'PERSONAL', title: 'private' });
    for (const other of [actor(U.bob), actor(U.bob, G.other), actor(U.bob, null)]) {
      expect(await codeOf(svc.get(other, t.id))).toBe('NOT_FOUND');
      expect(await codeOf(svc.complete(other, t.id))).toBe('NOT_FOUND');
      expect(await codeOf(svc.delete(other, t.id))).toBe('NOT_FOUND');
    }
    expect((await svc.list(actor(U.bob), { scope: 'PERSONAL' })).items).toEqual([]);
  });

  it('personal to-dos follow their owner across servers and DMs', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, { scope: 'PERSONAL', title: 'mine' });
    expect((await svc.get(actor(U.alice, G.other), t.id)).id).toBe(t.id);
    expect((await svc.get(actor(U.alice, null), t.id)).id).toBe(t.id);
  });

  it('guild to-dos are visible to members of that guild only (regression: cross-guild read)', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, { scope: 'GUILD', title: 'team' });
    expect((await svc.get(actor(U.bob, G.home), t.id)).id).toBe(t.id);
    expect(await codeOf(svc.get(actor(U.bob, G.other), t.id))).toBe('NOT_FOUND');
    expect(await codeOf(svc.get(actor(U.bob, null), t.id))).toBe('NOT_FOUND');
    expect(await codeOf(svc.complete(actor(U.bob, G.other), t.id))).toBe('NOT_FOUND');
    expect((await svc.list(actor(U.bob, G.other), { scope: 'GUILD' })).items).toEqual([]);
  });

  it('listing guild scope outside a server is FORBIDDEN', async () => {
    const { svc } = setup();
    await expect(svc.list(actor(U.alice, null), { scope: 'GUILD' })).rejects.toBeInstanceOf(
      AppError,
    );
  });
});

describe('TodoService mutations', () => {
  it('complete sets completedAt, reopen clears it; guild members can complete', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, { scope: 'GUILD', title: 'x' });
    const done = await svc.complete(actor(U.bob), t.id);
    expect(done.status).toBe('DONE');
    expect(done.completedAt).toBeInstanceOf(Date);
    const open = await svc.reopen(alice, t.id);
    expect(open).toMatchObject({ status: 'OPEN', completedAt: null });
  });

  it('edit changes fields, can clear details and due date, rejects empty patches', async () => {
    const { svc, alice } = setup();
    const t = await svc.create(alice, {
      scope: 'PERSONAL',
      title: 'a',
      details: 'd',
      dueAt: new Date('2027-01-01'),
    });
    const e = await svc.edit(alice, t.id, { title: 'b', details: null, dueAt: null });
    expect(e).toMatchObject({ title: 'b', details: null, dueAt: null });
    expect(await codeOf(svc.edit(alice, t.id, {}))).toBe('VALIDATION');
    expect(await codeOf(svc.edit(alice, t.id, { title: '' }))).toBe('VALIDATION');
  });

  it('delete: personal by owner; guild by creator or Manage Server only', async () => {
    const { svc, alice } = setup();
    const personal = await svc.create(alice, { scope: 'PERSONAL', title: 'p' });
    await svc.delete(alice, personal.id);
    const g1 = await svc.create(alice, { scope: 'GUILD', title: 'g1' });
    const g2 = await svc.create(alice, { scope: 'GUILD', title: 'g2' });
    expect(await codeOf(svc.delete(actor(U.bob), g1.id))).toBe('FORBIDDEN');
    await svc.delete(actor(U.manager, G.home, true), g1.id);
    await svc.delete(alice, g2.id);
    expect(await codeOf(svc.get(alice, g1.id))).toBe('NOT_FOUND');
  });

  it('a Manage Server permission in another guild grants nothing here', async () => {
    const { svc, alice } = setup();
    const g = await svc.create(alice, { scope: 'GUILD', title: 'g' });
    expect(await codeOf(svc.delete(actor(U.manager, G.other, true), g.id))).toBe('NOT_FOUND');
  });

  it.each(['', 'nope', 7, null, undefined])('malformed id %j is NOT_FOUND', async (id) => {
    const { svc, alice } = setup();
    expect(await codeOf(svc.complete(alice, id))).toBe('NOT_FOUND');
    expect(await codeOf(svc.delete(alice, id))).toBe('NOT_FOUND');
  });
});

describe('TodoService list and autocomplete', () => {
  it('filters by status and paginates with a keyset cursor', async () => {
    const { svc, alice } = setup();
    const ids: string[] = [];
    for (let i = 0; i < 23; i++) {
      ids.push((await svc.create(alice, { scope: 'PERSONAL', title: `t${i}` })).id);
    }
    await svc.complete(alice, ids[0]);
    const open: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await svc.list(alice, { scope: 'PERSONAL', status: 'OPEN' }, cursor);
      open.push(...page.items.map((t) => t.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(open).toHaveLength(22);
    expect(open).not.toContain(ids[0]);
    expect(await codeOf(svc.list(alice, { scope: 'PERSONAL' }, 'garbage'))).toBe('NOT_FOUND');
    await expect(svc.list(alice, { scope: 'PERSONAL', status: 'WAT' })).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('autocomplete is scoped to the requested scope and visibility', async () => {
    const { svc, alice } = setup();
    await svc.create(alice, { scope: 'PERSONAL', title: 'alpha personal' });
    await svc.create(alice, { scope: 'GUILD', title: 'alpha guild' });
    expect((await svc.autocomplete(alice, 'PERSONAL', 'al')).map((t) => t.title)).toEqual([
      'alpha personal',
    ]);
    expect(await svc.autocomplete(actor(U.bob, G.other), 'GUILD', 'al')).toEqual([]);
    expect(await svc.autocomplete(actor(U.alice, null), 'GUILD', 'al')).toEqual([]);
    expect(await svc.autocomplete(alice, 'garbage', 'al')).toEqual([]);
  });
});
