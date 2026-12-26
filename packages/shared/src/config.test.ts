import { describe, expect, it } from 'vitest';
import { botEnvSchema, loadEnv, workerEnvSchema } from './config.js';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379/0',
  DISCORD_TOKEN: 'tok',
  DISCORD_CLIENT_ID: '123456789012345678',
};

describe('loadEnv', () => {
  it('applies defaults and coerces numbers', () => {
    const env = loadEnv(botEnvSchema, { ...valid, COMMAND_RATE_LIMIT: '7' });
    expect(env.COMMAND_RATE_LIMIT).toBe(7);
    expect(env.COMMAND_RATE_WINDOW_MS).toBe(10_000);
    expect(env.NODE_ENV).toBe('development');
  });

  it('treats empty strings as unset (FOO= in .env)', () => {
    const env = loadEnv(botEnvSchema, { ...valid, DISCORD_DEV_GUILD_ID: '' });
    expect(env.DISCORD_DEV_GUILD_ID).toBeUndefined();
  });

  it('names the bad variable but never echoes its value', () => {
    const secret = 'super-secret-not-a-url';
    let message = '';
    try {
      loadEnv(botEnvSchema, { ...valid, DATABASE_URL: secret, DISCORD_TOKEN: '' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('DISCORD_TOKEN');
    expect(message).not.toContain(secret);
  });

  it('rejects out-of-range values', () => {
    expect(() => loadEnv(workerEnvSchema, { ...valid, WORKER_CONCURRENCY: '0' })).toThrow(
      /WORKER_CONCURRENCY/,
    );
    expect(() => loadEnv(workerEnvSchema, { ...valid, HEALTH_PORT: '70000' })).toThrow(
      /HEALTH_PORT/,
    );
  });
});
