import { describe, expect, it } from 'vitest';
import type { Actor } from '../actor.js';
import { AppError } from '../errors.js';
import { FakeNoteRepository } from './note-repository.fake.js';
import { NoteService } from './service.js';

/**
 * Table-driven from the permissions matrix (docs/design/initial-design.md, section C).
 * Adding a NoteService method that takes a note id without adding a row here should be a review blocker.
 */
const HOME = '200000000000000001';
const OTHER = '200000000000000002';
const id = (n: number) => `1000000000000000${String(n).padStart(2, '0')}`;
const U = { owner: id(1), editor: id(2), viewer: id(3), guildie: id(4), stranger: id(5) };

type Who = 'owner' | 'editor' | 'viewer' | 'guildMember' | 'guildMemberElsewhere' | 'stranger';
type Op = 'get' | 'update' | 'delete' | 'share' | 'unshare' | 'listShares';
type Outcome = 'OK' | 'FORBIDDEN' | 'NOT_FOUND';

const actors: Record<Who, Actor> = {
  owner: { userId: U.owner, guildId: HOME, canManageGuild: true },
  editor: { userId: U.editor, guildId: HOME, canManageGuild: false },
  viewer: { userId: U.viewer, guildId: HOME, canManageGuild: false },
  guildMember: { userId: U.guildie, guildId: HOME, canManageGuild: true },
  guildMemberElsewhere: { userId: U.guildie, guildId: OTHER, canManageGuild: true },
  // Unrelated server: HOME has a GUILD share, so a stranger in HOME would be a legitimate viewer.
  stranger: { userId: U.stranger, guildId: '200000000000000003', canManageGuild: true },
};

// Manage Server never matters for notes: ownership and shares only.
const matrix: Record<Op, Record<Who, Outcome>> = {
  get: {
    owner: 'OK',
    editor: 'OK',
    viewer: 'OK',
    guildMember: 'OK',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
  update: {
    owner: 'OK',
    editor: 'OK',
    viewer: 'FORBIDDEN',
    guildMember: 'FORBIDDEN',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
  delete: {
    owner: 'OK',
    editor: 'FORBIDDEN',
    viewer: 'FORBIDDEN',
    guildMember: 'FORBIDDEN',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
  share: {
    owner: 'OK',
    editor: 'NOT_FOUND',
    viewer: 'NOT_FOUND',
    guildMember: 'NOT_FOUND',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
  unshare: {
    owner: 'OK',
    editor: 'NOT_FOUND',
    viewer: 'NOT_FOUND',
    guildMember: 'NOT_FOUND',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
  listShares: {
    owner: 'OK',
    editor: 'NOT_FOUND',
    viewer: 'NOT_FOUND',
    guildMember: 'NOT_FOUND',
    guildMemberElsewhere: 'NOT_FOUND',
    stranger: 'NOT_FOUND',
  },
};

async function fixture() {
  const svc = new NoteService(new FakeNoteRepository());
  const owner = actors.owner;
  const note = await svc.create(owner, { title: 'T', body: 'B' });
  await svc.share(owner, note.id, { type: 'USER', userId: U.editor }, 'EDIT');
  await svc.share(owner, note.id, { type: 'USER', userId: U.viewer }, 'VIEW');
  await svc.share(owner, note.id, { type: 'USER', userId: id(8) }, 'VIEW'); // target of `unshare`
  await svc.share(owner, note.id, { type: 'GUILD' }, 'VIEW'); // HOME
  return { svc, note };
}

const run = (svc: NoteService, op: Op, a: Actor, noteId: string): Promise<unknown> => {
  switch (op) {
    case 'get':
      return svc.get(a, noteId);
    case 'update':
      return svc.update(a, noteId, { title: 'changed' });
    case 'delete':
      return svc.delete(a, noteId);
    case 'share':
      return svc.share(a, noteId, { type: 'USER', userId: id(9) });
    case 'unshare':
      return svc.unshare(a, noteId, { type: 'USER', userId: id(8) });
    case 'listShares':
      return svc.listShares(a, noteId);
  }
};

const cases = (Object.keys(matrix) as Op[]).flatMap((op) =>
  (Object.keys(actors) as Who[]).map((who) => [op, who, matrix[op][who]] as const),
);

describe('note authorization matrix', () => {
  it.each(cases)('%s as %s -> %s', async (op, who, expected) => {
    const { svc, note } = await fixture();
    let outcome: Outcome = 'OK';
    try {
      await run(svc, op, actors[who], note.id);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      outcome = e.code as Outcome;
    }
    expect(outcome).toBe(expected);
  });
});
