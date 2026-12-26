# Testing

- `pnpm test`: unit tests, no network/DB. Colocated `*.test.ts`.
- `pnpm test:int`: `*.int.test.ts` against real Postgres and Redis from `docker compose`.

## Conventions

- `*.test.ts` unit, `*.int.test.ts` integration. Both are excluded from `dist` builds.
- `*.fake.ts` (in-memory repositories in `core`) and `*.testkit.ts` (helpers) are test-only and excluded from builds.
- Service tests use the fakes, which mirror the real visibility rules. Repository integration tests run the real
  rules against Postgres, so a fake that drifts from the SQL is caught there.
- The note authorization matrix (`core/src/notes/authz-matrix.test.ts`) is table-driven from the permissions matrix
  in `docs/design/initial-design.md` section C.
- Bot tests use service stubs and structural fake interactions: they verify wiring, ephemerality, escaping and
  forged-customId handling, not authorization (that is core's job).
- Query-count assertions use `createCountingTestDb()` (`packages/db/src/query-counter.testkit.ts`).

## Integration test safety

Guards run before any connection (`packages/shared/src/test-guards.ts`):

- `TEST_DATABASE_URL`: host must be localhost and the DB name must end in `_test`.
- `TEST_REDIS_URL`: host must be localhost and db index must be `/15`.
- BullMQ tests use a unique queue name and delete only that queue. DB tests delete only their own fixture ids.

## Running integration tests

```bash
docker compose up -d
# one-time: apply migrations to the TEST database (explicit)
set -a; . ./.env; set +a
DATABASE_URL="$TEST_DATABASE_URL" pnpm db:migrate:deploy
pnpm test:int
```

The `nexus_test` database is created by `docker/postgres/init-test-db.sql` when the Postgres volume is first
created. If the volume already existed: `docker compose exec postgres createdb -U nexus nexus_test`.
