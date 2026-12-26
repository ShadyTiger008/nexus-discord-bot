import { describe, expect, it } from 'vitest';
import type { Actor } from '../actor.js';
import { AppError, type AppErrorCode } from '../errors.js';
import { FakeNoteRepository } from './note-repository.fake.js';
import { NoteService } from './service.js';
import { NOTE_LIMITS } from './types.js';

const U = {
  owner: '100000000000000001',
  editor: '100000000000000002',
  viewer: '100000000000000003',
  guildie: '100000000000000004',
  stranger: '100000000000000005',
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
  const repo = new FakeNoteRepository();
  const svc = new NoteService(repo);
  const owner = actor(U.owner);
  return { repo, svc, owner };
}

async function withNote(title = 'Groceries', body = 'milk eggs bread') {
  const ctx = setup();
  const note = await ctx.svc.create(ctx.owner, { title, body });
  return { ...ctx, note };
}

describe('NoteService.create', () => {
  it('creates a private note owned by the actor, trimming the title', async () => {
    const { svc, owner } = setup();
    const n = await svc.create(owner, { title: '  Plan  ', body: 'x' });
    expect(n).toMatchObject({ title: 'Plan', ownerUserId: U.owner, visibility: 'PRIVATE' });
  });

  it.each([
    [{}],
    [{ title: '   ', body: 'x' }],
    [{ title: 'a', body: '' }],
    [{ title: 'a'.repeat(NOTE_LIMITS.titleMax + 1), body: 'x' }],
    [{ title: 'a', body: 'x'.repeat(NOTE_LIMITS.bodyMax + 1) }],
    ['nonsense'],
    [null],
  ])('rejects invalid input %j', async (input) => {
    const { svc, owner, repo } = setup();
    expect(await codeOf(svc.create(owner, input))).toBe('VALIDATION');
    expect(repo.notes.size).toBe(0);
  });

  it('ignores an ownerUserId smuggled into the payload', async () => {
    const { svc, owner } = setup();
    const n = await svc.create(owner, { title: 'a', body: 'b', ownerUserId: U.stranger });
    expect(n.ownerUserId).toBe(U.owner);
  });

  it('enforces the per-user cap, per user', async () => {
    const { svc, owner } = setup();
    for (let i = 0; i < NOTE_LIMITS.maxPerUser; i++) {
      await svc.create(owner, { title: `n${i}`, body: 'b' });
    }
    expect(await codeOf(svc.create(owner, { title: 'one more', body: 'b' }))).toBe('VALIDATION');
    expect(await codeOf(svc.create(actor(U.stranger), { title: 'fine', body: 'b' }))).toBe(
      'NO_THROW',
    );
  });
});

describe('NoteService.get / access levels', () => {
  it('owner sees OWNER; stranger and malformed ids get NOT_FOUND', async () => {
    const { svc, owner, note } = await withNote();
    expect((await svc.get(owner, note.id)).access).toBe('OWNER');
    expect(await codeOf(svc.get(actor(U.stranger), note.id))).toBe('NOT_FOUND');
    for (const bad of ['', 'not-a-uuid', 42, null, `${note.id}; x`]) {
      expect(await codeOf(svc.get(owner, bad))).toBe('NOT_FOUND');
    }
  });

  it('USER shares grant VIEW or EDIT to that user only', async () => {
    const { svc, owner, note } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.viewer });
    await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
    expect((await svc.get(actor(U.viewer), note.id)).access).toBe('VIEW');
    expect((await svc.get(actor(U.editor), note.id)).access).toBe('EDIT');
    expect(await codeOf(svc.get(actor(U.stranger), note.id))).toBe('NOT_FOUND');
  });

  it('GUILD shares work only while acting in that server', async () => {
    const { svc, owner, note } = await withNote();
    await svc.share(owner, note.id, { type: 'GUILD' }); // owner acts in G.home
    expect((await svc.get(actor(U.guildie, G.home), note.id)).access).toBe('VIEW');
    expect(await codeOf(svc.get(actor(U.guildie, G.other), note.id))).toBe('NOT_FOUND');
    expect(await codeOf(svc.get(actor(U.guildie, null), note.id))).toBe('NOT_FOUND');
  });
});

