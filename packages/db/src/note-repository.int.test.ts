import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Viewer } from '@nexus/core';
import { PrismaNoteRepository } from './note-repository.js';
import { createCountingTestDb } from './query-counter.testkit.js';

// Real Postgres (nexus_test, guarded). Fixture ids only; cleanup is scoped to them.
const U = {
  owner: '910000000000000001',
  editor: '910000000000000002',
  viewer: '910000000000000003',
  guildie: '910000000000000004',
  stranger: '910000000000000005',
};
const G = { home: '920000000000000001', other: '920000000000000002' };
const ALL_USERS = [...Object.values(U), '910000000000000006', '910000000000000007'];

const { db, measure } = createCountingTestDb();
const repo = new PrismaNoteRepository(db);
const v = (userId: string, guildId: string | null = G.home): Viewer => ({ userId, guildId });

async function mk(owner: string, title: string, body = 'body') {
  const n = await repo.createWithinLimit({ ownerUserId: owner, title, body }, 10_000);
  if (n === null) throw new Error('unexpected limit');
  return n;
}
const share = (
  id: string,
  type: 'USER' | 'GUILD',
  target: string,
  permission: 'VIEW' | 'EDIT' = 'VIEW',
) => repo.addShare(id, U.owner, { targetType: type, targetId: target, permission }, 50);

beforeEach(async () => {
  await db.note.deleteMany({ where: { ownerUserId: { in: ALL_USERS } } }); // shares cascade
});
afterAll(async () => {
  await db.note.deleteMany({ where: { ownerUserId: { in: ALL_USERS } } });
  await db.$disconnect();
});

describe('DB constraints (cannot be bypassed even by a buggy caller)', () => {
  it('rejects blank titles and bodies over 4000 chars', async () => {
    const base = { ownerUserId: U.owner };
    await expect(db.note.create({ data: { ...base, title: '   ', body: 'x' } })).rejects.toThrow();
    await expect(
      db.note.create({ data: { ...base, title: 't', body: 'x'.repeat(4001) } }),
    ).rejects.toThrow();
    await expect(
      db.note.create({ data: { ...base, title: 't', body: 'x'.repeat(4000) } }),
    ).resolves.toBeDefined();
  });
});

describe('createWithinLimit', () => {
  it('stops at the cap and the cap is per owner', async () => {
    const mkLimited = (owner: string) =>
      repo.createWithinLimit({ ownerUserId: owner, title: 't', body: 'b' }, 2);
    expect(await mkLimited(U.owner)).not.toBeNull();
    expect(await mkLimited(U.owner)).not.toBeNull();
    expect(await mkLimited(U.owner)).toBeNull();
    expect(await mkLimited(U.editor)).not.toBeNull();
  });

  it('is exact under concurrency (advisory lock)', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        repo.createWithinLimit({ ownerUserId: U.owner, title: 't', body: 'b' }, 3),
      ),
    );
    expect(results.filter((r) => r !== null)).toHaveLength(3);
    expect(await db.note.count({ where: { ownerUserId: U.owner } })).toBe(3);
  });

  it('rejects a malformed owner id before touching the database', async () => {
    await expect(
      repo.createWithinLimit({ ownerUserId: "1' OR '1'='1", title: 't', body: 'b' }, 5),
    ).rejects.toThrow(TypeError);
  });
});

describe('findVisible and grants', () => {
  it('owner, USER share, GUILD share (only in that guild); everyone else gets null', async () => {
    const n = await mk(U.owner, 'secret');
    await share(n.id, 'USER', U.editor, 'EDIT');
    await share(n.id, 'GUILD', G.home);
    // the owner is visible with no grants outside HOME (inside HOME the GUILD grant applies too;
    // the service decides OWNER first, so that is harmless)
    expect((await repo.findVisible(n.id, v(U.owner, G.other)))?.grants).toEqual([]);
    // editor is also acting in HOME, so both the USER EDIT grant and the GUILD VIEW grant apply
    expect([...((await repo.findVisible(n.id, v(U.editor)))?.grants ?? [])].sort()).toEqual([
      'EDIT',
      'VIEW',
    ]);
    expect((await repo.findVisible(n.id, v(U.guildie, G.home)))?.grants).toEqual(['VIEW']);
    expect(await repo.findVisible(n.id, v(U.guildie, G.other))).toBeNull();
    expect(await repo.findVisible(n.id, v(U.guildie, null))).toBeNull();
    expect(await repo.findVisible(n.id, v(U.stranger, G.other))).toBeNull();
  });

  it('malformed ids never match', async () => {
    for (const id of ['', 'x', "' OR 1=1 --", '00000000-0000-0000-0000-000000000000']) {
      expect(await repo.findVisible(id, v(U.owner))).toBeNull();
    }
  });

  it('takes at most 2 statements', async () => {
    const n = await mk(U.owner, 't');
    const { statements } = await measure(() => repo.findVisible(n.id, v(U.owner)));
    expect(statements).toBeLessThanOrEqual(2);
  });
});

