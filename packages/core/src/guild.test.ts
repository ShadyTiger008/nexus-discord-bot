import { describe, expect, it } from 'vitest';
import type { Actor } from './actor.js';
import { AppError } from './errors.js';
import {
  GuildService,
  type GuildRepository,
  type GuildSettings,
  type GuildSettingsPatch,
} from './guild.js';

const G_A = '100000000000000001';
const G_B = '100000000000000002';
const USER = '200000000000000001';

class FakeRepo implements GuildRepository {
  readonly settings = new Map<string, GuildSettings>();
  readonly calls: string[] = [];
  upsertJoined(guildId: string): Promise<void> {
    this.calls.push(`join:${guildId}`);
    this.settings.set(guildId, { guildId, locale: 'en' });
    return Promise.resolve();
  }
  markLeft(guildId: string): Promise<void> {
    this.calls.push(`left:${guildId}`);
    return Promise.resolve();
  }
  getSettings(guildId: string): Promise<GuildSettings | null> {
    this.calls.push(`get:${guildId}`);
    return Promise.resolve(this.settings.get(guildId) ?? null);
  }
  updateSettings(guildId: string, patch: GuildSettingsPatch): Promise<GuildSettings | null> {
    this.calls.push(`update:${guildId}`);
    const cur = this.settings.get(guildId);
    if (!cur) return Promise.resolve(null);
    const next = { ...cur, ...patch };
    this.settings.set(guildId, next);
    return Promise.resolve(next);
  }
}

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: USER,
  guildId: G_A,
  canManageGuild: false,
  ...over,
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return 'NO_THROW';
}

async function setup() {
  const repo = new FakeRepo();
  const svc = new GuildService(repo);
  await svc.onGuildJoined(G_A);
  await svc.onGuildJoined(G_B);
  repo.calls.length = 0;
  return { repo, svc };
}

describe('GuildService', () => {
  it('returns settings for the actor’s own guild only', async () => {
    const { svc, repo } = await setup();
    await svc.getSettings(actor());
    expect(repo.calls).toEqual([`get:${G_A}`]); // never touches guild B
  });

  it('rejects reads outside a guild', async () => {
    const { svc, repo } = await setup();
    expect(await codeOf(svc.getSettings(actor({ guildId: null })))).toBe('FORBIDDEN');
    expect(repo.calls).toEqual([]);
  });

  it('reports NOT_FOUND for an unregistered guild', async () => {
    const { svc } = await setup();
    expect(await codeOf(svc.getSettings(actor({ guildId: '999999999999999999' })))).toBe(
      'NOT_FOUND',
    );
  });

  it('update requires Manage Server and does not hit the repo otherwise', async () => {
    const { svc, repo } = await setup();
    expect(await codeOf(svc.updateSettings(actor(), { locale: 'en' }))).toBe('FORBIDDEN');
    expect(repo.calls).toEqual([]);
  });

  it('update validates input after authorization', async () => {
    const { svc, repo } = await setup();
    const mgr = actor({ canManageGuild: true });
    expect(await codeOf(svc.updateSettings(mgr, { locale: 'xx' }))).toBe('VALIDATION');
    expect(await codeOf(svc.updateSettings(mgr, 'nonsense'))).toBe('VALIDATION');
    expect(repo.calls).toEqual([]);
  });

  it('update applies the patch to the actor’s guild only', async () => {
    const { svc, repo } = await setup();
    const out = await svc.updateSettings(actor({ canManageGuild: true }), { locale: 'en' });
    expect(out.guildId).toBe(G_A);
    expect(repo.calls).toEqual([`update:${G_A}`]);
  });

  it('ignores a client-supplied guildId in the payload (scope comes from the actor)', async () => {
    const { svc, repo } = await setup();
    await svc.updateSettings(actor({ canManageGuild: true }), { locale: 'en', guildId: G_B });
    expect(repo.calls).toEqual([`update:${G_A}`]);
  });

  it('lifecycle events validate the snowflake', async () => {
    const { svc } = await setup();
    await expect(svc.onGuildJoined('not-a-snowflake')).rejects.toThrow();
    await expect(svc.onGuildLeft('1')).rejects.toThrow();
  });

  it('lifecycle events call the repo with the id', async () => {
    const { svc, repo } = await setup();
    await svc.onGuildLeft(G_A);
    expect(repo.calls).toEqual([`left:${G_A}`]);
  });
});
