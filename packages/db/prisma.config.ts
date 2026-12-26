import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env itself. Load the repo-root one if present (local dev only).
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// The migration engine has its own TLS parameters; without them it does not verify the server.
function migrationUrl(): string | undefined {
  const raw = process.env['DATABASE_URL'];
  if (!raw) return undefined;
  const url = new URL(raw);
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return raw;
  url.searchParams.set('sslmode', 'require');
  url.searchParams.set('sslaccept', 'strict');
  const ca = process.env['DATABASE_CA_CERT'];
  if (ca) url.searchParams.set('sslcert', ca);
  return url.toString();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Undefined is fine for `prisma generate`; migrate commands fail loudly without it.
  datasource: { url: migrationUrl() },
});
