import { z } from 'zod';
import { AppError } from './errors.js';
import { snowflakeSchema, type Snowflake } from './snowflake.js';

/**
 * Who is performing an action and where. Built by the transport adapter (Discord, worker)
 * from authenticated data (interaction payload / job context), never from user-typed input.
 * `guildId` is null in DMs. `canManageGuild` is the adapter's reading of Discord permissions.
 */
export interface Actor {
  readonly userId: Snowflake;
  readonly guildId: Snowflake | null;
  readonly canManageGuild: boolean;
}

/** Who is looking, and in which server (null in DMs). Derived from the Actor only. */
export interface Viewer {
  readonly userId: Snowflake;
  readonly guildId: Snowflake | null;
}

export function viewerOf(actor: Actor): Viewer {
  return { userId: actor.userId, guildId: actor.guildId };
}

/** Return the actor's guild or fail. Use at the top of every guild-scoped service method. */
export function requireGuild(actor: Actor): Snowflake {
  if (actor.guildId === null) {
    throw new AppError('FORBIDDEN', 'This action can only be used inside a server.');
  }
  return actor.guildId;
}

export function requireManageGuild(actor: Actor): Snowflake {
  const guildId = requireGuild(actor);
  if (!actor.canManageGuild) {
    throw new AppError('FORBIDDEN', 'You need the Manage Server permission to do this.');
  }
  return guildId;
}

/** A user-owned record may only be touched by its owner. */
export function requireOwner(actor: Actor, ownerUserId: Snowflake): void {
  if (actor.userId !== ownerUserId) {
    // NOT_FOUND, not FORBIDDEN: do not confirm that another user's record exists.
    throw new AppError('NOT_FOUND', 'That item was not found.');
  }
}

/**
 * Tenant context carried by background jobs. Producers copy it from the Actor;
 * processors re-validate it and rebuild scope from it. Never trust a bare job payload.
 */
export const jobContextSchema = z.object({
  userId: snowflakeSchema,
  guildId: snowflakeSchema.nullable(),
});
export type JobContext = z.infer<typeof jobContextSchema>;
