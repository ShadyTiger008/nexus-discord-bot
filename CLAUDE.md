# Nexus: working agreement

Public multi-server Discord bot. Read README.md and docs/architecture/overview.md first.

## Layout and dependency direction

`apps/bot`, `apps/worker` -> `packages/db` -> `packages/core`; all may use `packages/shared`.
`packages/core` holds domain, services, ports, authz. It must not import discord.js, Prisma, or BullMQ.
`packages/db` implements core ports with Prisma. Apps are adapters plus a composition root.

## Hard rules

- Authorization lives in services (`requireGuild`, `requireManageGuild`, `requireOwner`), not in commands.
- The `Actor` is built from the Discord interaction payload only, never from command options.
- Every guild-owned table has `guildId` (indexed); every user-owned table has `userId`. Every repository
  method takes the scope explicitly and validates it (`scope()` in `guild-repository.ts`).
- Jobs carry `JobContext` (`userId`, `guildId`) and re-validate it. Jobs must be idempotent; permanent
  failures throw `UnrecoverableError`. Queues use bounded retention and bounded retries.
- Only the `Guilds` intent. A privileged intent needs a documented feature and an ADR.
- No `any`. No silent catches. No unbounded queries/maps/queues. No `sleep` as scheduling.
- Never run migrations implicitly. `build` and `start` must not touch the DB.
- Never run Prisma's reset or schema-push commands, or destructive SQL. Migrations are reviewed, then applied by the user.
- Integration tests are guarded (`testDatabaseUrl`, `testRedisUrl` in `@nexus/shared`). Do not bypass.
- Do not commit, push, or open PRs unless asked.

## Workflow

Each phase: inspect repo -> plan -> user approval -> implement approved scope only -> `pnpm ci` ->
completion report (files, deps, decisions, tests actually run, limitations, security, next, commands).

## Conventions

- ESM, `NodeNext`, relative imports end in `.js`. Tests are colocated `*.test.ts`; integration `*.int.test.ts`.
- `*.fake.ts` and `*.testkit.ts` are test-only helpers (excluded from builds). Service tests use the fakes;
  repository behaviour is proven in `*.int.test.ts`.
- Render user text with `safe()` (`apps/bot/src/ui.ts`); never put raw note/to-do text in markdown or embeds.
- Validating service methods that return promises must be `async` so bad input rejects instead of throwing synchronously.
- Workspace packages export `source` (TS) for dev/test/typecheck and `dist` for runtime builds.
- Prisma is pinned to 7.10.1 (`prisma`, `@prisma/client`, `@prisma/adapter-pg` move together). See ADR 0003.
- Docker: Docker Desktop context may be down; `DOCKER_CONTEXT=default` uses the system engine.
- Host Postgres already listens on 5432 on the dev machine; Nexus compose uses 5433.
