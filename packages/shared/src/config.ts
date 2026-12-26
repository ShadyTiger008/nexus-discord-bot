import { z } from 'zod';

const baseShape = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.string().url(),
  /** Absolute path to the database server's CA certificate (needed for Supabase). */
  DATABASE_CA_CERT: z.string().optional(),
  REDIS_URL: z.string().url(),
};

export const botEnvSchema = z.object({
  ...baseShape,
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().regex(/^\d{17,20}$/),
  LAVALINK_HOST: z.string().default('localhost'),
  LAVALINK_PORT: z.coerce.number().int().min(1).max(65535).default(2333),
  LAVALINK_PASSWORD: z.string().default('youshallnotpass'),
  /** If set, `deploy-commands` registers to this guild only (instant, for development). */
  DISCORD_DEV_GUILD_ID: z
    .string()
    .regex(/^\d{17,20}$/)
    .optional(),
  /** Per-user allowance for autocomplete, buttons and selects (cheap interactions). */
  LIGHT_RATE_LIMIT: z.coerce.number().int().min(1).max(500).default(30),
  /** Per-user command rate limit. */
  COMMAND_RATE_LIMIT: z.coerce.number().int().min(1).max(100).default(5),
  COMMAND_RATE_WINDOW_MS: z.coerce.number().int().min(1000).max(600_000).default(10_000),
});
export type BotEnv = z.infer<typeof botEnvSchema>;

export const workerEnvSchema = z.object({
  ...baseShape,
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
});
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/**
 * Parse and validate env. On failure throws an Error that names the offending variables
 * and reasons but NEVER their values (they may be secrets).
 */
export function loadEnv<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.infer<T> {
  // `FOO=` in a .env file means "unset", not "empty string".
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(present);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}
