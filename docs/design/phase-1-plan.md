# Phase 1 plan: Notes and to-dos

Status: **proposed, awaiting approval**. No Phase 1 code exists yet.
Parent design: [initial-design.md](initial-design.md) (approved). This plan implements sections 7, 8 and the
Phase 1 acceptance criteria.

## 0. Inspection findings (repo today)

- Phase 0 only: `Guild`, `GuildSettings`; commands `/ping`, `/settings`; no commits yet (20 untracked paths).
- Interaction router handles chat-input commands only. Phase 1 needs **autocomplete, buttons, select menus
  and modal submits**, so the router grows.
- `Actor` has `userId`, `guildId`, `canManageGuild`. Sufficient for Phase 1 (see 2, no role-based rule).
- Verified in this repo: discord.js 14.29 exposes `ModalBuilder`, `TextInputBuilder`, `LabelBuilder` and the
  component interaction guards; Prisma 7.10.1 validates `@default(uuid(7))` and `Unsupported("tsvector")`.
- Prisma cannot model generated columns or GIN indexes natively, so those pieces are hand-written in the
  migration SQL and searched with parameterized raw queries.

## 1. Defaults assumed from "approve"

You approved the design without answering the seven questions. I am proceeding with my stated
recommendations; tell me if any is wrong, since several are expensive to reverse.

| #    | Question                            | Assumed answer                        | Affects                        |
| ---- | ----------------------------------- | ------------------------------------- | ------------------------------ |
| 1    | Notes global per user vs per server | **global per user**                   | schema (no `guildId` on notes) |
| 3    | Lavalink client                     | lavalink-client + spike               | Phase 4 only                   |
| 4    | Folder moves                        | adopt, **lazily** (see 5)             | repo layout                    |
| 5    | App-level note encryption           | **defer**                             | Phase 1 stores plaintext       |
| 6    | Recurring reminders                 | later                                 | Phase 2                        |
| 2, 7 | Public vs self-host; Node 26        | **undecided, not needed for Phase 1** | Phase 4 / baseline             |

## 2. Scope

**In**: notes (CRUD, search, share/unshare to user or server), to-dos (personal + server list), the new
interaction kinds, limits, authorization, tests, docs.

**Out**: reminder links on to-dos, tags, note history, attachments, configurable to-do manager role
(needs `member.roles` on the `Actor`; deferred until someone needs it), audit log (Phase 3), purge jobs (Phase 3),
export.

**Deviations from the approved design (for your approval)**

1. **Hard delete, not soft delete, for notes.** Removes `deletedAt`, a purge job and a partial index; it is also
   the more privacy-friendly behaviour. Cost: no undo. Share rows cascade.
2. **Guild to-do rule simplified**: any member may create/complete; delete by creator or Manage Server.
   The configurable role waits for a real need.
3. **Feature code in `core/src/notes` and `core/src/todos`** (folders), as agreed. Existing Phase 0 files stay
   put; only docs are reorganized now (section 5).

## 3. Data model

Migration `..._notes_todos` (generated offline with `prisma migrate diff`, then hand-edited for FTS and CHECKs,
reviewed by you before anything applies it).

### `Note`

| Column                   | Type                                                                          | Notes                                                                             |
| ------------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `id`                     | uuid, `default uuid(7)`                                                       | time-ordered, non-guessable                                                       |
| `ownerUserId`            | varchar(20)                                                                   | scope key                                                                         |
| `title`                  | varchar(100)                                                                  |                                                                                   |
| `body`                   | text                                                                          | CHECK `char_length(body) <= 4000`                                                 |
| `visibility`             | enum `PRIVATE`/`SHARED`                                                       | `SHARED` iff at least one share row (maintained in the share service transaction) |
| `createdAt`, `updatedAt` | timestamptz                                                                   |                                                                                   |
| `searchVector`           | `tsvector` generated from title (weight A) + body (weight B), `simple` config | hand-written in SQL                                                               |

Indexes (each tied to a query):

- `(ownerUserId, updatedAt DESC, id DESC)`: owner's list, keyset pagination.
- GIN `(searchVector)`: `/note search` (always combined with the owner/share filter).

### `NoteShare`

| Column                   | Type                       | Notes                   |
| ------------------------ | -------------------------- | ----------------------- |
| `noteId`                 | uuid FK, ON DELETE CASCADE |                         |
| `targetType`             | enum `USER`/`GUILD`        |                         |
| `targetId`               | varchar(20)                | user or guild snowflake |
| `permission`             | enum `VIEW`/`EDIT`         |                         |
| `grantedBy`, `createdAt` |                            |                         |

- UNIQUE `(noteId, targetType, targetId)`; index `(targetType, targetId, noteId)`: "shared with me".
- CHECK: a `USER` share target cannot equal the note owner (enforced in service; DB cannot see the owner).

### `Todo`

