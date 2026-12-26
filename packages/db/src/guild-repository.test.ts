import { describe, expect, it } from 'vitest';
import type { PrismaClient } from './client.js';
import { PrismaGuildRepository } from './guild-repository.js';

// A client that explodes if touched proves validation happens BEFORE any query.
const untouchable = new Proxy(
  {},
  {
    get() {
      throw new Error('database must not be queried with an invalid scope');
    },
  },
) as PrismaClient;

describe('PrismaGuildRepository scope guard', () => {
  const repo = new PrismaGuildRepository(untouchable);
  const bad = ['', 'abc', '1', "1' OR '1'='1", '123456789012345678901'];

  it.each(bad)('rejects invalid guild id %j on every method', async (id) => {
    await expect(repo.upsertJoined(id)).rejects.toThrow(TypeError);
    await expect(repo.markLeft(id)).rejects.toThrow(TypeError);
    await expect(repo.getSettings(id)).rejects.toThrow(TypeError);
    await expect(repo.updateSettings(id, {})).rejects.toThrow(TypeError);
  });

  it('cannot be called without a scope (compile-time)', () => {
    // @ts-expect-error guildId is required: there is no unscoped read
    const call = () => repo.getSettings();
    expect(call).toBeTypeOf('function');
  });
});
