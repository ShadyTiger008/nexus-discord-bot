-- CreateEnum
CREATE TYPE "ReminderTarget" AS ENUM ('DM', 'CHANNEL');
-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');
-- CreateTable
CREATE TABLE "Reminder" (
    "id" UUID NOT NULL,
    "userId" VARCHAR(20) NOT NULL,
    "target" "ReminderTarget" NOT NULL,
    "guildId" VARCHAR(20),
    "channelId" VARCHAR(20),
    "message" VARCHAR(500) NOT NULL,
    "fireAt" TIMESTAMPTZ(3) NOT NULL,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "failureCode" VARCHAR(40),
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id"),
    -- HAND-ADDED CHECKs (not representable in schema.prisma)
    CONSTRAINT "Reminder_message_not_blank" CHECK (char_length(btrim("message")) >= 1),
    CONSTRAINT "Reminder_target_consistent" CHECK (
        ("target" = 'CHANNEL' AND "guildId" IS NOT NULL AND "channelId" IS NOT NULL) OR
        ("target" = 'DM' AND "guildId" IS NULL AND "channelId" IS NULL)
    ),
    CONSTRAINT "Reminder_attempts_non_negative" CHECK ("attempts" >= 0),
    CONSTRAINT "Reminder_lock_iff_sending" CHECK (("status" = 'SENDING') = ("lockedUntil" IS NOT NULL))
);
-- CreateTable
CREATE TABLE "UserSettings" (
    "userId" VARCHAR(20) NOT NULL,
    "timezone" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserSettings_pkey" PRIMARY KEY ("userId")
);
-- CreateIndex
CREATE INDEX "Reminder_status_nextAttemptAt_idx" ON "Reminder"("status", "nextAttemptAt");
-- CreateIndex
CREATE INDEX "Reminder_userId_status_fireAt_id_idx" ON "Reminder"("userId", "status", "fireAt", "id");
