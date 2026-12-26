import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { TodoScope, Viewer } from '@nexus/core';
import { createCountingTestDb } from './query-counter.testkit.js';
import { PrismaTodoRepository } from './todo-repository.js';

const U = { alice: '940000000000000001', bob: '940000000000000002' };
const G = { home: '950000000000000001', other: '950000000000000002' };

const { db, measure } = createCountingTestDb();
const repo = new PrismaTodoRepository(db);
const v = (userId: string, guildId: string | null = G.home): Viewer => ({ userId, guildId });

const input = (scope: TodoScope, owner: string, title: string, guildId: string | null = null) => ({
  scope,
  ownerUserId: owner,
  guildId: scope === 'GUILD' ? (guildId ?? G.home) : null,
  title,
  details: null,
  dueAt: null,
});
async function mk(scope: TodoScope, owner: string, title: string, guildId?: string) {
  const t = await repo.createWithinLimit(input(scope, owner, title, guildId ?? null), 10_000);
  if (t === null) throw new Error('unexpected limit');
  return t;
}

const clean = async () => {
  await db.todo.deleteMany({
    where: {
      OR: [{ ownerUserId: { in: Object.values(U) } }, { guildId: { in: Object.values(G) } }],
    },
  });
};
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.$disconnect();
});

describe('DB constraints', () => {
  it('rejects GUILD without guildId, PERSONAL with guildId, blank titles, long details', async () => {
    const base = { ownerUserId: U.alice, title: 't' };
    await expect(db.todo.create({ data: { ...base, scope: 'GUILD' } })).rejects.toThrow();
    await expect(
      db.todo.create({ data: { ...base, scope: 'PERSONAL', guildId: G.home } }),
    ).rejects.toThrow();
    await expect(
      db.todo.create({ data: { ownerUserId: U.alice, scope: 'PERSONAL', title: '  ' } }),
    ).rejects.toThrow();
    await expect(
      db.todo.create({ data: { ...base, scope: 'PERSONAL', details: 'x'.repeat(1001) } }),
    ).rejects.toThrow();
  });
});

describe('createWithinLimit', () => {
  it('counts per personal owner and per guild, exactly, under concurrency', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        repo.createWithinLimit(input('GUILD', i % 2 ? U.alice : U.bob, `g${i}`), 3),
      ),
    );
    expect(results.filter((r) => r !== null)).toHaveLength(3);
    // another guild and personal lists are unaffected
    expect(await repo.createWithinLimit(input('GUILD', U.alice, 'x', G.other), 3)).not.toBeNull();
    expect(await repo.createWithinLimit(input('PERSONAL', U.alice, 'x'), 3)).not.toBeNull();
  });
});

describe('visibility', () => {
  it('personal: only the owner, in any server or DM', async () => {
    const t = await mk('PERSONAL', U.alice, 'mine');
    for (const viewer of [v(U.alice), v(U.alice, G.other), v(U.alice, null)]) {
      expect((await repo.findVisible(t.id, viewer))?.id).toBe(t.id);
    }
    for (const viewer of [v(U.bob), v(U.bob, G.other), v(U.bob, null)]) {
      expect(await repo.findVisible(t.id, viewer)).toBeNull();
      expect(await repo.update(t.id, viewer, { status: 'DONE' })).toBeNull();
      expect(await repo.deleteVisible(t.id, viewer)).toBe(false);
    }
  });

  it('guild: any member acting in that guild; nobody elsewhere (regression: cross-guild)', async () => {
    const t = await mk('GUILD', U.alice, 'team');
    expect((await repo.findVisible(t.id, v(U.bob, G.home)))?.id).toBe(t.id);
    expect(await repo.findVisible(t.id, v(U.bob, G.other))).toBeNull();
    expect(await repo.findVisible(t.id, v(U.bob, null))).toBeNull();
    expect(await repo.update(t.id, v(U.bob, G.other), { title: 'hax' })).toBeNull();
    expect(await repo.deleteVisible(t.id, v(U.bob, G.other))).toBe(false);
    expect((await db.todo.findUniqueOrThrow({ where: { id: t.id } })).title).toBe('team');
  });

  it('malformed ids never match', async () => {
    for (const id of ['', 'x', "' OR 1=1 --"]) {
      expect(await repo.findVisible(id, v(U.alice))).toBeNull();
      expect(await repo.deleteVisible(id, v(U.alice))).toBe(false);
    }
  });
});

describe('update', () => {
  it('status change sets and clears completedAt; fields can be cleared', async () => {
    const t = await repo.createWithinLimit(
      { ...input('PERSONAL', U.alice, 'a'), details: 'd', dueAt: new Date('2027-01-01') },
      10,
    );
    const done = await repo.update(t!.id, v(U.alice), { status: 'DONE' });
    expect(done?.status).toBe('DONE');
    expect(done?.completedAt).toBeInstanceOf(Date);
    const reopened = await repo.update(t!.id, v(U.alice), {
      status: 'OPEN',
      details: null,
      dueAt: null,
      title: 'b',
    });
    expect(reopened).toMatchObject({
      status: 'OPEN',
      completedAt: null,
      details: null,
      dueAt: null,
      title: 'b',
    });
  });
});

describe('list and autocomplete', () => {
  it('keyset pages visit every row once, filter by status and scope, in 1 statement per page', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 23; i++) ids.push((await mk('PERSONAL', U.alice, `t${i}`)).id);
    await mk('GUILD', U.alice, 'guild one');
    await repo.update(ids[0]!, v(U.alice), { status: 'DONE' });

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { result, statements } = await measure(() =>
        repo.list(v(U.alice), 'PERSONAL', 'OPEN', cursor, 10),
      );
      expect(statements).toBe(1);
      seen.push(...result.items.map((t) => t.id));
      cursor = result.nextCursor;
      pages++;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(22);
    expect(seen).not.toContain(ids[0]);
    expect(new Set(seen).size).toBe(22);
  });

  it('GUILD list outside a server is empty; bad cursor is empty', async () => {
    await mk('GUILD', U.alice, 'g');
    expect((await repo.list(v(U.alice, null), 'GUILD', null, null, 10)).items).toEqual([]);
    expect((await repo.list(v(U.alice), 'GUILD', null, 'garbage', 10)).items).toEqual([]);
    expect((await repo.list(v(U.bob, G.other), 'GUILD', null, null, 10)).items).toEqual([]);
  });

  it('autocomplete is a literal case-insensitive prefix within the scope', async () => {
    await mk('PERSONAL', U.alice, 'Alpha');
    await mk('PERSONAL', U.alice, '50% off');
    await mk('GUILD', U.alice, 'Alpha guild');
    await mk('PERSONAL', U.bob, 'Alpha bob');
    const titles = async (s: TodoScope, p: string, viewer = v(U.alice)) =>
      (await repo.autocomplete(viewer, s, p, 25)).map((t) => t.title).sort();
    expect(await titles('PERSONAL', 'al')).toEqual(['Alpha']);
    expect(await titles('PERSONAL', '%')).toEqual([]);
    expect(await titles('PERSONAL', '5')).toEqual(['50% off']);
    expect(await titles('GUILD', 'al')).toEqual(['Alpha guild']);
    expect(await titles('GUILD', 'al', v(U.bob, G.other))).toEqual([]);
  });
});
