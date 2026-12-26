# Nexus: initial technical design (v1)

Status: **proposed, awaiting approval**. No code is written for anything in this document beyond Phase 0.
Phase 0 (monorepo, tenancy base, command framework, worker skeleton, local infra) already exists and is
verified; this design builds on it instead of restarting.

Research notes: versions below were read from the npm registry on 2026-12-26. Product facts (Lavalink,
SearXNG, Ollama, BullMQ) come from search summaries of official docs; I did not open every page, and
items marked **[verify]** must be confirmed against the primary source before the phase that uses them.

---

## 1. Product scope and feature boundaries

**In v1**

| Area      | Scope                                                                       |
| --------- | --------------------------------------------------------------------------- |
| Platform  | Slash commands only, multi-server, per-server settings, guild-only commands |
| Notes     | Private by default; explicit sharing to users or to a server; search        |
| To-dos    | Personal lists and a shared server list                                     |
| Reminders | One-shot, DM or channel delivery, survive restarts                          |
| Music     | Voice playback + queue per server via Lavalink; provider registry           |
| Search    | `/search` through a configurable provider (SearXNG default)                 |
| AI        | `/ask` via local Ollama; off unless configured and enabled per server       |
| Privacy   | `/forget-me`, server-leave data purge, audit log of sensitive actions       |

**Out of v1 (explicit non-goals)**: web dashboard, prefix commands, any privileged intent, paid APIs,
playlists persistence, recurring reminders, AI tool use or access to notes, multi-language (only `en`),
sharding, Spotify/Apple/Deezer integration, voice recognition.

**Feature boundaries**

- Music, search and AI are _optional integrations_: instance-level flag (`FEATURE_*`) and, for search/AI,
  a per-server switch that defaults to off. The bot starts and works with none of them configured.
- Notes, to-dos and reminders are core and need only Postgres + Redis.

## 2. Monorepo structure

Your proposed tree vs. what exists:

