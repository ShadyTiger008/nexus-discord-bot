# Phase 2 plan: Reminders

Status: **approved** (all section 12 defaults accepted, including the two worker dependencies in section 8).

## 0. Inspection findings (repo today)

- `apps/worker` runs one BullMQ `system` queue (ping job only), a health server, and graceful shutdown. It has no
  Discord client or token: `workerEnvSchema` is `baseShape + WORKER_CONCURRENCY + HEALTH_PORT`.
- `packages/core` has the Actor, `JobContext`, service/port/fake pattern, keyset `Page`, snowflake/UUID validation
  and exact per-owner caps via advisory locks (Phase 1). Reminders reuse all of it.
- `packages/db` already has the guarded raw-SQL pattern (`scope()`, `isUuid()`) and the statement-count test kit.
- Redis runs with `noeviction` and AOF, but it is still a separate failure domain from Postgres.
- Verified on this machine (Node 24.19):
  - `Temporal` is **not** available, so time-zone math must use `Intl`.
  - `Intl.supportedValuesOf('timeZone')` returns 418 canonical names and omits `UTC` and aliases such as
    `Asia/Kolkata` (it lists `Asia/Calcutta`). A zone must therefore be validated by constructing an
    `Intl.DateTimeFormat`, not by checking list membership.
  - Offsets from `Intl` are correct for the cases that matter: New York 2027-03-14 jumps from -05:00 to -04:00 at
    07:00Z and falls back on 2027-11-07 at 06:00Z; Kolkata is +05:30; Chatham is +13:45 in January; Lord Howe is
    +11:00 in January.
  - `discord-api-types` exposes `nonce` and `enforce_nonce` on message creation, and the error codes
    `CannotSendMessagesToThisUser` (50007), `UnknownChannel` (10003), `MissingAccess` (50001) and
    `MissingPermissions` (50013). `@discordjs/rest` 2.6.3 and `discord-api-types` 0.38.65 are already in the lockfile
    through `discord.js`.

## 1. Scope

In:

- `/remind add <when> <message> [where]`, `/remind list`, `/remind cancel <reminder>`, `/remind timezone [zone]`.
- One-shot reminders, delivered by DM (default) or into the channel where the reminder was created.
- Durable delivery that survives worker restarts, Redis loss and multiple worker replicas.
- Per-user time zone (a new `UserSettings` table).

Out (deliberately; each is a later, separate decision):

- Recurring reminders (adds DST-correct recurrence rules and missed-run policy).
- Natural-language dates ("next friday"). Would need a parsing dependency; the explicit grammar in section 4 covers the
  common cases.
- Snooze buttons on the delivered message, reminders for other users, per-server enable/disable switch.

## 2. Key decisions (recommendation first)

### D1. How reminders fire

| Option                                 | How                                                                                                                                           | Verdict                                                                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Postgres poller (recommended)**   | Postgres is the only source of truth. The worker polls every 15 s, claims due rows with `FOR UPDATE SKIP LOCKED`, sends, records the outcome. | Simplest correct design. No Redis dependency for firing. Safe with N workers. Delivery lag is at most one poll interval (15 s).                                                     |
| B. One delayed BullMQ job per reminder | DB row plus a delayed job at `fireAt`.                                                                                                        | Two stores that can disagree. Cancel and edit must find the job. Redis loss (or a flush) silently drops every pending reminder unless a reconciler exists, which is option A again. |
| C. BullMQ repeatable sweeper           | A job scheduler enqueues a tick that does what A does.                                                                                        | Same behaviour as A, plus a Redis dependency on the critical path and more moving parts.                                                                                            |

Recommendation: **A**. This departs from "use BullMQ for jobs" in the brief on purpose. BullMQ earns its place for
work that needs fan-out, per-job retries or rate shaping. Reminder state already lives in Postgres, so row state
(`PENDING`, `SENDING`, retry time, attempts) is the queue, and it is transactional with creation and cancellation.
BullMQ stays for the `system` queue and for Phase 3 (guild data purge).

