import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';

export const SYSTEM_QUEUE = 'system';

/** Bounded retention + retry policy for every queue: no unbounded job history, no endless retries. */
export const defaultJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

export function createQueue(name: string, connection: ConnectionOptions): Queue {
  return new Queue(name, { connection, defaultJobOptions });
}
