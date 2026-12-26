# ADR 0005: Reminders fire from a Postgres poller, not BullMQ delayed jobs

Status: accepted (Phase 2)

## Context

Reminders must fire at a time chosen by the user, survive restarts, and never be lost. The stack has Postgres
(durable, transactional) and Redis/BullMQ (fast, but a separate failure domain).

## Decision

Postgres is the only source of truth. The worker polls every 15 seconds and claims due rows with
`FOR UPDATE SKIP LOCKED`, sends, and records the outcome on the row. Row state (`PENDING`, `SENDING`, `nextAttemptAt`,
`attempts`, `lockedUntil`) is the queue. All time comparisons use the database clock.

## Alternatives rejected

- **One delayed BullMQ job per reminder:** two stores that can disagree; cancel must find the job; a Redis flush
  silently drops every pending reminder unless a reconciler exists, which is this design again.
- **BullMQ repeatable sweeper that does the same claim:** same behaviour, plus Redis on the critical path.

## Consequences

- Reminders keep working while Redis is down. Delivery lag is at most one poll interval.
- Safe with several worker replicas. Delivery is at-least-once: a crash between send and mark re-delivers after the
  lock expires. Discord `nonce` + `enforce_nonce` narrows the duplicate window but does not remove it.
- BullMQ remains for work that needs fan-out or per-job retry shaping (system queue; Phase 3 guild purge).
- The worker needs `DISCORD_TOKEN` (the token now lives in two processes).