### D2. Delivery guarantee

**At-least-once.** A crash after Discord accepted the message but before the row is marked `SENT` re-delivers after the
lock expires. Mitigation: send with `nonce` and `enforce_nonce: true`, which makes Discord drop an identical send
inside its short dedupe window. This narrows the duplicate window; it does not make delivery exactly-once, and the
docs will say so. A duplicate reminder is acceptable; a lost one is not.

### D3. Time zones

- `UserSettings.timezone` per user. Relative times (`10m`, `2h30m`) need no zone. Absolute times require one, and the
  bot tells the user to run `/remind timezone` when it is missing.
- Stored as typed after validation (constructing an `Intl.DateTimeFormat`, charset `[A-Za-z0-9_+/-]`, at most 64
  characters). Autocomplete suggests from the canonical list; aliases such as `Asia/Kolkata` are accepted when typed
  but not suggested.
- Local wall time to UTC is computed by a small pure function using `Intl` offsets and a round-trip check:
  - A time that **does not exist** (spring-forward gap) is rejected with a clear message.
  - A time that occurs **twice** (fall-back overlap) resolves to the first occurrence.
  - This behaviour is deterministic and covered by fixed-date tests (section 7).

### D4. Delivery target

- Default `dm`. If the user has DMs closed, delivery fails permanently (error 50007) and the reminder shows `FAILED`
  in `/remind list` for 30 days.
- `here` posts in the creating channel with `allowed_mentions: { parse: [], users: [creator] }`, so the reminder text
  can never ping `@everyone`, roles or other users.
- **Abuse control:** creating a `here` reminder requires that the creating member has **Send Messages in that
  channel** (`interaction.memberPermissions` is already channel-resolved) and that the bot has it too
  (`interaction.appPermissions`). Without the first check, a user could make the bot post in a channel they cannot
  write to (for example a read-only announcements channel).
- If a channel send fails permanently (10003, 50001, 50013) the worker falls back to a DM once, with a note that the
  channel was unavailable. If that fails too, the reminder is `FAILED`.

## 3. Data model (`packages/db`, one new migration; not applied until you approve)

### `Reminder`

| Column                             | Type                                                             | Notes                                                                   |
| ---------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `id`                               | `String @id @default(uuid(7))`                                   |                                                                         |
| `userId`                           | `String`                                                         | snowflake, owner                                                        |
| `target`                           | enum `DM` \| `CHANNEL`                                           |                                                                         |
| `guildId`, `channelId`             | `String?`                                                        | set only when `target = CHANNEL` (CHECK)                                |
| `message`                          | `String`                                                         | 1 to 500 characters (CHECK)                                             |
| `fireAt`                           | `DateTime` (timestamptz)                                         | original due time, shown to the user                                    |
| `nextAttemptAt`                    | `DateTime`                                                       | claim key; starts equal to `fireAt`, moved forward on transient failure |
| `status`                           | enum `PENDING` \| `SENDING` \| `SENT` \| `FAILED` \| `CANCELLED` |                                                                         |
| `attempts`                         | `Int @default(0)`                                                | incremented on claim                                                    |
| `lockedUntil`                      | `DateTime?`                                                      | set while `SENDING`; crash recovery                                     |
| `failureCode`                      | `String?`                                                        | for example `DISCORD_50007`, `EXPIRED`; never message content           |
| `createdAt`, `updatedAt`, `sentAt` | `DateTime`                                                       |                                                                         |

Indexes (each maps to a query):

- `(status, nextAttemptAt)`: the claim query, run every 15 s.
- `(userId, status, fireAt)`: `/remind list` (keyset) and the per-user pending count.

No partial indexes: Prisma cannot express them and they would show up as permanent drift (see ADR 0004 and
`docs/architecture/database.md`). The `(status, ...)` prefix keeps the claim query on the small live set; finished
rows are removed by the retention job (section 5).