| Proposed                                                  | Decision                                                      | Why                                                                                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/bot`, `apps/worker`                                 | keep                                                          | already built                                                                                                                                                |
| `apps/bot/src/{commands,events,interactions,client}`      | **adopt gradually**                                           | split flat files into folders as features land                                                                                                               |
| `apps/worker/src/{reminders,jobs}`                        | adopt                                                         | one folder per job family                                                                                                                                    |
| `packages/core/{config,errors,logging,permissions,types}` | **not as-is**                                                 | config+logging live in `packages/shared`; errors/permissions in `core`. Moving them is churn without benefit                                                 |
| `packages/database`                                       | keep name `packages/db`                                       | cosmetic                                                                                                                                                     |
| `packages/modules/{music,notes,...}` as 6 packages        | **no: folders in `core`**                                     | six packages = six build configs with no separate dependency set. Feature code is pure domain (services + ports) and belongs in `core/src/<feature>/`        |
| (not in tree) adapters for Lavalink/SearXNG/Ollama        | new `packages/integrations`                                   | holds HTTP adapters (SearXNG, Ollama) so `core` stays dependency-free. Lavalink adapter lives in `apps/bot` because it needs the Discord gateway voice state |
| `infrastructure/{docker,lavalink,scripts}`                | **adopt** (+ `searxng/`)                                      | config for third-party services belongs outside `apps/`                                                                                                      |
| `tests/integration`, `tests/e2e`                          | integration: adopt for cross-package scenarios; **e2e: skip** | colocated `*.test.ts` stay. Real Discord e2e cannot run in CI without a live bot account                                                                     |
| `docs/{architecture,decisions,setup,operations}`          | adopt (move existing files)                                   | trivial doc move                                                                                                                                             |

Target:

```
apps/bot/src/{commands/<feature>/, events/, interactions/, music/, index.ts}
apps/worker/src/{reminders/, jobs/, index.ts}
packages/core/src/{actor, errors, ...infra-agnostic base..., notes/, todos/, reminders/, music/, search/, ai/}
packages/db/{prisma/, src/repositories/}
packages/integrations/src/{searxng/, ollama/}
packages/shared/src/{config, logger, test-guards}
infrastructure/{docker/, lavalink/, searxng/, scripts/}
tests/integration/
docs/{architecture/, decisions/, setup/, operations/, design/}
```

Dependency rule (unchanged): apps -> db, integrations -> core. `core` imports nothing but `zod`.
A feature gets its own package only when it needs a dependency set that must not leak into others.

## 3. Discord bot architecture

- One gateway client, intent `Guilds` plus `GuildVoiceStates` (needed for music; **non-privileged**).
  Nothing else; no `MessageContent`, `GuildMembers`, `GuildPresences`.
- Global client option `allowedMentions: { parse: [] }`. Every user-, AI-, or reminder-supplied string
  is rendered without pings by default.
- Flow: gateway event -> `interactions/` router (command, button, select, modal, autocomplete) ->
  rate limit -> build `Actor` from payload -> feature handler -> service -> repository.
- Handlers never hold business logic; they parse options (Zod), call one service method, format a reply.
- Responses: ephemeral for anything private; `deferReply` within 2s for anything that does I/O beyond
  one DB call; public replies only for music "now playing" and explicit user choice.
- Components (buttons/selects) carry a signed-free, opaque `customId = <feature>:<action>:<id>`;
  **ownership is re-checked in the service on every click** (never trust the customId or message author).
  Component state is limited to ids; no secrets in customIds. Collectors are not used; the router is
  stateless so restarts do not break old buttons.
- Pagination via buttons for list views (`LIMIT/OFFSET`-free keyset pagination, see section 12).

## 4. Command registration and interaction handling

- Command definitions are static data (`commandData`) separate from handlers (exists).
- `pnpm deploy-commands` is manual and explicit; a CI check compares the definition hash to the committed
  `commands.snapshot.json` so a command change cannot ship silently without re-registration.
- Global registration in production, dev guild registration locally (exists).
- Autocomplete (e.g. note titles) returns at most 25 results from an indexed, owner-scoped query and is
  rate limited separately (cheaper bucket).
- Feature flags remove a feature's commands from the registered set when the instance flag is off.
- Missing bot permissions: each handler declares required Discord permissions; the router checks
  `interaction.appPermissions` first and replies with a precise ephemeral message.

## 5. Multi-server architecture and tenant isolation

1. **Scope comes from the Actor**, built from the interaction payload (`guild_id`, `user.id`,
   permissions). Services never accept `guildId`/`userId` as a free parameter for authorization.
2. Every guild-owned table: `guildId NOT NULL` + index leading with `guildId`. Every user-owned table:
   `ownerUserId NOT NULL` + index leading with it. Repositories require the scope parameter and validate it
   (exists).
3. **No unscoped reads.** Repository methods that load by primary key also take the scope and include it in
   the `WHERE` (`WHERE id = $1 AND ownerUserId = $2`). A miss is `NOT_FOUND`, never `FORBIDDEN`, so
   existence of other users' rows is not disclosed.
4. In-memory state (music players, rate limiter) is keyed by `guildId`/`userId`; there are no globals
   holding "current" anything.
5. Redis keys are namespaced `nexus:{env}:{feature}:{guildId|userId}:...`.
6. Jobs carry `JobContext` and re-validate it (exists).
7. Test requirement: every service method has a two-tenant test (A cannot see/modify B).
8. Defence in depth (optional, later): Postgres row-level security keyed on a session variable. Not in v1:
   it adds per-transaction setup cost and Prisma-adapter complexity; the repository scope rule plus tests
   are the v1 control.

## 6. Music architecture (Lavalink + provider abstraction)

**Components**

| Piece                                  | Where                | Responsibility                                                                        |
| -------------------------------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `GuildQueue`                           | `core/music`         | Pure data structure: add, remove, move, shuffle, loop modes, limits. 100% unit-tested |
| `MusicService`                         | `core/music`         | Permission rules (same voice channel, DJ role), limits, queue operations; calls ports |
| `TrackResolverPort`                    | `core/music`         | `resolve(query, ctx) -> Track[]`                                                      |
| `PlaybackPort`                         | `core/music`         | connect / play / pause / seek / volume / stop / events                                |
| `MusicProvider` registry               | `core/music`         | id, `canHandle(query)`, enabled flag, **legal review record**                         |
| `LavalinkPlayback`, `LavalinkResolver` | `apps/bot/src/music` | Implement ports using the Lavalink client                                             |
| `GuildPlayer` map                      | `apps/bot`           | one per `guildId`, created lazily, destroyed on idle                                  |

**Isolation**: one `GuildPlayer` per guild in a `Map<guildId, GuildPlayer>`. Idle policy: leave after
5 min alone in channel or 10 min with an empty queue, bounding memory and Lavalink players.

**Persistence**: the live queue is in process memory (authoritative). Best-effort Redis snapshot
`nexus:{env}:music:queue:{guildId}` (TTL 1h) lets a restarted bot rebuild queues and offer `/resume`.
Postgres stores only per-guild music settings (DJ role, max queue, default volume).

**Client library** (a change from my Phase 0 lean toward Shoukaku):

|                  | Shoukaku 4.3.0             | lavalink-client 2.11.3                 |
| ---------------- | -------------------------- | -------------------------------------- |
| Last npm publish | 2026-02-28                 | 2026-12-25                             |
| Scope            | thin connector             | connector + player/queue manager       |
| Fit              | we own the queue in `core` | its queue would duplicate `GuildQueue` |

Recommendation: **lavalink-client**, because it is demonstrably maintained (published yesterday) and we use
it only through our ports, using its player/transport and ignoring its queue. If Phase 4's first-day spike
shows its queue cannot be bypassed cleanly, fall back to Shoukaku. The ports make this a contained swap.
**[verify]** peer dependency range against discord.js 14.29 in the spike.

**Lavalink**: v4 series; GitHub shows 4.3.0 as latest (the docs changelog I found stops at 4.2.2) **[verify]**.
The built-in YouTube source is deprecated in favour of the separate `youtube-source` plugin.

**Provider and legality policy**

- Nothing is assumed legal because a plugin makes it work. Each provider gets
  `docs/providers/<name>.md`: terms URL, review date, reviewer, decision, default (on/off).
- **Default-enabled set in v1: none requiring a terms review that I have not done.** Proposed defaults:
  direct HTTP radio/streams (admin-controlled allowlist, see below) and local files for self-hosters.
  SoundCloud/Bandcamp are listed as _candidates pending terms review_, not enabled.
- **YouTube: not in the default config.** It is an opt-in plugin documented as a ToS risk and as
  unreliable (YouTube actively blocks automated clients; plugin breakage is expected). A public hosted
  Nexus should not enable it. This is a business/legal decision for you, not a technical one.
- No DRM circumvention, no ripping, no downloading to disk: streams are passed through Lavalink only.

**Lavalink security (important)**: Lavalink's `http` source fetches arbitrary URLs, so a user-supplied
URL is an SSRF vector toward your internal network. Mitigations: Lavalink sits on its own Docker network with
**no route to Postgres/Redis**; password required; `http` source disabled unless a radio allowlist is
configured; user-supplied URLs are validated (scheme `https`, no IP literals, no private ranges after DNS)
before being passed to a resolver.

## 7. Notes architecture

- Visibility: `PRIVATE` (owner only) or `SHARED` (owner + explicit `NoteShare` grants).
- A share targets a **user** (`USER`) or a **server** (`GUILD`) with permission `VIEW` or `EDIT`.
  Server shares are checked against `actor.guildId` from the interaction, which proves the viewer is
  acting inside that server at that moment; leaving the server revokes access automatically.
- Only the owner can delete, share, unshare or change visibility. `EDIT` grantees can change title/body.
- Limits: 2,000 notes per user, title 100, body 4,000 chars (modal max), 50 shares per note.
- Search: Postgres full-text (`tsvector` generated column + GIN) scoped by owner, plus shared-with-me.
  No extra search service.
- Soft delete (`deletedAt`) with a 30-day purge job; hard delete on `/forget-me`.
- **Decision for you**: notes are _global per user_ (visible to the owner in any server and DMs; replies are
  always ephemeral), not partitioned per server. Per-server partitioning is safer but surprising to users.
- Content is plaintext in Postgres (rely on disk/volume encryption in production). App-level encryption is
  deferred; see risks.
- Logs never contain note titles or bodies, only ids.

## 8. To-do architecture

- `scope = PERSONAL` (owner only) or `GUILD` (visible to members acting in that guild).
- Guild to-dos: create/complete by any member with the server's configured role (default: anyone,
  configurable to Manage Server); delete by creator or Manage Server.
- Fields: title (≤200), optional details, `dueAt`, `status` (`OPEN`/`DONE`), `completedAt`, optional
  `assigneeUserId` (guild scope only).
- Limits: 500 open personal, 200 open per guild. Listing is keyset-paginated, 10 per page.
- Reminder link (a to-do with `dueAt` can create a reminder) is a later enhancement, not v1.

## 9. Persistent reminder scheduling

**Postgres is the source of truth; BullMQ is the delivery trigger; a sweeper makes Redis loss harmless.**

1. `/remind` parses time (relative `in 2h`, absolute with the user's stored timezone), validates range
   (≥ 10 s, ≤ 1 year), caps 25 pending per user, inserts `Reminder(status=PENDING, dueAt)`.
2. If `dueAt` is within the next 24 h, also add a BullMQ **delayed job** `reminder.deliver` with
   `jobId = reminder:{id}` (deduplicates).
3. A BullMQ **job scheduler** (`upsertJobScheduler`, every minute) runs `reminder.sweep`: selects PENDING
   reminders due in the next 24 h that have no job (or are overdue), enqueues them. This (a) bounds Redis
   to a 24 h horizon, (b) recovers from Redis flush/loss, (c) recovers from bot downtime.
   BullMQ v6 requires schedulers (legacy repeatable jobs are gone) **[verify against migration guide]**.
4. `reminder.deliver` **claims** atomically:
   `UPDATE Reminder SET status='PROCESSING', attempts=attempts+1 WHERE id=$1 AND status='PENDING' RETURNING ...`.
   Zero rows means someone else has it; the job exits. Duplicate delivery therefore cannot double-send.
5. Delivery uses the Discord **REST API only** (no gateway) from the worker: DM, or channel post if the
   channel was chosen. Message uses `allowed_mentions` none except the owner user.
6. Outcome: `SENT` (+`sentAt`) or on a permanent error (DMs closed, channel deleted, missing permission)
   `FAILED` with a coarse `failureReason`; DM fallback is attempted once for channel failures.
   Transient errors (5xx, 429) throw -> BullMQ retries with exponential backoff (max 5).
7. Stuck `PROCESSING` rows (worker crashed mid-send) older than 5 min are reset to `PENDING` by the
   sweeper. Rare duplicate on crash is possible (at-least-once); documented and accepted.
8. Cancel: `UPDATE ... WHERE status='PENDING'` then remove the job (best effort; the claim step is the
   real guard).

Time zones: `UserPreference.timezone` (IANA, validated with `Intl.DateTimeFormat`); stored UTC.
Recurrence is deferred; the schema leaves room.

## 10. Search provider architecture

```
SearchService (core) -> SearchProvider port -> SearxngProvider | (later: others) | NullProvider
```

- Port: `search({ query, limit, safe }) -> { title, url, snippet }[]`.
- **Default provider: self-hosted SearXNG** (free, no key). It must have the `json` format enabled under
  `search.formats` in its `settings.yml`, and its bot-limiter configured for private use **[verify exact
  keys against the SearXNG docs for the pinned image]**. Reachable only on the internal Docker network.
- Providers needing API keys or having their own terms are not enabled by default; adding one is an adapter
  plus a terms review file, as with music.
- Safety: only `http(s)` result URLs are shown; the bot **never fetches result pages** (no SSRF surface);
  5 results max; timeout 5 s; response size cap; per-user cooldown; results cached in Redis 10 min under a
  hashed key. Per-server switch, default off.
- Privacy note in `/privacy`: queries leave the bot to SearXNG, which queries upstream engines.

## 11. Optional local AI (Ollama)

- Port `AiProvider.generate({ messages, maxTokens, signal })`. Adapter `OllamaProvider` uses **plain `fetch`
  - Zod** against `POST /api/chat` (`stream:false` in v1, `options.num_ctx`, `options.num_predict`, and
    top-level `keep_alive`). The `ollama` npm package (0.6.4) is not needed. **[verify the current
    `/api/chat` schema in docs.ollama.com before Phase 6]**.
- Resource control: in-process semaphore (1 concurrent generation, ≤5 waiting, then "busy"); 120 s timeout
  with `AbortSignal`; per-user cooldown (30 s) and per-server daily cap; prompt length cap.
- No tools, no memory, **no access to notes/to-dos/reminders**. Prompts and outputs are not stored or logged.
- Output: `allowed_mentions` none, split/truncate at 2,000 chars. Output is treated as untrusted text.
- Off unless `AI_PROVIDER=ollama` **and** the server admin enabled it. Disclosure line on every answer.
- Hardware reality here: this machine has 16 cores, 13 GiB RAM and **no NVIDIA GPU** (`nvidia-smi` absent),
  so Ollama would be CPU-only: pick a small (~3-4B parameter, quantized) instruct model and expect slow
  answers. Model choice is deferred until a licence check.

## 12. PostgreSQL schema (A: entities and relationships)

```
Guild 1─1 GuildSettings                 (exists)
Guild 1─* AuditLog                      (guildId, actorUserId, action, targetType, targetId, at)
UserPreference (userId PK)              timezone, locale
Note 1─* NoteShare                      (noteId, targetType USER|GUILD, targetId, permission VIEW|EDIT)
Todo                                    (ownerUserId, guildId?, scope PERSONAL|GUILD)
Reminder                                (ownerUserId, guildId?, channelId?, target DM|CHANNEL)
```

| Table                    | Key columns                                                                                                                       | Indexes / constraints                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GuildSettings` (extend) | `locale`, `musicEnabled`, `searchEnabled`, `aiEnabled`, `djRoleId?`, `maxQueueLength`, `defaultVolume`, `todoManageRoleId?`       | PK `guildId`                                                                                                                   |
| `UserPreference`         | `userId` PK, `timezone`, `locale`                                                                                                 | PK only                                                                                                                        |
| `Note`                   | `id uuid`, `ownerUserId`, `title`, `body`, `visibility`, `deletedAt?`, `searchVector` (generated), timestamps                     | `(ownerUserId, updatedAt desc, id)` keyset; GIN on `searchVector`; partial `(deletedAt) WHERE deletedAt IS NOT NULL` for purge |
| `NoteShare`              | `noteId` FK cascade, `targetType`, `targetId`, `permission`, `grantedBy`                                                          | UNIQUE `(noteId, targetType, targetId)`; index `(targetType, targetId)` for "shared with me"                                   |
| `Todo`                   | `id`, `scope`, `ownerUserId`, `guildId?`, `title`, `details?`, `status`, `dueAt?`, `assigneeUserId?`, `createdBy`, `completedAt?` | CHECK `(scope='GUILD') = (guildId IS NOT NULL)`; `(ownerUserId, status, id)`; `(guildId, status, id)`                          |
| `Reminder`               | `id`, `ownerUserId`, `guildId?`, `channelId?`, `target`, `content`, `dueAt`, `status`, `attempts`, `failureReason?`, `sentAt?`    | partial `(dueAt) WHERE status='PENDING'`; `(ownerUserId, status)`; partial `(updatedAt) WHERE status='PROCESSING'`             |
| `AuditLog`               | `guildId`, `actorUserId`, `action`, `targetType`, `targetId`, `createdAt`                                                         | `(guildId, createdAt desc)`; 90-day retention job                                                                              |

