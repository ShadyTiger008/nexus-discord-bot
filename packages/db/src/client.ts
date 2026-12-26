import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type { PrismaClient };

// The driver default closes idle connections after 10s, so most commands would pay a fresh TLS
// connect (over a second to a remote database) inside Discord's 3s window.
const IDLE_TIMEOUT_MS = 10 * 60_000;

// A transaction may first have to open a connection, which to a distant database can exceed
// Prisma's 2s default wait.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Any non-local database must use TLS with a verified certificate; there is no opt-out. */
export function connectionOptions(databaseUrl: string, caCertPath?: string) {
  const url = new URL(databaseUrl);
  if (LOCAL_HOSTS.has(url.hostname)) return { connectionString: databaseUrl };
  // The driver lets URL parameters override `ssl`, so they could silently turn verification off.
  for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'sslaccept']) {
    url.searchParams.delete(key);
  }
  return {
    connectionString: url.toString(),
    ssl: {
      rejectUnauthorized: true,
      ...(caCertPath !== undefined && { ca: readFileSync(caCertPath, 'utf8') }),
    },
  };
}

export function createPrismaClient(databaseUrl: string, caCertPath?: string): PrismaClient {
  return new PrismaClient({
    transactionOptions: TRANSACTION_OPTIONS,
    adapter: new PrismaPg({
      ...connectionOptions(databaseUrl, caCertPath),
      idleTimeoutMillis: IDLE_TIMEOUT_MS,
      keepAlive: true,
    }),
  });
}
