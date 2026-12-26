import { UnrecoverableError, type Job } from 'bullmq';
import { jobContextSchema } from '@nexus/core';
import type { Logger } from '@nexus/shared';

export const PING_JOB = 'ping';

/**
 * Processor for the `system` queue. Jobs may be delivered more than once, so handlers must be
 * idempotent. This one has no side effects. Tenant context is re-validated on every job.
 */
export function createSystemProcessor(log: Logger) {
  // eslint-disable-next-line @typescript-eslint/require-await -- real handlers will await; keep async so throws become rejections
  return async function processSystemJob(job: Job): Promise<{ ok: true }> {
    const ctx = jobContextSchema.safeParse(job.data);
    if (!ctx.success) {
      // Permanent failure: retrying cannot fix a malformed payload.
      throw new UnrecoverableError('invalid job context');
    }
    switch (job.name) {
      case PING_JOB:
        log.debug({ jobId: job.id, guildId: ctx.data.guildId }, 'ping job processed');
        return { ok: true };
      default:
        throw new UnrecoverableError(`unknown job name: ${job.name}`);
    }
  };
}