describe('NoteService.update', () => {
  it('owner and EDIT grantee can edit; VIEW grantee is FORBIDDEN; stranger NOT_FOUND', async () => {
    const { svc, owner, note } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
    await svc.share(owner, note.id, { type: 'USER', userId: U.viewer }, 'VIEW');
    expect((await svc.update(owner, note.id, { title: 'T1' })).title).toBe('T1');
    expect((await svc.update(actor(U.editor), note.id, { body: 'B2' })).body).toBe('B2');
    expect(await codeOf(svc.update(actor(U.viewer), note.id, { title: 'x' }))).toBe('FORBIDDEN');
    expect(await codeOf(svc.update(actor(U.stranger), note.id, { title: 'x' }))).toBe('NOT_FOUND');
  });

  it('an editor cannot change ownership via the payload', async () => {
    const { svc, owner, note, repo } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
    await svc.update(actor(U.editor), note.id, { title: 'T', ownerUserId: U.editor });
    expect(repo.notes.get(note.id)?.ownerUserId).toBe(U.owner);
  });

  it.each([[{}], [{ title: '' }], [{ body: 'x'.repeat(NOTE_LIMITS.bodyMax + 1) }]])(
    'rejects invalid patch %j',
    async (patch) => {
      const { svc, owner, note } = await withNote();
      expect(await codeOf(svc.update(owner, note.id, patch))).toBe('VALIDATION');
    },
  );
});

describe('NoteService.delete', () => {
  it('only the owner can delete; shares go with the note', async () => {
    const { svc, owner, note, repo } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
    expect(await codeOf(svc.delete(actor(U.editor), note.id))).toBe('FORBIDDEN');
    expect(await codeOf(svc.delete(actor(U.stranger), note.id))).toBe('NOT_FOUND');
    await svc.delete(owner, note.id);
    expect(repo.notes.size).toBe(0);
    expect(repo.shares).toHaveLength(0);
    expect(await codeOf(svc.get(owner, note.id))).toBe('NOT_FOUND');
  });
});

describe('NoteService.share / unshare', () => {
  it('marks the note SHARED and revokes access immediately on unshare', async () => {
    const { svc, owner, note, repo } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.viewer });
    expect(repo.notes.get(note.id)?.visibility).toBe('SHARED');
    await svc.unshare(owner, note.id, { type: 'USER', userId: U.viewer });
    expect(await codeOf(svc.get(actor(U.viewer), note.id))).toBe('NOT_FOUND');
    expect(repo.notes.get(note.id)?.visibility).toBe('PRIVATE');
  });

  it('re-sharing upgrades the permission instead of duplicating', async () => {
    const { svc, owner, note, repo } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.viewer }, 'VIEW');
    await svc.share(owner, note.id, { type: 'USER', userId: U.viewer }, 'EDIT');
    expect(repo.shares).toHaveLength(1);
    expect((await svc.get(actor(U.viewer), note.id)).access).toBe('EDIT');
  });

  it('only the owner can share, unshare or list shares (others get NOT_FOUND)', async () => {
    const { svc, owner, note } = await withNote();
    await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
    const editor = actor(U.editor);
    expect(await codeOf(svc.share(editor, note.id, { type: 'USER', userId: U.stranger }))).toBe(
      'NOT_FOUND',
    );
    expect(await codeOf(svc.unshare(editor, note.id, { type: 'USER', userId: U.viewer }))).toBe(
      'NOT_FOUND',
    );
    expect(await codeOf(svc.listShares(editor, note.id))).toBe('NOT_FOUND');
    expect(await svc.listShares(owner, note.id)).toHaveLength(1);
  });

  it('rejects sharing with yourself, malformed users and bad permissions', async () => {
    const { svc, owner, note } = await withNote();
    expect(await codeOf(svc.share(owner, note.id, { type: 'USER', userId: U.owner }))).toBe(
      'VALIDATION',
    );
    expect(await codeOf(svc.share(owner, note.id, { type: 'USER', userId: 'abc' }))).toBe(
      'VALIDATION',
    );
    expect(
      await codeOf(svc.share(owner, note.id, { type: 'USER', userId: U.viewer }, 'ADMIN')),
    ).toBe('VALIDATION');
  });

  it('a GUILD share always targets the server the owner is acting in; none in DMs', async () => {
    const { svc, note, repo } = await withNote();
    await svc.share(actor(U.owner, G.other), note.id, { type: 'GUILD' });
    expect(repo.shares[0]).toMatchObject({ targetType: 'GUILD', targetId: G.other });
    expect(await codeOf(svc.share(actor(U.owner, null), note.id, { type: 'GUILD' }))).toBe(
      'FORBIDDEN',
    );
  });

  it('caps shares per note', async () => {
    const { svc, owner, note } = await withNote();
    for (let i = 0; i < NOTE_LIMITS.maxSharesPerNote; i++) {
      await svc.share(owner, note.id, { type: 'USER', userId: `3${String(i).padStart(17, '0')}` });
    }
    expect(
      await codeOf(svc.share(owner, note.id, { type: 'USER', userId: '399999999999999999' })),
    ).toBe('VALIDATION');
  });

  it('unshare of a non-existent share is NOT_FOUND', async () => {
    const { svc, owner, note } = await withNote();
    expect(await codeOf(svc.unshare(owner, note.id, { type: 'USER', userId: U.viewer }))).toBe(
      'NOT_FOUND',
    );
  });
});

