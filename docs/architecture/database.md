# Database

PostgreSQL via Prisma 7 (`packages/db/prisma/schema.prisma`), `pg` driver adapter, generated client in
`packages/db/src/generated` (gitignored; produced by `pnpm db:generate`, which never touches a database).

| Table           | Purpose                                                                     | Keys / indexes                           |
| --------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| `Guild`         | Guilds the bot is in. `leftAt` set on removal (purge job is a later phase). | PK `id` (snowflake, varchar(20))         |
| `GuildSettings` | Per-guild settings (`locale`). 1:1 with Guild.                              | PK `guildId`, FK cascade on guild delete |

| `Note` | User-owned (global per user). `title` <=100, `body` <=4000, `visibility`, generated `searchVector`. | PK `id` (UUIDv7 from Prisma); `(ownerUserId, updatedAt DESC, id DESC)` list/keyset; GIN `searchVector` |
| `NoteShare` | Explicit grants: `targetType` USER or GUILD, `targetId`, `permission` VIEW or EDIT. | PK `(noteId, targetType, targetId)`; `(targetType, targetId, noteId)` for "shared with me"; FK cascade on note |
| `Todo` | `scope` PERSONAL (owner) or GUILD (`guildId`). No FK to `Guild`: purge by `guildId` is explicit (Phase 3). | PK `id`; `(ownerUserId, status, id)`; `(guildId, status, id)` |

Each index maps to a query: owner list/keyset, shared-with-me, personal and guild to-do lists. Add an index only
with the query that needs it.

### Hand-written parts of the Notes/To-dos migration

Prisma cannot express these, so they live only in `migration.sql` (marked `HAND-EDITED` / `HAND-ADDED`):

- `Note.searchVector`: a stored generated column combining the title (weight A) and body (weight B) with the
  `simple` text-search configuration.
- CHECK constraints: note title not blank, note body <= 4000 chars; to-do scope/guildId consistency
  (a GUILD to-do must have a `guildId`, a PERSONAL one must not), title not blank, details <= 1000 chars.

**Known drift artifact:** `prisma migrate diff` against a migrated database proposes removing the default of the
generated `searchVector` column. It is noise from the generated column. Strip that statement from any
auto-generated migration; never apply it.

### Query patterns

- By-id lookups always include the scope (owner, or the viewer's user/guild) in the `WHERE`.
- List, search and autocomplete are single raw, parameterized statements returning `left(body, 80)` previews.
- Search is two selective branches (owner's notes, bounded by the per-user cap; notes shared with the viewer).
- Create-with-limit takes a transaction-scoped advisory lock per owner/guild; share-with-limit locks the note row,
  so caps are exact under concurrency.

## Migrations

- Committed under `packages/db/prisma/migrations`. The initial one was generated offline with
  `prisma migrate diff` and reviewed by hand.
- Apply explicitly: `pnpm db:migrate:deploy` (uses `DATABASE_URL`; check the target first).
- `build`, `start` and `test` never apply migrations. Do not use Prisma's schema-push or reset commands.
