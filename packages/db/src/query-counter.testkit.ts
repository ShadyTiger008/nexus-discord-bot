import { PrismaPg } from '@prisma/adapter-pg';
import { testDatabaseUrl } from '@nexus/shared';
import { PrismaClient } from './generated/client.js';

/** Test-only: guarded client (localhost + *_test) that counts every SQL statement it sends. */
export function createCountingTestDb() {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testDatabaseUrl() }),
    log: [{ emit: 'event', level: 'query' }],
  });
  let statements = 0;
  db.$on('query', () => {
    statements += 1;
  });
  /** Runs `fn` and reports how many statements (including BEGIN/COMMIT) it issued. */
  const measure = async <T>(fn: () => Promise<T>): Promise<{ result: T; statements: number }> => {
    statements = 0;
    const result = await fn();
    return { result, statements };
  };
  return { db, measure };
}