Rules: Discord ids are `varchar(20)`; primary keys of user content are UUIDv7-style or `uuid` (non-guessable;
IDOR is also blocked by scope, not only by id secrecy); CHECK constraints encode invariants (scope vs guildId);
all lists are keyset-paginated with a hard max page size; no unbounded `findMany`.
Every index above maps to a named query; indexes are added in the phase that introduces the query, not before.

## 13. Redis and BullMQ responsibilities

| Use          | Detail                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------- |
| Queues       | `reminders` (deliver, sweep), `maintenance` (purges), `system` (exists)                      |
| Schedulers   | `reminder.sweep` 1/min, `purge.guilds` daily, `purge.notes-trash` daily, `purge.audit` daily |
| Cache        | search results (10 min), music queue snapshots (1 h)                                         |
| Rate limits  | move the per-user limiter to Redis once more than one bot process exists                     |
| Not in Redis | anything that must survive Redis loss: reminders, notes, settings are in Postgres            |

Policies for every queue: bounded retries with exponential backoff, `removeOnComplete`/`removeOnFail`
counts, idempotent processors, `UnrecoverableError` for permanent failures, a hard cap on waiting jobs per
producer (reject new work above it), Redis `noeviction` and AOF (configured in Phase 0 compose).

## 14. Configuration and environment management

