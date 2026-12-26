import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '@nexus/shared';
import { createHealthServer, type Check } from './health.js';

const log = createLogger({ level: 'silent', service: 't' });
let server: ReturnType<typeof createHealthServer> | undefined;

async function start(checks: Record<string, Check>, timeoutMs = 50) {
  server = createHealthServer(checks, log, timeoutMs);
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise((r) => server?.close(r));
  server = undefined;
});

describe('health server', () => {
  it('200 when all checks pass', async () => {
    const base = await start({
      db: () => Promise.resolve(1),
      redis: () => Promise.resolve('PONG'),
    });
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ db: 'ok', redis: 'ok' });
  });

  it('503 and no error details when a check rejects', async () => {
    const base = await start({
      db: () => Promise.reject(new Error('password authentication failed for user nexus')),
      redis: () => Promise.resolve(1),
    });
    const res = await fetch(`${base}/healthz`);
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ db: 'fail', redis: 'ok' });
    expect(text).not.toContain('password');
  });

  it('503 when a check hangs past the timeout', async () => {
    const base = await start({ redis: () => new Promise(() => undefined) });
    expect((await fetch(`${base}/healthz`)).status).toBe(503);
  });

  it('404 for other paths and methods', async () => {
    const base = await start({});
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/healthz`, { method: 'POST' })).status).toBe(404);
  });
});
