import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from '@nexus/shared';
import { createPrismaClient, type PrismaClient } from './client.js';
import { PrismaGuildRepository } from './guild-repository.js';

// Needs the migration applied to the local nexus_test DB. See docs/testing.md.
const G_A = '900000000000000001';
const G_B = '900000000000000002';

let db: PrismaClient;
let repo: PrismaGuildRepository;

beforeAll(() => {
  db = createPrismaClient(testDatabaseUrl()); // throws unless localhost + *_test
  repo = new PrismaGuildRepository(db);
});
afterAll(async () => {
  await db.$disconnect();
});
beforeEach(async () => {
  // Scoped cleanup of this suite's own fixture ids only (cascades to settings).
  await db.guild.deleteMany({ where: { id: { in: [G_A, G_B] } } });
});

describe('PrismaGuildRepository (postgres)', () => {
  it('upsertJoined creates guild + default settings and is idempotent', async () => {
    await repo.upsertJoined(G_A);
    await repo.upsertJoined(G_A);
    expect(await repo.getSettings(G_A)).toEqual({ guildId: G_A, locale: 'en' });
    expect(await db.guild.count({ where: { id: G_A } })).toBe(1);
  });

  it('settings are isolated per guild', async () => {
    await repo.upsertJoined(G_A);
    await repo.upsertJoined(G_B);
    expect(await repo.getSettings(G_A)).toMatchObject({ guildId: G_A });
    expect(await repo.getSettings(G_B)).toMatchObject({ guildId: G_B });
    await repo.updateSettings(G_A, { locale: 'en' });
    expect((await repo.getSettings(G_B))?.guildId).toBe(G_B);
  });

  it('markLeft sets leftAt once; re-join clears it', async () => {
    await repo.upsertJoined(G_A);
    await repo.markLeft(G_A);
    const first = await db.guild.findUniqueOrThrow({ where: { id: G_A } });
    expect(first.leftAt).not.toBeNull();
    await repo.markLeft(G_A);
    const second = await db.guild.findUniqueOrThrow({ where: { id: G_A } });
    expect(second.leftAt?.getTime()).toBe(first.leftAt?.getTime());
    await repo.upsertJoined(G_A);
    expect((await db.guild.findUniqueOrThrow({ where: { id: G_A } })).leftAt).toBeNull();
  });

  it('unknown guild: reads and updates return null, markLeft is a no-op', async () => {
    expect(await repo.getSettings(G_B)).toBeNull();
    expect(await repo.updateSettings(G_B, { locale: 'en' })).toBeNull();
    await expect(repo.markLeft(G_B)).resolves.toBeUndefined();
  });

  it('deleting a guild cascades to its settings', async () => {
    await repo.upsertJoined(G_A);
    await db.guild.delete({ where: { id: G_A } });
    expect(await db.guildSettings.count({ where: { guildId: G_A } })).toBe(0);
  });
});