- One Zod schema per app (exists). Instance flags: `FEATURE_MUSIC|SEARCH|AI` (default off).
- Provider config only parsed when the feature is on: `LAVALINK_HOST/PORT/PASSWORD`,
  `SEARCH_PROVIDER=searxng|none` + `SEARXNG_URL`, `AI_PROVIDER=ollama|none` + `OLLAMA_URL|MODEL|NUM_CTX`.
- Secrets only via env (never files in the repo); `.env.example` documents every variable; production uses
  platform secrets. Startup fails fast naming variables, never values (exists).
- Per-server config lives in `GuildSettings`, changed through `/settings` with Manage Server, and audited.

## 15. Docker Compose architecture

```
profile: (default)  postgres, redis                       network: backend
profile: music      lavalink                              network: media   (NO route to backend)
profile: search     searxng                               network: search
profile: ai         ollama (CPU; GPU passthrough optional) network: ai
bot, worker: run on the host with pnpm in dev; containers in a later prod compose file
```

- Host ports bound to `127.0.0.1` only. Postgres on 5433 (host Postgres uses 5432).
- Config for third-party services in `infrastructure/<service>/`.
- Lavalink: pinned image tag (not `latest`), password from `.env`, plugin versions pinned, `-Xmx` set.
- Healthchecks on every service; bot/worker wait on them in the prod file via `depends_on: service_healthy`.

