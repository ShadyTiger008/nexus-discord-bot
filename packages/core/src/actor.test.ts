import { describe, expect, it } from 'vitest';
import {
  jobContextSchema,
  requireGuild,
  requireManageGuild,
  requireOwner,
  type Actor,
} from './actor.js';
import { AppError } from './errors.js';

const U1 = '111111111111111111';
const U2 = '222222222222222222';
const G1 = '333333333333333333';

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: U1,
  guildId: G1,
  canManageGuild: false,
  ...over,
});

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return 'NO_THROW';
};

describe('actor authorization helpers', () => {
  it('requireGuild returns the guild id', () => expect(requireGuild(actor())).toBe(G1));
  it('requireGuild rejects DMs', () =>
    expect(codeOf(() => requireGuild(actor({ guildId: null })))).toBe('FORBIDDEN'));
  it('requireManageGuild rejects members without the permission', () =>
    expect(codeOf(() => requireManageGuild(actor()))).toBe('FORBIDDEN'));
  it('requireManageGuild accepts managers', () =>
    expect(requireManageGuild(actor({ canManageGuild: true }))).toBe(G1));
  it('requireManageGuild rejects managers outside a guild', () =>
    expect(codeOf(() => requireManageGuild(actor({ guildId: null, canManageGuild: true })))).toBe(
      'FORBIDDEN',
    ));
  it('requireOwner passes for the owner', () =>
    expect(codeOf(() => requireOwner(actor(), U1))).toBe('NO_THROW'));
  it('requireOwner hides existence from non-owners (IDOR)', () =>
    expect(codeOf(() => requireOwner(actor(), U2))).toBe('NOT_FOUND'));
});

describe('jobContextSchema', () => {
  it('accepts guild and DM contexts', () => {
    expect(jobContextSchema.safeParse({ userId: U1, guildId: G1 }).success).toBe(true);
    expect(jobContextSchema.safeParse({ userId: U1, guildId: null }).success).toBe(true);
  });
  it('rejects missing or malformed ids', () => {
    expect(jobContextSchema.safeParse({ userId: U1 }).success).toBe(false);
    expect(jobContextSchema.safeParse({ userId: 'abc', guildId: G1 }).success).toBe(false);
    expect(jobContextSchema.safeParse({ userId: 123, guildId: G1 }).success).toBe(false);
  });
});
