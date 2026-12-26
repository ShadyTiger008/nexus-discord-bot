# Deployment

Phase 0 ships no Dockerfile or hosting recipe. Requirements for any deployment:

1. Node >= 24. Node 26 became Active LTS in Oct 2026; move `engines`/`.nvmrc` when ready.
2. `pnpm ci` passes, then `pnpm build`. Run `node apps/bot/dist/index.js` and `node apps/worker/dist/index.js`
   with env vars set by the platform (no `.env` file in production).
3. Apply migrations as a separate reviewed step: `pnpm db:migrate:deploy` against the target DB, before the
   new code starts. Prefer backward-compatible migrations.
4. Run `pnpm deploy-commands` when command definitions change.
5. Redis must use `maxmemory-policy noeviction` (BullMQ).
6. Run exactly one bot process until sharding is designed. Workers may scale horizontally.
7. Health: worker `GET /healthz` (200/503). SIGTERM triggers graceful shutdown (bot 10s, worker 30s).

Nothing here is a statement about the legal status of any third-party service. Music sources get a terms
review in the music phase.