## 16. Logging, monitoring, error handling

- Pino JSON logs with redaction (exists). Required fields: `service`, `interactionId`, `command`, `guildId`,
  `userId`, `jobId`. **Never**: note/to-do/reminder/search/AI text, tokens, connection strings.
- Error taxonomy: `AppError` (expected, user-safe) vs everything else (bug, logged with `ref` shown to user)
  (exists). External-call errors are wrapped with the provider name and a coarse code.
- Metrics (Phase 7): `prom-client` counters/histograms on the existing health port: command latency and
  errors, queue depth and age, reminder delivery lag, active players, Redis/PG health. Optional
  Prometheus + Grafana compose profile; no hosted service required. Alert thresholds documented, not
  implemented as paid tooling.
- Health: `/healthz` (exists, worker); add readiness for the bot (gateway connected, DB ok).

## 17. Security and privacy model

- Backend authorization only; the client (Discord UI) is never a security boundary.
- Secrets: token and DB credentials from env, redacted from logs, never in errors.
- Input: Zod on every option; length caps equal Discord's; modals validated server-side.
- Mentions: `allowedMentions: { parse: [] }` globally.
- SSRF: the bot makes outbound calls only to configured service URLs. User-supplied URLs go only to
  Lavalink after validation, and Lavalink is network-isolated (section 6). No link unfurling/fetching.
- Abuse: per-user and per-guild rate limits, queue/note/reminder caps, AI/search cooldowns.
- Privacy by design: data inventory in `/privacy`; users can export (`/export`, later) and erase
  (`/forget-me`: hard-deletes all `ownerUserId` rows and shares granted _by_ them, in a transaction via a
  maintenance job); when the bot leaves a server, guild-scoped data is purged after a 30-day grace.
- Message content intent is never requested; the bot cannot read chat.
- Audit log: setting changes, share grants/revocations, guild-to-do deletions.
- Dependency hygiene: pinned versions, install-script allowlist (exists), lockfile review, `pnpm audit`
  in CI.
- Open item: app-level encryption of note bodies (see risks).

## 18. Testing strategy

