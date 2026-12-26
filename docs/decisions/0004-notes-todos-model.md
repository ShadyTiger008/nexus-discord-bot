# ADR 0004: Notes and to-dos data model

Status: accepted (Phase 1)

- **Notes are global per user**, not per server. The owner sees them everywhere (replies are ephemeral).
  A "server share" targets the server the owner is acting in and only works while the viewer acts in it.
- **Hard delete.** No trash or undo: simpler schema, no purge job, better privacy. Shares cascade.
- **Not-found over forbidden.** Records the actor cannot see answer `NOT_FOUND`, also for malformed ids.
  `FORBIDDEN` is used only for records the actor can already see (view-only editing, non-owner delete).
- **To-do caps count stored rows** (1,000 personal, 500 per server) so storage is bounded without a reopen race.
- **Server to-dos:** any member creates/completes; the creator or Manage Server deletes. A configurable
  manager role is deferred until needed (it would add role ids to the `Actor`).
- **Search** uses Postgres full-text with the `simple` configuration (no language assumptions).
- **Plaintext storage**; application-level encryption is deferred.
- **Forward-only pagination** (Next / First page): keyset cursors, no offsets.
