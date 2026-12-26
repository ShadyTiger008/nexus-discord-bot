import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger, testRedisUrl } from '@nexus/shared';
import { createSystemProcessor, PING_JOB } from './processors.js';
import { defaultJobOptions } from './queues.js';

// Real Redis, db index 15 only (guarded). Unique queue name so runs never collide.
const queueName = `system-test-${Date.now()}`;
let redis: Redis;
let queue: Queue;
let worker: Worker;
let events: QueueEvents;

beforeAll(() => {
  redis = new Redis(testRedisUrl(), { maxRetriesPerRequest: null });
  queue = new Queue(queueName, { connection: redis, defaultJobOptions });
  events = new QueueEvents(queueName, { connection: redis.duplicate() });
  worker = new Worker(
    queueName,
    createSystemProcessor(createLogger({ level: 'silent', service: 't' })),
    {
      connection: redis,
      concurrency: 2,
    },
  );
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await queue.obliterate({ force: true }); // our own uniquely-named queue only
  await queue.close();
  redis.disconnect();
});

describe('system queue (redis)', () => {
  it('processes a valid job to completion', async () => {
    const job = await queue.add(PING_JOB, { userId: '111111111111111111', guildId: null });
    const result: unknown = await job.waitUntilFinished(events, 10_000);
    expect(result).toEqual({ ok: true });
  });

  it('does not retry a malformed job (permanent failure)', async () => {
    const job = await queue.add(PING_JOB, { bogus: true });
    await new Promise<void>((resolve) => worker.once('failed', () => resolve()));
    const state = await queue.getJob(job.id!);
    expect(await state?.getState()).toBe('failed');
    expect(state?.attemptsMade).toBe(1);
  });
});