| Column        | Type                    | Notes                                             |
| ------------- | ----------------------- | ------------------------------------------------- |
| `id`          | uuid v7                 |                                                   |
| `scope`       | enum `PERSONAL`/`GUILD` |                                                   |
| `ownerUserId` | varchar(20)             | creator; owner for PERSONAL                       |
| `guildId`     | varchar(20) null        | CHECK `(scope = 'GUILD') = (guildId IS NOT NULL)` |
| `title`       | varchar(200)            |                                                   |
| `details`     | text null               | CHECK length <= 1000                              |
| `status`      | enum `OPEN`/`DONE`      |                                                   |
| `dueAt`       | timestamptz null        | stored, shown; no reminders in Phase 1            |
| `completedAt` | timestamptz null        |                                                   |

Indexes: `(ownerUserId, status, id) WHERE scope='PERSONAL'` (partial), `(guildId, status, id) WHERE scope='GUILD'`.
`guildId` has **no FK** to `Guild`: a todo row must never be orphan-blocked, and Phase 3's guild purge deletes
by `guildId` explicitly. (A FK with cascade is the alternative; I prefer explicit purge to keep deletes auditable.)

### Limits (enforced in services, constants in `core`)

2,000 notes/user; 50 shares/note; 500 open personal to-dos; 200 open guild to-dos per server; page size 10;
autocomplete 25. Count checks run inside the create transaction.

## 4. Core services (no Discord, no Prisma)

**NoteService** (`core/src/notes`)
`create`, `get`, `update`, `delete`, `list` (owned, keyset), `listSharedWithMe`, `search`, `share`, `unshare`.

Authorization (all derived from `Actor`; any miss -> `NOT_FOUND`):

- read: owner, or a share with `USER = actor.userId`, or a share with `GUILD = actor.guildId` (only when the
  actor is acting inside that guild);
- update: owner or an `EDIT` share (same matching); delete/share/unshare/visibility: owner only;
- share target validation: snowflake, not self, not the bot's own id; `GUILD` share only to the guild the
  actor is currently in (prevents sharing into servers the owner is not acting in).

**TodoService** (`core/src/todos`): `create`, `list`, `complete`, `reopen`, `edit`, `delete`.

- `PERSONAL`: owner only. `GUILD`: requires `actor.guildId`; read/create/complete by any member acting in that
  guild; delete by creator or `canManageGuild`. A guild to-do id from another guild is `NOT_FOUND`.

Ports: `NoteRepository`, `TodoRepository`. Every method takes the scope explicitly; lookups by id include the
scope in the `WHERE`.

## 5. Persistence (`packages/db`)

- `PrismaNoteRepository`, `PrismaTodoRepository` using the same `scope()` validation as the guild repository.
- **Raw SQL only for**: FTS search (`websearch_to_tsquery('simple', $1)`, tagged template -> parameterized) and
  keyset pages that need a tuple comparison `(updatedAt, id) < ($c1, $c2)`. Everything else is typed Prisma.
- "Shared with me" is one query (join through `NoteShare` on the two target kinds), never one per note.
- Select only the needed columns; list views do not load `body` (they show title + first 80 chars computed in
  SQL with `left(body, 80)`).
- Share + visibility update, and create-with-limit-check, run in transactions. The per-user count limit uses a
  `SELECT count(*)` inside the transaction; a race can overshoot by at most the concurrency of one user's
  requests, which the per-user rate limit bounds (accepted, documented; a strict cap would need an advisory lock).

Docs reorganization (the only "folder move" in this phase): `docs/architecture.md` -> `docs/architecture/overview.md`,
`docs/adr/` -> `docs/decisions/`, env/commands/database/testing/deployment moved under `docs/setup` or
`docs/operations`, with links fixed. `infrastructure/`, `packages/integrations`, `tests/integration` are created
in the phase that first needs them.

## 6. Discord layer (`apps/bot`)

New: `interactions/` router replacing the single handler: `command`, `autocomplete`, `button`, `select`, `modal`,
each running through the same rate limit + `Actor` construction + error mapping.

Commands (guild-only, ephemeral):