describe('update / delete', () => {
  it('EDIT grantee and owner can update; VIEW and strangers cannot', async () => {
    const n = await mk(U.owner, 'orig');
    await share(n.id, 'USER', U.editor, 'EDIT');
    await share(n.id, 'USER', U.viewer, 'VIEW');
    expect((await repo.update(n.id, v(U.editor), { title: 'by editor' }))?.title).toBe('by editor');
    expect((await repo.update(n.id, v(U.owner), { body: 'new body' }))?.body).toBe('new body');
    expect(await repo.update(n.id, v(U.viewer), { title: 'nope' })).toBeNull();
    expect(await repo.update(n.id, v(U.stranger), { title: 'nope' })).toBeNull();
    expect((await db.note.findUniqueOrThrow({ where: { id: n.id } })).title).toBe('by editor');
  });

  it('a GUILD EDIT share grants edit only inside that guild', async () => {
    const n = await mk(U.owner, 't');
    await share(n.id, 'GUILD', G.home, 'EDIT');
    expect(await repo.update(n.id, v(U.guildie, G.other), { title: 'x' })).toBeNull();
    expect(await repo.update(n.id, v(U.guildie, G.home), { title: 'x' })).not.toBeNull();
  });

  it('only the owner deletes; shares cascade', async () => {
    const n = await mk(U.owner, 't');
    await share(n.id, 'USER', U.editor, 'EDIT');
    expect(await repo.deleteOwned(n.id, U.editor)).toBe(false);
    expect(await repo.deleteOwned(n.id, U.owner)).toBe(true);
    expect(await db.noteShare.count({ where: { noteId: n.id } })).toBe(0);
    expect(await repo.deleteOwned('nope', U.owner)).toBe(false);
  });
});

describe('listing, pagination', () => {
  it('keyset pages are stable with identical timestamps and mid-paging inserts', async () => {
    const t = new Date('2026-06-01T00:00:00.000Z');
    await db.note.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        ownerUserId: U.owner,
        title: `n${i}`,
        body: 'b',
        updatedAt: t, // identical: forces the id tie-break
      })),
    });
    const seen: string[] = [];
    let cursor = null;
    let pages = 0;
    do {
      const page = await repo.listOwned(U.owner, cursor, 10);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
      pages++;
      if (pages === 1) await mk(U.owner, 'inserted mid-paging'); // newer: must not duplicate or skip
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it('list items carry a preview, not the full body', async () => {
    await mk(U.owner, 't', 'x'.repeat(500));
    const page = await repo.listOwned(U.owner, null, 10);
    expect(page.items[0]?.preview).toHaveLength(80);
    expect(page.items[0]).not.toHaveProperty('body');
  });

  it('listSharedWithMe excludes own and unshared notes and respects the server', async () => {
    const shared = await mk(U.owner, 'shared');
    await mk(U.owner, 'private');
    const own = await mk(U.viewer, 'viewers own');
    await share(shared.id, 'USER', U.viewer);
    await share(shared.id, 'GUILD', G.home);
    const ids = async (viewer: Viewer) =>
      (await repo.listSharedWithMe(viewer, null, 10)).items.map((i) => i.id);
    expect(await ids(v(U.viewer))).toEqual([shared.id]);
    expect(await ids(v(U.viewer))).not.toContain(own.id);
    expect(await ids(v(U.guildie, G.home))).toEqual([shared.id]);
    expect(await ids(v(U.guildie, G.other))).toEqual([]);
    expect(await ids(v(U.stranger, null))).toEqual([]);
  });

  it('each list/search/autocomplete call is a single statement', async () => {
    await mk(U.owner, 'alpha', 'beta');
    const { statements: a } = await measure(() => repo.listOwned(U.owner, null, 10));
    const { statements: b } = await measure(() => repo.listSharedWithMe(v(U.owner), null, 10));
    const { statements: c } = await measure(() => repo.search(v(U.owner), 'alpha', 10));
    const { statements: d } = await measure(() => repo.autocomplete(v(U.owner), 'al', 25));
    expect([a, b, c, d]).toEqual([1, 1, 1, 1]);
  });
});

