import { UnrecoverableError, type Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { createLogger } from '@nexus/shared';
import { createSystemProcessor, PING_JOB } from './processors.js';

const run = createSystemProcessor(createLogger({ level: 'silent', service: 't' }));
const job = (name: string, data: unknown) => ({ id: '1', name, data }) as unknown as Job;
const ctx = { userId: '111111111111111111', guildId: '222222222222222222' };

describe('system processor', () => {
  it('processes a valid ping and is idempotent', async () => {
    expect(await run(job(PING_JOB, ctx))).toEqual({ ok: true });
    expect(await run(job(PING_JOB, ctx))).toEqual({ ok: true });
  });

  it('accepts a DM context (guildId null)', async () => {
    expect(await run(job(PING_JOB, { ...ctx, guildId: null }))).toEqual({ ok: true });
  });

  it.each([undefined, {}, { userId: 'x', guildId: null }, { userId: ctx.userId }, 'str'])(
    'fails permanently (no retry) on invalid context %j',
    async (data) => {
      await expect(run(job(PING_JOB, data))).rejects.toBeInstanceOf(UnrecoverableError);
    },
  );

  it('fails permanently on unknown job names', async () => {
    await expect(run(job('nope', ctx))).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