describe('NoteService lists, search, autocomplete', () => {
  async function seeded() {
    const ctx = setup();
    const mine = await ctx.svc.create(ctx.owner, { title: 'Mine', body: 'secret pineapple' });
    const other = await ctx.svc.create(actor(U.stranger), { title: 'Theirs', body: 'pineapple' });
    const shared = await ctx.svc.create(actor(U.editor), { title: 'Shared', body: 'pineapple' });
    await ctx.svc.share(actor(U.editor), shared.id, { type: 'USER', userId: U.owner });
    return { ...ctx, mine, other, shared };
  }

  it('search returns only owned + shared-with-me notes', async () => {
    const { svc, owner, mine, shared } = await seeded();
    const ids = (await svc.search(owner, 'pineapple')).map((n) => n.id).sort();
    expect(ids).toEqual([mine.id, shared.id].sort());
  });

  it('listOwned excludes shared-in notes; listSharedWithMe excludes own and private ones', async () => {
    const { svc, owner, mine, shared } = await seeded();
    expect((await svc.listOwned(owner)).items.map((n) => n.id)).toEqual([mine.id]);
    expect((await svc.listSharedWithMe(owner)).items.map((n) => n.id)).toEqual([shared.id]);
  });

  it('autocomplete is scoped and never leaks other users titles', async () => {
    const { svc, owner } = await seeded();
    expect(await svc.autocomplete(owner, 'The')).toEqual([]);
    expect((await svc.autocomplete(owner, 'sh')).map((n) => n.title)).toEqual(['Shared']);
  });

  it('autocomplete tolerates odd input and truncates long prefixes', async () => {
    const { svc, owner } = await seeded();
    await expect(svc.autocomplete(owner, '%_\\' + 'x'.repeat(500))).resolves.toEqual([]);
  });

  it.each(['', '   ', 'x'.repeat(NOTE_LIMITS.queryMax + 1), 5, null])(
    'search rejects invalid query %j',
    async (q) => {
      const { svc, owner } = setup();
      expect(await codeOf(svc.search(owner, q))).toBe('VALIDATION');
    },
  );

  it('keyset pagination visits every note exactly once', async () => {
    const { svc, owner } = setup();
    for (let i = 0; i < 25; i++) await svc.create(owner, { title: `n${i}`, body: 'b' });
    const seen: string[] = [];
    let cursor = null;
    let pages = 0;
    do {
      const page = await svc.listOwned(owner, cursor);
      seen.push(...page.items.map((n) => n.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(25);
  });
});