| Layer                  | Tool                                     | What                                                                                                 |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Unit                   | Vitest                                   | `GuildQueue`, parsers (time), services with fakes, error mapping                                     |
| Authorization          | table-driven from the permissions matrix | every service method x every actor type; cross-tenant pairs                                          |
| Repository integration | real Postgres `nexus_test`               | scope, constraints, keyset pagination, FTS, **query-count assertions** on list/search paths          |
| Queue integration      | real Redis db 15                         | sweeper recovery after simulated Redis flush; **two workers claim one reminder -> exactly one send** |
| Provider contract      | injected `fetch` + recorded fixtures     | SearXNG/Ollama adapters incl. timeouts, malformed JSON, oversized body                               |
| Music                  | fake `PlaybackPort`                      | queue rules, idle teardown, node-loss recovery; optional manual smoke with local Lavalink (not CI)   |
| Discord layer          | fake interactions (exists)               | handler wiring, ephemeral flags, error replies                                                       |
| Security regression    | unit                                     | SSRF validator vectors, mention suppression, log redaction                                           |
| Load                   | localhost only                           | queue/sweeper throughput, command rate limiting                                                      |

CI (GitHub Actions, later): `pnpm ci` + integration tests against Postgres/Redis service containers.
Rule kept: no claim of passing without running; guarded integration targets (exists).

## 19. Free local development setup

1. Node >=24 (26 is Active LTS), `corepack enable pnpm`, Docker.
2. Create a Discord application + bot (free), invite to a private test server.
3. `docker compose up -d` (Postgres, Redis); `pnpm db:migrate:deploy` (explicit); `pnpm dev:bot`,
   `pnpm dev:worker`.
4. Optional: `docker compose --profile music up -d` (Lavalink); `--profile search` (SearXNG);
   `--profile ai` (Ollama + a small model).
5. Everything is open source and free to run; none requires an API key. The Discord bot account is free.

## 20. Future public deployment

- Single VPS or small cluster with Docker Compose: `bot` (1 replica), `worker` (N), Postgres, Redis,
  Lavalink. No inbound HTTP except an internal metrics/health port. Hosting is a cost decision: I do not
  assume any free tier persists.
- Backups: nightly `pg_dump` + restore drill documented; Redis is rebuildable by design.
- Migrations: separate reviewed step before rollout; backward-compatible (expand/contract).
- Scale path: Discord **requires sharding at 2,500 servers**. Use discord.js `ShardingManager`; move the rate
  limiter to Redis; music state is per shard so each guild stays on one shard; run multiple Lavalink nodes
  with penalty-based selection. Workers scale horizontally already (claim-based idempotency).
- Discord bot verification applies as the bot grows; having no privileged intents keeps it simple.
- Dashboard (future, optional): a separate app reusing `core` services and the same authorization layer;
  Discord OAuth2 for identity. Not required and not designed in detail now.

---

## B. Proposed commands

| Command                                                                                                                    | Purpose                    |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `/ping`, `/privacy`, `/forget-me`, `/export` (later)                                                                       | platform and privacy       |
| `/settings view \| set-locale \| music \| search \| ai \| todo-role \| dj-role`                                            | server settings            |
| `/timezone set \| view`                                                                                                    | user preference            |
| `/note add \| list \| view \| edit \| delete \| share \| unshare \| search`                                                | notes (add/edit via modal) |
| `/todo add \| list \| done \| edit \| delete` (option `scope: personal\|server`)                                           | to-dos                     |
| `/remind in \| at \| list \| cancel` (option `where: dm\|here`)                                                            | reminders                  |
| `/play \| pause \| resume \| skip \| stop \| queue \| nowplaying \| volume \| loop \| shuffle \| remove \| clear \| leave` | music                      |
| `/search <query>`                                                                                                          | web search                 |
| `/ask <prompt>`                                                                                                            | AI                         |

## C. Permissions matrix

