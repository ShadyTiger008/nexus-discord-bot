/**
 * Integration tests must never touch a real database. These guards run before any connection
 * is opened and throw if the target does not look like a dedicated test resource.
 */
export function testDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run: test database name "${dbName}" must end with "_test"`);
  }
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Refusing to run: test database must be on localhost');
  }
  return url;
}

export function testRedisUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env['TEST_REDIS_URL'];
  if (!url) throw new Error('TEST_REDIS_URL is not set (see .env.example)');
  const u = new URL(url);
  if (u.pathname !== '/15') throw new Error('Refusing to run: test Redis must use db index 15');
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname)) {
    throw new Error('Refusing to run: test Redis must be on localhost');
  }
  return url;
}
