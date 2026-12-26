# ADR 0003: Version pins and supply-chain settings

Status: accepted (Phase 0)

- **Prisma 7.10.1** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) is pinned exactly. At install time the
  CLI `latest` was 8.0.1 but `@prisma/client` `latest` was 7.10.1; mismatched major versions are unsupported.
  Revisit when the client reaches 8.
- **TypeScript ~6.0**: `typescript-eslint` 8.77 declares support for `<6.1.0`; TS 7 is unsupported by it.
- **bullmq 6.9.1** is pinned: 6.9.2 was under 24h old and pnpm's release-age cooldown flagged it.
- **Install scripts** are allow-listed (`allowBuilds` in `pnpm-workspace.yaml`): only Prisma engines, prisma and
  esbuild may run them. `msgpackr-extract` (optional native accelerator) is denied.
- **Node >= 24**: current local runtime. Node 26 is Active LTS as of Dec 2026; upgrade is a version bump.
- `pino-pretty` was dropped from the planned dependency list: JSON logs are enough, pipe through it manually.
