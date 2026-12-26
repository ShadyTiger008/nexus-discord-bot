import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createPrismaClient } from '@nexus/db';
import { createLogger, loadEnv, workerEnvSchema } from '@nexus/shared';
import { createHealthServer } from './health.js';
import { createSystemProcessor } from './processors.js';
import { SYSTEM_QUEUE } from './queues.js';

const SHUTDOWN_TIMEOUT_MS = 30_000;

function main(): void {
  const env = loadEnv(workerEnvSchema, process.env);
  const log = createLogger({ level: env.LOG_LEVEL, service: 'worker' });

  const db = createPrismaClient(env.DATABASE_URL, env.DATABASE_CA_CERT);
  // BullMQ workers require maxRetriesPerRequest: null (blocking commands).
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  redis.on('error', (err) => log.error({ err }, 'redis error'));

  const worker = new Worker(SYSTEM_QUEUE, createSystemProcessor(log), {
    connection: redis,
    concurrency: env.WORKER_CONCURRENCY,
  });
  worker.on('failed', (job, err) =>
    log.warn({ err, jobId: job?.id, queue: SYSTEM_QUEUE }, 'job failed'),
  );
  worker.on('error', (err) => log.error({ err }, 'worker error'));

  const health = createHealthServer(
    { db: () => db.$queryRaw`SELECT 1`, redis: () => redis.ping() },
    log,
  );
  health.listen(env.HEALTH_PORT, () => log.info({ port: env.HEALTH_PORT }, 'worker ready'));

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      log.error('shutdown timed out, forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    try {
      health.close();
      await worker.close(); // waits for in-flight jobs; stalled ones are re-delivered later
      redis.disconnect();
      await db.$disconnect();
      log.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGINT', (s) => void shutdown(s));
  process.on('SIGTERM', (s) => void shutdown(s));
  process.on('unhandledRejection', (err) => {
    log.fatal({ err }, 'unhandled rejection');
    void shutdown('unhandledRejection');
  });
}

try {
  main();
} catch (err) {
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
