import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

/** Keys that must never reach a log sink, at any depth up to two levels. */
const REDACT_KEYS = ['token', 'password', 'authorization', 'databaseUrl', 'redisUrl', 'secret'];
const redact = REDACT_KEYS.flatMap((k) => [k, `*.${k}`, `*.*.${k}`]);

// Interaction and webhook URLs end in a usable token.
const URL_TOKEN = /\/(interactions|webhooks)\/(\d+)\/[^/\s?]+/g;
const scrub = (s: string): string => s.replace(URL_TOKEN, '/$1/$2/[redacted]');

/**
 * Allowlist, not denylist: library errors carry user content and tokens in extra fields
 * (discord.js `requestBody`/`url`, pg `detail`, Prisma `meta`).
 */
export function serializeError(err: unknown): unknown {
  if (!(err instanceof Error)) return { type: typeof err };
  const { code, status, method } = err as Error & Record<string, unknown>;
  const frames = (err.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l));
  // Prisma validation errors quote the whole query, values included, in their message.
  const message =
    err.name === 'PrismaClientValidationError' ? 'invalid database query' : scrub(err.message);
  return {
    type: err.name,
    message,
    stack: scrub(frames.join('\n')),
    code,
    status,
    method,
  };
}

export function createLogger(
  opts: { level: string; service: string },
  destination?: DestinationStream,
): Logger {
  return pino(
    {
      level: opts.level,
      base: { service: opts.service },
      redact: { paths: redact, censor: '[redacted]' },
      serializers: { err: serializeError },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}
