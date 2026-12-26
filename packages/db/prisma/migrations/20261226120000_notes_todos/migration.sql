-- CreateEnum
CREATE TYPE "NoteVisibility" AS ENUM ('PRIVATE', 'SHARED');
-- CreateEnum
CREATE TYPE "ShareTargetType" AS ENUM ('USER', 'GUILD');
-- CreateEnum
CREATE TYPE "SharePermission" AS ENUM ('VIEW', 'EDIT');
-- CreateEnum
CREATE TYPE "TodoScope" AS ENUM ('PERSONAL', 'GUILD');
-- CreateEnum
CREATE TYPE "TodoStatus" AS ENUM ('OPEN', 'DONE');
-- CreateTable
CREATE TABLE "Note" (
    "id" UUID NOT NULL,
    "ownerUserId" VARCHAR(20) NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" "NoteVisibility" NOT NULL DEFAULT 'PRIVATE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- HAND-EDITED: generated full-text column (Prisma cannot model generation expressions).
    -- 'simple' config: no language-specific stemming or stop-words; works for any user language.
    "searchVector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple'::regconfig, coalesce("title", '')), 'A') ||
        setweight(to_tsvector('simple'::regconfig, coalesce("body", '')), 'B')
    ) STORED,
    CONSTRAINT "Note_pkey" PRIMARY KEY ("id"),
    -- HAND-ADDED CHECKs (not representable in schema.prisma)
    CONSTRAINT "Note_title_not_blank" CHECK (char_length(btrim("title")) >= 1),
    CONSTRAINT "Note_body_max_len" CHECK (char_length("body") <= 4000)
);
-- CreateTable
CREATE TABLE "NoteShare" (
    "noteId" UUID NOT NULL,
    "targetType" "ShareTargetType" NOT NULL,
    "targetId" VARCHAR(20) NOT NULL,
    "permission" "SharePermission" NOT NULL DEFAULT 'VIEW',
    "grantedBy" VARCHAR(20) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NoteShare_pkey" PRIMARY KEY ("noteId","targetType","targetId")
);
-- CreateTable
CREATE TABLE "Todo" (
    "id" UUID NOT NULL,
    "scope" "TodoScope" NOT NULL,
    "ownerUserId" VARCHAR(20) NOT NULL,
    "guildId" VARCHAR(20),
    "title" VARCHAR(200) NOT NULL,
    "details" TEXT,
    "status" "TodoStatus" NOT NULL DEFAULT 'OPEN',
    "dueAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Todo_pkey" PRIMARY KEY ("id"),
    -- HAND-ADDED CHECKs (not representable in schema.prisma)
    CONSTRAINT "Todo_scope_guild_consistent" CHECK (("scope" = 'GUILD') = ("guildId" IS NOT NULL)),
    CONSTRAINT "Todo_title_not_blank" CHECK (char_length(btrim("title")) >= 1),
    CONSTRAINT "Todo_details_max_len" CHECK ("details" IS NULL OR char_length("details") <= 1000)
);
-- CreateIndex
CREATE INDEX "Note_ownerUserId_updatedAt_id_idx" ON "Note"("ownerUserId", "updatedAt" DESC, "id" DESC);
-- CreateIndex
CREATE INDEX "Note_searchVector_idx" ON "Note" USING GIN ("searchVector");
-- CreateIndex
CREATE INDEX "NoteShare_targetType_targetId_noteId_idx" ON "NoteShare"("targetType", "targetId", "noteId");
-- CreateIndex
CREATE INDEX "Todo_ownerUserId_status_id_idx" ON "Todo"("ownerUserId", "status", "id");
-- CreateIndex
CREATE INDEX "Todo_guildId_status_id_idx" ON "Todo"("guildId", "status", "id");
-- AddForeignKey
ALTER TABLE "NoteShare" ADD CONSTRAINT "NoteShare_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;
