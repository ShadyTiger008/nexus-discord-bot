# Nexus

Modular, multi-server Discord bot (TypeScript, discord.js, PostgreSQL/Prisma, Redis/BullMQ).
Phase 0 (this repo state) is the foundation: monorepo, tenancy model, command framework,
worker skeleton, local infra, tests. No end-user features yet beyond `/ping` and `/settings`.

## Requirements

- Node.js >= 24 (see note in [docs/operations/deployment.md](docs/operations/deployment.md) about Node 26 LTS)
- pnpm 12 (`corepack enable pnpm`)
- Docker + Docker Compose (local Postgres and Redis)

## Setup

```bash
corepack enable pnpm
pnpm install
cp .env.example .env              # then edit: set POSTGRES_PASSWORD, DISCORD_TOKEN, DISCORD_CLIENT_ID
                                  # and use the same password inside DATABASE_URL / TEST_DATABASE_URL
docker compose up -d              # postgres on 127.0.0.1:5433, redis on 127.0.0.1:6379
pnpm db:migrate:deploy            # explicit; applies committed migrations to DATABASE_URL
pnpm deploy-commands              # explicit; registers slash commands with Discord
pnpm dev:bot                      # terminal 1
pnpm dev:worker                   # terminal 2
```

Postgres is published on host port **5433** (not 5432) so it cannot collide with a Postgres
already running on your machine. Always check which host/port `DATABASE_URL` points to before
running a migration.

## Scripts

| Command                  | What it does                                                                |
| ------------------------ | --------------------------------------------------------------------------- |
| `pnpm lint`              | ESLint (type-aware)                                                         |
| `pnpm typecheck`         | `prisma generate` (no DB) + `tsc --noEmit` over everything                  |
| `pnpm test`              | Unit tests (no network, no DB)                                              |
| `pnpm test:int`          | Integration tests, real Postgres/Redis, guarded (see docs/setup/testing.md) |
| `pnpm build`             | `prisma generate` + `tsc -b`. **Never touches a database.**                 |
| `pnpm ci`                | lint, typecheck, test, build, in that order                                 |
| `pnpm db:migrate:dev`    | Create/apply a dev migration (local DB only)                                |
| `pnpm db:migrate:deploy` | Apply committed migrations (explicit, reviewed)                             |
| `pnpm deploy-commands`   | Register slash commands (guild-only if `DISCORD_DEV_GUILD_ID` set)          |

## Docs

- [Architecture](docs/architecture/overview.md)
- [Environment variables](docs/setup/env.md)
- [Commands](docs/architecture/commands.md)
- [Database](docs/architecture/database.md)
- [Testing](docs/setup/testing.md)
- [Deployment](docs/operations/deployment.md)
- [Decisions (ADRs)](docs/decisions/)
- [Design docs](docs/design/)