describe('search and autocomplete', () => {
  it('returns only owned + shared-with-me notes', async () => {
    const mine = await mk(U.owner, 'pineapple plan');
    await mk(U.stranger, 'pineapple secret');
    const shared = await mk(U.editor, 'pineapple shared');
    await repo.addShare(
      shared.id,
      U.editor,
      { targetType: 'USER', targetId: U.owner, permission: 'VIEW' },
      50,
    );
    const hits = (await repo.search(v(U.owner), 'pineapple', 10)).map((h) => h.id).sort();
    expect(hits).toEqual([mine.id, shared.id].sort());
  });

  it('ranks title matches above body matches', async () => {
    await mk(U.owner, 'unrelated', 'mentions kiwi once');
    const t = await mk(U.owner, 'kiwi', 'nothing');
    const hits = await repo.search(v(U.owner), 'kiwi', 10);
    expect(hits[0]?.id).toBe(t.id);
  });

  it('treats hostile query text as data', async () => {
    await mk(U.owner, 'normal', 'text');
    for (const q of ['"unterminated', "'; select 1 --", '& | ! ( )', '\\', 'a'.repeat(100)]) {
      await expect(repo.search(v(U.owner), q, 10)).resolves.toBeDefined();
    }
  });

  it('autocomplete is a literal case-insensitive prefix, scoped, wildcard-safe', async () => {
    await mk(U.owner, 'Groceries');
    await mk(U.owner, '100% done');
    await mk(U.stranger, 'Groceries secret');
    const titles = async (p: string) =>
      (await repo.autocomplete(v(U.owner), p, 25)).map((i) => i.title).sort();
    expect(await titles('gro')).toEqual(['Groceries']);
    expect(await titles('%')).toEqual([]); // '%' is literal: no title starts with it
    expect(await titles('1')).toEqual(['100% done']);
    expect(await titles('')).toEqual(['100% done', 'Groceries']);
  });
});

describe('shares', () => {
  it('addShare: owner only, upserts permission, toggles visibility', async () => {
    const n = await mk(U.owner, 't');
    expect(
      await repo.addShare(
        n.id,
        U.editor,
        { targetType: 'USER', targetId: U.viewer, permission: 'VIEW' },
        50,
      ),
    ).toBe('NOT_FOUND');
    expect(await share(n.id, 'USER', U.viewer, 'VIEW')).toBe('OK');
    expect(await share(n.id, 'USER', U.viewer, 'EDIT')).toBe('OK');
    expect(await db.noteShare.count({ where: { noteId: n.id } })).toBe(1);
    expect((await db.note.findUniqueOrThrow({ where: { id: n.id } })).visibility).toBe('SHARED');
    expect(await repo.removeShare(n.id, U.editor, { targetType: 'USER', targetId: U.viewer })).toBe(
      false,
    );
    expect(await repo.removeShare(n.id, U.owner, { targetType: 'USER', targetId: U.viewer })).toBe(
      true,
    );
    expect(await repo.removeShare(n.id, U.owner, { targetType: 'USER', targetId: U.viewer })).toBe(
      false,
    );
    expect((await db.note.findUniqueOrThrow({ where: { id: n.id } })).visibility).toBe('PRIVATE');
  });

  it('share cap is exact under concurrency, and updating an existing share never hits it', async () => {
    const n = await mk(U.owner, 't');
    const targets = Array.from({ length: 6 }, (_, i) => `93000000000000000${i}`);
    const results = await Promise.all(
      targets.map((t) =>
        repo.addShare(n.id, U.owner, { targetType: 'USER', targetId: t, permission: 'VIEW' }, 2),
      ),
    );
    expect(results.filter((r) => r === 'OK')).toHaveLength(2);
    expect(results.filter((r) => r === 'LIMIT')).toHaveLength(4);
    const first = await db.noteShare.findFirstOrThrow({ where: { noteId: n.id } });
    expect(
      await repo.addShare(
        n.id,
        U.owner,
        { targetType: 'USER', targetId: first.targetId, permission: 'EDIT' },
        2,
      ),
    ).toBe('OK');
  });

  it('listShares is owner-only', async () => {
    const n = await mk(U.owner, 't');
    await share(n.id, 'USER', U.viewer);
    expect(await repo.listShares(n.id, U.owner)).toHaveLength(1);
    expect(await repo.listShares(n.id, U.viewer)).toBeNull();
    expect(await repo.listShares('nope', U.owner)).toBeNull();
  });
});
