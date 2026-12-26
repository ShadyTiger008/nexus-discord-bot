# ADR 0001: Layered pnpm monorepo, no DI container

Status: accepted (Phase 0)

Context: Business logic must be independent of Discord, and testable without Discord, DB, or Redis.

Decision: `core` (domain/services/ports) has no framework imports. `db` implements ports. Apps are thin
adapters with a hand-written composition root. Four packages only; a new package needs a real boundary.
Workspace packages export a `source` condition (TS) for dev/test/typecheck and `dist` for runtime.

Consequences: services are unit-tested with fakes; swapping Prisma or adding a second transport (HTTP, worker)
does not touch core. Cost: a little port/adapter boilerplate per feature.