Legend: ✔ allowed, ✖ denied (`NOT_FOUND` for others' private records), ◐ configurable.

| Action                                      | Anyone        | Owner       | Share `EDIT` | Share `VIEW` | Server member (guild scope)     | DJ role | Manage Server |
| ------------------------------------------- | ------------- | ----------- | ------------ | ------------ | ------------------------------- | ------- | ------------- |
| Create own note / personal to-do / reminder | ✔             | ✔           |              |              |                                 |         |               |
| Read private note                           | ✖             | ✔           | ✔            | ✔            | ✖                               | ✖       | ✖             |
| Edit note                                   | ✖             | ✔           | ✔            | ✖            | ✖                               | ✖       | ✖             |
| Share / unshare / delete note               | ✖             | ✔           | ✖            | ✖            | ✖                               | ✖       | ✖             |
| Read note shared to this server             |               | ✔           |              |              | ✔ (only inside that server)     |         |               |
| Personal to-do read/modify                  | ✖             | ✔           |              |              | ✖                               | ✖       | ✖             |
| Guild to-do create/complete                 |               |             |              |              | ◐ (default ✔)                   |         | ✔             |
| Guild to-do delete                          |               | creator ✔   |              |              | ✖                               |         | ✔             |
| Reminder read/cancel                        | ✖             | ✔           |              |              | ✖                               | ✖       | ✖             |
| Queue a track                               |               |             |              |              | ✔ (user in voice, same channel) | ✔       | ✔             |
| Skip / stop / clear / volume                |               | requester ◐ |              |              | ◐ (vote or requester)           | ✔       | ✔             |
| Change server settings                      | ✖             |             |              |              | ✖                               | ✖       | ✔             |
| Enable search / AI for server               | ✖             |             |              |              | ✖                               | ✖       | ✔             |
| `/forget-me`                                | own data only | ✔           |              |              |                                 |         |               |

## D. Background job types

| Job                      | Trigger                         | Idempotency / notes                                  |
| ------------------------ | ------------------------------- | ---------------------------------------------------- |
| `reminder.deliver`       | delayed (jobId `reminder:{id}`) | atomic claim `PENDING -> PROCESSING`                 |
| `reminder.sweep`         | scheduler, 1/min                | enqueues due-within-24h; resets stale `PROCESSING`   |
| `purge.guild`            | scheduler daily                 | guilds with `leftAt` older than 30 days; re-runnable |
| `purge.notes-trash`      | scheduler daily                 | soft-deleted notes older than 30 days                |
| `purge.audit`            | scheduler daily                 | audit rows older than 90 days                        |
| `user.erase`             | `/forget-me`                    | single transaction per table batch; re-runnable      |
| `music.snapshot-cleanup` | scheduler hourly                | none (Redis TTL does most of the work)               |

## E. Failure and recovery strategies

| Failure                      | Behaviour                                                                                                            | Recovery                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Postgres down                | commands reply "temporarily unavailable"; worker jobs retry with backoff; `/healthz` 503                             | automatic on return                        |
| Redis down                   | reminders already in Postgres; sweeper re-enqueues after recovery; rate limiter falls back to in-memory              | no data loss                               |
| Redis flushed                | delayed jobs lost                                                                                                    | sweeper rebuilds within 1 min              |
| Bot crash/restart            | gateway reconnects; stateless components keep working; music queues restored from snapshot on request                | `guildCreate` resync (exists)              |
| Worker crash mid-delivery    | job re-delivered; claim prevents double send except crash-after-send window                                          | stale-claim reset; rare duplicate accepted |
| Discord 429/5xx              | discord.js REST queue + BullMQ backoff                                                                               | automatic                                  |
| DMs closed / channel deleted | reminder `FAILED` with reason; one DM fallback                                                                       | none; user can recreate                    |
| Lavalink down / node lost    | `/play` says music is unavailable; active players rebuilt on another node from snapshot, else stopped with a message | reconnect with backoff                     |
| SearXNG down / slow          | 5 s timeout, "search unavailable", circuit-break 30 s after 5 consecutive failures                                   | automatic                                  |
| Ollama down / overloaded     | timeout/"busy" message; semaphore bounds load                                                                        | automatic                                  |
| Bad migration                | migrations reviewed, backward-compatible; roll forward with a fix migration; backup before apply in production       | restore from backup as last resort         |
| Poison job                   | `UnrecoverableError`, capped failed-history                                                                          | visible in metrics                         |

## F. Expected resource consumption (local development)

Measured now on this machine (idle, Phase 0 containers): Redis **~8 MiB**, Postgres **~28 MiB**. Host has
16 cores, 13 GiB RAM (about 6.6 GiB available while working), no NVIDIA GPU.
Everything below is an **estimate, not a measurement**; each phase's acceptance step re-measures it.

| Component                      | Est. RAM    | Notes                                                         |
| ------------------------------ | ----------- | ------------------------------------------------------------- |
| Postgres + Redis               | ~50-150 MiB | measured idle ~36 MiB                                         |
| bot (Node)                     | 150-300 MiB | grows with guild count and active players                     |
| worker (Node)                  | 100-200 MiB |                                                               |
| Lavalink (JVM)                 | 400-800 MiB | set `-Xmx`; CPU spikes while decoding/streaming               |
| SearXNG                        | 200-400 MiB |                                                               |
| Ollama + ~3-4B quantized model | 3-5 GiB     | CPU-only here; seconds per token range, one request at a time |
| Core stack total               | ~0.5 GiB    |                                                               |
| Everything incl. AI            | ~5-7 GiB    | tight alongside a desktop session with 6.6 GiB free           |

## G. Architectural risks and mitigations

| #   | Risk                                                      | Severity | Mitigation                                                                                      |
| --- | --------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------- |
| 1   | Music source terms/legal exposure (esp. YouTube)          | High     | provider review files; no unreviewed provider on by default; YouTube opt-in only; your decision |
| 2   | Lavalink SSRF reaching internal services                  | High     | isolated network, `http` source off, URL validator                                              |
| 3   | Cross-tenant leak via a missed scope                      | High     | scope required by signature, `NOT_FOUND`, two-tenant tests, review checklist; RLS later         |
| 4   | Reminder loss or double delivery                          | High     | Postgres source of truth, atomic claim, sweeper, concurrency test                               |
| 5   | Mass-mention abuse via reminders/AI/notes                 | Medium   | global `allowedMentions: none`                                                                  |
| 6   | Plaintext private notes                                   | Medium   | disk encryption in prod; app-level encryption decision (below)                                  |
| 7   | Lavalink/plugin breakage (YouTube blocking, plugin churn) | Medium   | provider abstraction; pinned versions; degraded-mode messaging                                  |
| 8   | Client library abandonment                                | Medium   | ports isolate it; two candidates identified                                                     |
| 9   | CPU-only AI is slow and can starve the machine            | Medium   | semaphore, timeout, off by default                                                              |
| 10  | Rate-limit/Discord API limits at scale                    | Medium   | discord.js queue, per-user limits, Redis limiter on scale                                       |
| 11  | Sharding becomes necessary at 2,500 servers               | Medium   | state keyed by guild, stateless handlers, documented path                                       |
| 12  | Free-tier hosting disappears                              | Low-Med  | self-hostable Compose stack, no cloud lock-in                                                   |
| 13  | Dependency supply chain                                   | Medium   | pins, allowlisted install scripts, audit in CI                                                  |
| 14  | Fast-moving majors (Prisma 8, TS 7, Node 26)              | Low      | ADR 0003 pins; upgrade as dedicated, tested changes                                             |
| 15  | Privacy compliance (GDPR-style erasure/export)            | Medium   | `/forget-me`, purge jobs, data inventory, retention table                                       |

## H. Phased roadmap with acceptance criteria

Each phase starts with repo inspection and a plan for your approval, ends with the completion report
(`pnpm ci` + integration tests actually run).

**Phase 1: Notes and to-dos**

- Schema + migration (reviewed, applied by you), repositories, services, commands, modals, buttons, pagination.
- Accept: two-tenant tests for every method; private note invisible to others (including via customId
  forgery); sharing to user/server works and revokes on unshare; FTS search returns scoped results; list
  paths pass a query-count assertion (≤2 queries per page); caps enforced; all replies ephemeral.

**Phase 2: Reminders**

- Accept: reminder survives bot+worker restart; Redis flush recovered by sweeper within 1 min (integration
  test); two concurrent workers produce exactly one message; closed DMs -> `FAILED` not retried forever;
  cap and range limits enforced; no pings beyond owner.

**Phase 3: Privacy and lifecycle**

- `/privacy`, `/forget-me`, guild purge, soft-delete purge, audit log, retention docs.
- Accept: after `/forget-me`, zero rows for that user in every table (test enumerates tables);
  purge jobs idempotent; audit records for share/settings changes.

**Phase 4: Music** (starts with a 1-day spike: client library choice, peer deps, node failover)

- Lavalink compose profile on an isolated network; `GuildQueue`; ports; provider registry + review files;
  commands; idle teardown; snapshots.
- Accept: two servers play different queues simultaneously with no state bleed (test + manual);
  user must be in the bot's voice channel to control; SSRF validator vectors rejected; default config enables
  no unreviewed provider; killing Lavalink yields a clean message, restart restores a queue; RAM measured
  and recorded.

**Phase 5: Search**

- Accept: works with SearXNG profile; bot starts and `/search` is hidden/disabled with provider `none`;
  timeout/circuit breaker tested; no result page is ever fetched; per-server switch default off.

**Phase 6: Local AI**

- Accept: disabled by default; one generation at a time, overflow gets "busy"; timeout aborts the HTTP
  request; no prompt/output in logs (test); no mentions in output; memory measured with the chosen model.

**Phase 7: Observability and hardening**

- Metrics, readiness checks, localhost load tests, dependency audit, backup/restore drill.
- Accept: dashboards show queue age and delivery lag; load test results recorded with baseline numbers;
  restore drill executed.

**Phase 8: Public deployment readiness**

- Dockerfiles, prod compose, CI, runbooks (`docs/operations`), sharding readiness review, verification checklist.
- Accept: fresh-host deployment from docs only; rollback rehearsed.

## Decisions needed from you

1. Notes: **global per user** (recommended) or partitioned per server?
2. Music: confirm default-enabled providers = none requiring unreviewed terms, YouTube opt-in only.
   Do you want a public hosted bot at all, or self-host only? That changes the legal posture.
3. Lavalink client: **lavalink-client** (recommended) with a spike fallback to Shoukaku?
4. Adopt the folder moves (`infrastructure/`, `tests/integration`, `docs/{architecture,decisions,setup,operations}`,
   features as folders in `core`, new `packages/integrations`)?
5. App-level encryption of note bodies in v1 (adds key management) or defer?
6. Recurring reminders in v1 or later?
7. Upgrade the project baseline to Node 26 (Active LTS) now?