CHECK constraints (hand-written in the migration, marked `HAND-ADDED`): message length, and
`(target = 'CHANNEL') = (guildId IS NOT NULL AND channelId IS NOT NULL)`.

All time columns in `Reminder` are `timestamptz(3)`, unlike the older tables (`timestamp(3)`, UTC by convention). The
claim query compares them with the database `now()`. Comparing a zone-less timestamp with `now()` depends on the
session time zone and would fire reminders hours early or late on a database not set to UTC.

### `UserSettings`

`userId` (PK, snowflake), `timezone String?`, `createdAt`, `updatedAt`. Upserted by `/remind timezone`.

### Limits (constants in `core`)

25 pending reminders per user (exact, advisory lock, same pattern as notes and to-dos); message at most 500
characters; minimum lead time 1 minute; maximum horizon 365 days; claim batch 50; at most 5 delivery attempts.

## 4. Core (`packages/core/src/reminders`, no Discord, no Prisma)

- `time.ts` (pure): `parseWhen(input, { now, timezone })` returns `{ fireAt }` or throws `AppError('VALIDATION')`.
  Grammar, kept explicit:
  - relative: `10m`, `2h`, `1d`, `1w`, combinations (`1d12h`, `2h30m`), optional leading `in `;
  - `HH:mm` (next occurrence in the user's zone), `tomorrow HH:mm`, `YYYY-MM-DD HH:mm`.
  - Rejects past times, less than 1 minute ahead, more than 365 days ahead, unknown tokens, nonexistent local times.
  - `isValidTimeZone(name)`.
- `ReminderRepository` port: `createWithinLimit`, `listPending` (keyset), `findOwned`, `cancel` (owner and
  `PENDING` only, returns whether a row changed), `autocomplete`, plus the delivery side: `claimDue(limit)`,
  `markSent(id)`, `scheduleRetry(id, at, code)`, `markFailed(id, code)`, `purgeFinished(olderThan, limit)`.
- `UserSettingsRepository` port: `getTimezone`, `setTimezone`.
- `ReminderService`: `create`, `list`, `cancel`, `autocomplete`, `getTimezone`, `setTimezone`. Same rules as Phase 1:
  validating methods are `async`, malformed ids are `NOT_FOUND`, foreign rows are `NOT_FOUND`, all by-id queries are
  scoped to the owner.
- Delivery policy lives in core as pure functions so it is unit-testable without Discord:
  `nextBackoff(attempts)` (30 s, 2 min, 10 min, 30 min, 2 h) and `isExpired(fireAt, now)` (overdue by more than 7
  days becomes `FAILED/EXPIRED`; anything less is delivered late with a "(late)" note).

## 5. Persistence (`packages/db`) and the worker

### Claim (the correctness-critical query)

One parameterized statement: update up to N rows to `SENDING` (increment `attempts`, set `lockedUntil = now() + 2
minutes`) where the id is in a sub-select of rows that are either `PENDING` with `nextAttemptAt <= now()`, or
`SENDING` with an expired `lockedUntil` (crashed worker), ordered by `nextAttemptAt`, `LIMIT N`, `FOR UPDATE SKIP
LOCKED`, returning the claimed rows. All time comparisons use the database clock, so worker clock skew cannot fire
reminders early or late. Two replicas can never claim the same row. I will run `EXPLAIN` on the test database with
seeded rows and record the plan in `docs/architecture/database.md`.

Outcome writes are guarded: `markSent`, `scheduleRetry` and `markFailed` only apply to a row that is still `SENDING`,
so a slow worker that lost its lock cannot overwrite a newer outcome.

### Poller (`apps/worker/src/reminders`)

- A `setTimeout` loop, not `setInterval`, so ticks never overlap. If a tick claimed a full batch it ticks again
  immediately, so a 9:00 pile-up drains at Discord's rate instead of 50 rows per 15 s.
- Per tick: claim, then deliver with a concurrency of 5 using a plain loop (no new dependency), then record each
  outcome. `@discordjs/rest` queues and honours Discord's rate limits (including `Retry-After`), with a 15 s request
  timeout.
- Outcome classification is a pure function over the Discord error:
  - success, mark `SENT`;
  - permanent (50007, 10003, 50001, 50013, 10013): channel target falls back to DM once, otherwise `FAILED`;
  - transient (HTTP 429 after the client's own retries, 5xx, network, timeout): `scheduleRetry(nextBackoff)`;
    after 5 attempts, `FAILED`.
- A **retention job** in the same loop (about hourly) removes `SENT`, `FAILED` and `CANCELLED` rows older than 30
  days in batches of 500 through Prisma `deleteMany`, so table size stays bounded. At current scale a scan is
  fine; add an index only if measurements show it matters.
- **Health:** the worker health check gains `poller`, which is unhealthy when the last completed tick is older than
  3 poll intervals. This catches a wedged loop that `SELECT 1` would not.
- **Shutdown:** stop scheduling ticks, wait for the in-flight tick, then close Redis and Prisma. Rows left `SENDING`
  are reclaimed after the lock expires.
- **Logging:** counts per tick (claimed, sent, retried, failed), reminder id and failure code. Message text is never
  logged.

### Configuration

`workerEnvSchema` gains a required `DISCORD_TOKEN`. This widens the places the bot token lives (two processes
instead of one); the worker only uses it to send messages. `.env.example`, `docs/setup/env.md`, and the deployment
doc are updated. Poll interval and batch size are code constants, not env vars (YAGNI).

## 6. Discord layer (`apps/bot`)

- `/remind` registered in `commandData`; guild-only like the rest; ephemeral replies; standard command rate limit.
  The confirmation shows the absolute time with Discord timestamp markup (`<t:unix:F>`), so it renders in each
  viewer's own zone and confirms what was understood.
- `add`: parse, check `here` permissions (D4), `create`. `list`: 10 per page, keyset, select menu opens a reminder
  with a Cancel button (`remind:open`, `remind:cancel:<id>`, `remind:page:<cursor>`); same customId rules as notes
  and to-dos, so a forged id can only produce `NOT_FOUND`. `cancel`: autocomplete on pending reminders.
  `timezone`: view or set, with autocomplete.
- Text shown back to the user is rendered with `safe()`.

## 7. Tests

- **`time.ts` (the highest-risk code):** table tests with fixed `now`: each relative form, rejected forms, past and
  too-far times. DST fixtures: New York `2027-03-14 02:30` rejected (gap); `2027-11-07 01:30` resolves to the first
  occurrence (05:30Z); `2027-03-14 03:30` resolves correctly after the jump; Kolkata (+05:30), Chatham (+13:45) and
  Lord Howe (+11:00) offsets; invalid zone names; the `HH:mm` rollover to tomorrow. A round-trip property check across
  zones: format the result back in the zone and compare to the input.
- **Service and fakes:** create, cap exact at 25, list, cancel (own, foreign, already sent, malformed id), timezone
  required for absolute times.
- **Repository integration (real Postgres):** 8 concurrent claimers never claim the same row; an expired lock is
  reclaimed; a not-yet-due row is never claimed; outcome writes are ignored once the row is no longer `SENDING`;
  cancel loses to a claim cleanly; keyset list stability; per-user scoping; retention removes only old finished rows
  and respects the batch limit; statement counts (claim and list are one statement each); CHECK constraints reject a
  `CHANNEL` row without a channel.
- **Poller (fake timers, fake sender):** transient failure schedules backoff and eventually `FAILED`; permanent
  failure; channel falls back to DM; overdue beyond 7 days becomes `EXPIRED`; ticks never overlap; a full batch
  triggers an immediate re-tick; shutdown waits for the in-flight tick; health goes unhealthy when ticks stall.
- **Sender classification:** table test over Discord error codes and HTTP statuses.
- **Bot:** command wiring, permission check for `here`, forged customIds, autocomplete limits (at most 25 choices,
  names at most 100 characters), `commandData` validity.
- The suite gate is the same as Phase 1: lint, typecheck, unit, integration, build.

## 8. Dependencies

One addition, needs your approval: **`@discordjs/rest@2.6.3` and `discord-api-types@0.38.65`** in `apps/worker`,
pinned to the versions already resolved in the lockfile through `discord.js`, so no new code is downloaded. The
alternative (raw `fetch`) would mean re-implementing Discord's rate-limit handling, which is a worse trade.
No other dependencies. No natural-language date parser.

## 9. Risks and mitigations

| Risk                                                       | Mitigation                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate delivery (crash between send and mark)           | At-least-once is accepted and documented; `nonce` + `enforce_nonce` narrows the window.                                                                                                                                            |
| Bot used to post text in channels the user cannot write to | Member Send Messages check at creation (D4); mentions restricted to the creator; 25 pending cap; 500 characters; rate limit.                                                                                                       |
| Spam through `here` reminders in a public server           | Same controls. Residual: no per-server off switch yet; add one if a server owner asks.                                                                                                                                             |
| User has DMs closed                                        | `FAILED/DISCORD_50007`, visible in `/remind list`; no endless retries.                                                                                                                                                             |
| Wrong time because of DST or zone                          | Deterministic gap and overlap rules; confirmation shows the exact instant in the viewer's own zone.                                                                                                                                |
| Worker down for hours                                      | Overdue reminders fire on restart, marked late; older than 7 days become `EXPIRED`.                                                                                                                                                |
| Thundering herd at a popular time                          | Claim loops immediately while batches are full; `@discordjs/rest` honours rate limits; DMs cost two requests each (open DM, then send), so Discord's global limit of 50 requests per second is the ceiling. Measure before tuning. |
| Token now in the worker                                    | Same trust boundary and host; documented; no new secrets.                                                                                                                                                                          |
| Reminder text is user data kept in plaintext               | Retention of 30 days after finish; never logged; user-wide deletion arrives with Phase 3 data-lifecycle work.                                                                                                                      |
| Claim query plan regresses at scale                        | `EXPLAIN` recorded in docs; revisit with a partial index only if measured.                                                                                                                                                         |

## 10. Acceptance criteria

1. A reminder created for 1 minute ahead arrives within 15 s of due time (manual check against the real Discord API
   once you provide a token; automated tests use a fake sender).
2. Restarting the worker, and stopping Redis, do not lose or delay pending reminders.
3. Two worker processes never deliver the same reminder (integration test).
4. A user cannot see, cancel or list another user's reminders, and cannot create a `here` reminder in a channel
   where they cannot send.
5. All DST fixtures in section 7 pass.
6. `pnpm ci` and `pnpm test:int` pass; no dependency beyond section 8; no migration applied without your approval.

## 11. Order of work (after approval)

1. Docs: this plan marked approved; ADR 0005 (Postgres poller over BullMQ delayed jobs).
2. Schema and migration SQL; **stop for your review**; apply to `nexus_test` only on your go-ahead, dev later on
   a separate go-ahead.
3. `core/reminders`: `time.ts` first, with its tests; then service, ports, fakes.
4. Prisma repositories and integration tests (claim concurrency first).
5. Worker: sender and classification, poller, health check, `DISCORD_TOKEN`.
6. Bot: `/remind` command, components, `UserSettings`.
7. Docs, `pnpm ci`, `pnpm test:int`, completion report.

## 12. Open questions (defaults assumed if you just say "approve")

1. **Poller over BullMQ delayed jobs** (D1): assumed yes.
2. **Add `@discordjs/rest` and `discord-api-types` to the worker** (section 8): assumed yes.
3. **Channel delivery (`here`) included in this phase**: assumed yes, with the permission checks. Dropping it makes
   the phase smaller and removes the main abuse surface; DM-only is a valid first release.
4. **Recurring reminders deferred**: assumed yes.
5. **Overdue policy**: deliver late up to 7 days, then `EXPIRED`: assumed yes.
6. **Zone required for absolute times**, relative times work without one: assumed yes.
