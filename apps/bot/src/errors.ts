import { randomUUID } from 'node:crypto';
import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import { AppError } from '@nexus/core';
import type { Logger } from '@nexus/shared';

const GENERIC = 'Something went wrong on our side.';

/**
 * Map any thrown value to a message that is safe to show a user. Unexpected errors are logged
 * with a short reference id (shown to the user) so support can find the log line.
 */
export function toUserMessage(err: unknown, log: Logger): string {
  if (err instanceof AppError) return err.userMessage;

  const ref = randomUUID().slice(0, 8);
  if (err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.MissingPermissions) {
    log.warn({ err, ref }, 'missing discord permissions');
    return `I am missing a permission needed for that. (ref ${ref})`;
  }
  log.error({ err, ref }, 'unhandled command error');
  return `${GENERIC} (ref ${ref})`;
}
