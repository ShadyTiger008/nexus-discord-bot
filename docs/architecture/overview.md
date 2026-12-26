# Architecture

```
Discord gateway ─> apps/bot ──────────────┐
                    (commands, events,    ├─> packages/core  (services, ports, authz, errors)
                     interaction handler) │        ^
Redis/BullMQ ───> apps/worker ────────────┤        │ implements ports
                    (processors, /healthz)└─> packages/db    (Prisma repositories, client)
                          shared: packages/shared (zod env config, pino logger, test guards)
```

## Layers

- **core**: business rules. Services take an `Actor { userId, guildId, canManageGuild }` and enforce
  authorization themselves. Persistence is behind port interfaces (`GuildRepository`). Expected failures are
  `AppError` (safe `userMessage`); everything else is a bug and is logged with a reference id.
- **db**: Prisma 7 with the `pg` driver adapter. Repositories validate the tenant key before any query.
- **bot**: discord.js adapter. `Command { data, execute(interaction, actor) }`; one file per command; a single
  interaction handler does lookup, per-user rate limiting, actor construction, and error mapping.
- **Features in core**: `core/src/notes` and `core/src/todos` each hold types, a repository port and a service.
  List/search methods return keyset `Page`s; services validate input with Zod and reject malformed ids as `NOT_FOUND`.
- **Interaction router** (`apps/bot/src/interactions.ts`): one router for slash commands, autocomplete, buttons,
  selects and modals. Components use `customId = <prefix>:<action>:<id...>`; handlers re-authorize through the
  service on every click, so a stale or forged customId can only produce `NOT_FOUND`.
- **worker**: BullMQ worker on the `system` queue plus an HTTP `/healthz`. Real features add queues here.
- **Composition root**: `index.ts` of each app wires concrete classes by hand (no DI container).

## Tenancy

- `Guild.id` is the Discord snowflake. Guild-owned rows carry `guildId`; user-owned rows carry `userId`.
- The service derives scope from the `Actor`; callers cannot pass a different guild.
- User-owned records return `NOT_FOUND` (not `FORBIDDEN`) to non-owners, so existence is not leaked.
- Jobs carry `JobContext` and re-validate it.

## Failure behaviour

- Env invalid: process exits 1 with variable names (never values).
- Event handlers cannot reject; errors are logged. Error replies that fail to send are logged.
- Shutdown: bot destroys the client then disconnects Prisma; worker drains in-flight jobs, then Redis, then Prisma.
  Both force-exit after a timeout.
- Rate limiter is per-process in memory with a hard key cap. It must move to Redis before sharding/replicas.

## Known scale limits

- No sharding. Music state (later phase) will be the hard part.
- `guildCreate` fires per guild at startup, one small transaction each; fine for thousands, revisit beyond.
