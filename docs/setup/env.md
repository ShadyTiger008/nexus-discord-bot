# Environment variables

Validated at startup by Zod (`packages/shared/src/config.ts`). `FOO=` (empty) counts as unset.
Errors list variable names, never values. Never commit `.env`.

| Variable                              | App                     | Default                                  | Notes                                                      |
| ------------------------------------- | ----------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `NODE_ENV`                            | all                     | `development`                            | `development` \| `test` \| `production`                    |
| `LOG_LEVEL`                           | all                     | `info`                                   | pino level                                                 |
| `DATABASE_URL`                        | bot, worker, prisma CLI | required                                 | Postgres URL. Confirm host/port/db before migrating.       |
| `DATABASE_CA_CERT`                    | bot, worker, prisma CLI | unset                                    | Absolute path to the server CA file. Required for Supabase |
| `LAVALINK_HOST` / `PORT` / `PASSWORD` | bot                     | `localhost` / `2333` / `youshallnotpass` | Music server                                               |
| `REDIS_URL`                           | bot, worker             | required                                 | Redis URL                                                  |
| `DISCORD_TOKEN`                       | bot, deploy-commands    | required                                 | Secret. Redacted from logs.                                |
| `DISCORD_CLIENT_ID`                   | bot, deploy-commands    | required                                 | Application id                                             |
| `DISCORD_DEV_GUILD_ID`                | deploy-commands         | unset                                    | Register commands to one guild (instant)                   |
| `COMMAND_RATE_LIMIT`                  | bot                     | `5`                                      | Commands and modal submits per user per window (1-100)     |
| `LIGHT_RATE_LIMIT`                    | bot                     | `30`                                     | Autocomplete, buttons, selects per user per window (1-500) |
| `COMMAND_RATE_WINDOW_MS`              | bot                     | `10000`                                  | Window length (1000-600000)                                |
| `WORKER_CONCURRENCY`                  | worker                  | `5`                                      | 1-50                                                       |
| `HEALTH_PORT`                         | worker                  | `8080`                                   | `GET /healthz`                                             |
| `POSTGRES_PASSWORD`                   | docker compose          | required                                 | Compose refuses to start without it                        |
| `TEST_DATABASE_URL`                   | `test:int`              | required for int tests                   | Must be localhost and DB name ending `_test`               |
| `TEST_REDIS_URL`                      | `test:int`              | required for int tests                   | Must be localhost, db index `/15`                          |
