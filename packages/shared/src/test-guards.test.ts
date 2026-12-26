import { describe, expect, it } from 'vitest';
import { testDatabaseUrl, testRedisUrl } from './test-guards.js';

describe('testDatabaseUrl', () => {
  const ok = 'postgresql://u:p@localhost:5432/nexus_test';
  it('accepts a localhost *_test database', () =>
    expect(testDatabaseUrl({ TEST_DATABASE_URL: ok })).toBe(ok));
  it('refuses a non-test database name', () =>
    expect(() =>
      testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/nexus' }),
    ).toThrow(/_test/));
  it('refuses a remote host even with a _test name', () =>
    expect(() =>
      testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://u:p@db.example.com:5432/x_test' }),
    ).toThrow(/localhost/));
  it('refuses when unset', () => expect(() => testDatabaseUrl({})).toThrow(/not set/));
});

describe('testRedisUrl', () => {
  it('accepts localhost db 15', () =>
    expect(testRedisUrl({ TEST_REDIS_URL: 'redis://localhost:6379/15' })).toContain('/15'));
  it('refuses other db indexes', () =>
    expect(() => testRedisUrl({ TEST_REDIS_URL: 'redis://localhost:6379/0' })).toThrow(/15/));
  it('refuses remote hosts', () =>
    expect(() => testRedisUrl({ TEST_REDIS_URL: 'redis://cache.example.com:6379/15' })).toThrow(
      /localhost/,
    ));
});