| Command                                          | Behaviour                                                                                                                                                               |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/note add`                                      | opens modal (title, body)                                                                                                                                               |
| `/note list [page]`                              | 10/page, select menu to open one, prev/next buttons                                                                                                                     |
| `/note view <note>`                              | `note` autocomplete: owned + shared titles (<=25, scoped query); buttons Edit / Share / Delete (owner-only buttons shown only when allowed; **re-authorized on click**) |
| `/note edit <note>`                              | modal prefilled                                                                                                                                                         |
| `/note delete <note>`                            | confirm button                                                                                                                                                          |
| `/note share <note> <user\|server> [permission]` | user option or `server: true`                                                                                                                                           |
| `/note unshare <note> <user\|server>`            |                                                                                                                                                                         |
| `/note search <query>`                           | FTS over owned + shared-with-me, 10 results                                                                                                                             |
| `/todo add [scope] <title> [due]`                | `scope`: personal (default) or server                                                                                                                                   |
| `/todo list [scope] [status] [page]`             | buttons to complete/delete                                                                                                                                              |
| `/todo done                                      | reopen                                                                                                                                                                  | edit | delete <todo>` | autocomplete scoped by `scope` |

Rules: `customId = <feature>:<action>:<id>[:<page>]` (<=100 chars, ids only). Modal values re-validated by Zod.
Replies use `allowedMentions: none` (set once on the client). Note bodies are escaped before embedding in
markdown/embeds so a note cannot inject mentions or masked links that look official. Autocomplete handler has a
cheaper rate-limit bucket and never returns another user's titles.

Due date input: ISO date (`2026-12-31`) only in Phase 1. Natural-language and time zones arrive with reminders
(Phase 2, `/timezone`).

## 7. Tests

| Layer                                 | Cases                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit, core services (fake repos)      | every method x actor type (owner, EDIT grantee, VIEW grantee, guild-share viewer in/out of that guild, stranger, DM actor); limits; validation failures; share to self / bot / foreign guild rejected                                                                                  |
| Authorization table                   | one table-driven test generated from the matrix in the design (section C) so a new method without a row fails                                                                                                                                                                          |
| Repository integration (`nexus_test`) | scope isolation with two users and two guilds; unique/CHECK constraints; keyset pagination stability when rows are inserted mid-paging; FTS ranking and scoping; cascade on note delete; **query-count assertion** (<= 2 queries per list page, <= 2 per search, 1 for shared-with-me) |
| Bot unit                              | modal/button/autocomplete routing; forged `customId` for another user's note -> `NOT_FOUND` reply; markdown/mention escaping; every reply ephemeral                                                                                                                                    |
| Regression                            | cross-tenant read of a guild to-do from another guild; share row revoked access immediately; note delete removes shares                                                                                                                                                                |

Count check for the query-count tests: a Prisma `$on('query')` counter wrapper in the test helper, no new
dependency.

## 8. Dependencies

**None added.** (`zod`, `discord.js`, Prisma already present.)

## 9. Risks and mitigations

| Risk                                                     | Mitigation                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hand-edited migration drifts from `schema.prisma`        | after editing, run `prisma migrate diff` from migrations to schema and require it to report only the known unsupported items; document them in `docs/architecture/database.md` |
| Raw SQL injection                                        | tagged-template parameters only; test with injection strings in search                                                                                                         |
| Forged component ids (IDOR)                              | scope in every `WHERE`; test above                                                                                                                                             |
| Count-limit race overshoot                               | bounded by rate limit; documented                                                                                                                                              |
| Note text rendered as markdown abuses                    | escape + `allowedMentions: none`                                                                                                                                               |
| Large modal bodies (4,000) in embeds exceed 4,096 limits | view truncates at 3,800 with "..." and a note                                                                                                                                  |

## 10. Acceptance criteria

1. `pnpm ci` and `pnpm test:int` pass, with the output reported.
2. Every item in section 7 exists and passes; two-tenant tests cover every service method.
3. Private note is unreadable by any other user by any path: command, autocomplete, button, forged id.
4. Share to user and to server works; unshare or leaving the server context revokes access immediately.
5. FTS search returns only owned + shared-with-me notes.
6. All limits enforced; list/search query counts within the stated bounds.
7. All replies ephemeral; no mention pings possible from stored text.
8. Migration reviewed by you before it is applied; applied by me only to `nexus_test` on your explicit go-ahead,
   to the dev database only when you ask.
9. Docs updated (database, commands, architecture, testing); completion report delivered.

## 11. Order of work (after approval)

1. Docs reorganization. 2. Schema + migration SQL (stop: you review). 3. Core types, ports, services + unit
   tests. 4. Repositories + integration tests (after you approve applying to `nexus_test`). 5. Router refactor +
   tests. 6. Note commands/components. 7. To-do commands/components. 8. Docs, `pnpm ci`, report.

Estimate of effort and runtime resource use: no new services; memory impact is negligible (stateless handlers).

## 12. As built: differences from this plan

- To-do caps count all stored rows (1,000 personal, 500 per server), not open rows: bounded storage, no reopen race.
- No partial indexes (Prisma cannot express them; they would be reported as drift): plain composite indexes.
- Pagination is forward-only (Next / First page).
- Sharing is by `/note share` and `/note unshare` only; the note view has Edit and Delete buttons, no Share button.
- Note create/share and to-do create caps are exact under concurrency (advisory lock / row lock), not best-effort.
- Added `LIGHT_RATE_LIMIT` for autocomplete, buttons and selects.
- Found and fixed during implementation: `escapeMarkdown` leaves masked links intact (phishing via shared notes);
  Prisma `startsWith` does not escape `%`/`_` (wildcard autocomplete); promise-returning validators that threw
  synchronously.
