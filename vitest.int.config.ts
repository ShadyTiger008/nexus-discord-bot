import { defineConfig } from 'vitest/config';

// Integration tests hit real Postgres/Redis. See docs/testing.md for the safety guards.
export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['apps/*/src/**/*.int.test.ts', 'packages/*/src/**/*.int.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
