import { createServer, type Server } from 'node:http';
import type { Logger } from '@nexus/shared';

export type Check = () => Promise<unknown>;

const DEFAULT_CHECK_TIMEOUT_MS = 2_000;

async function run(check: Check, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** GET /healthz -> 200 if every dependency answers, else 503. Reports names only, no internals. */
export function createHealthServer(
  checks: Record<string, Check>,
  log: Logger,
  timeoutMs = DEFAULT_CHECK_TIMEOUT_MS,
): Server {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/healthz') {
      res.writeHead(404).end();
      return;
    }
    const names = Object.keys(checks);
    void Promise.all(names.map((n) => run(checks[n] as Check, timeoutMs))).then((results) => {
      const body = Object.fromEntries(names.map((n, i) => [n, results[i] ? 'ok' : 'fail']));
      const healthy = results.every(Boolean);
      if (!healthy) log.warn(body, 'health check failing');
      res
        .writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' })
        .end(JSON.stringify(body));
    });
  });
}
