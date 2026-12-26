import { z } from 'zod';
import { requireGuild, requireManageGuild, type Actor } from './actor.js';
import { AppError } from './errors.js';
import { snowflakeSchema, type Snowflake } from './snowflake.js';

export const SUPPORTED_LOCALES = ['en'] as const;
export const guildSettingsPatchSchema = z.object({
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});
export type GuildSettingsPatch = z.infer<typeof guildSettingsPatchSchema>;

export interface GuildSettings {
  readonly guildId: Snowflake;
  readonly locale: string;
}

/**
 * Persistence port. Every method takes the tenant key explicitly; there is no "all guilds" read.
 * Implemented in @nexus/db.
 */
export interface GuildRepository {
  /** Insert the guild + default settings, or clear `leftAt` if it re-joined. Idempotent. */
  upsertJoined(guildId: Snowflake): Promise<void>;
  /** No-op if the guild is unknown. */
  markLeft(guildId: Snowflake): Promise<void>;
  getSettings(guildId: Snowflake): Promise<GuildSettings | null>;
  /** Returns null if the guild is unknown. */
  updateSettings(guildId: Snowflake, patch: GuildSettingsPatch): Promise<GuildSettings | null>;
}

export class GuildService {
  constructor(private readonly repo: GuildRepository) {}

  /** System-originated (gateway events). Not actor-scoped: no user is involved. */
  async onGuildJoined(guildId: string): Promise<void> {
    await this.repo.upsertJoined(snowflakeSchema.parse(guildId));
  }

  async onGuildLeft(guildId: string): Promise<void> {
    await this.repo.markLeft(snowflakeSchema.parse(guildId));
  }

  /** Any member may read their own guild's settings. */
  async getSettings(actor: Actor): Promise<GuildSettings> {
    const guildId = requireGuild(actor);
    const settings = await this.repo.getSettings(guildId);
    if (settings === null) throw notRegistered();
    return settings;
  }

  async updateSettings(actor: Actor, input: unknown): Promise<GuildSettings> {
    const guildId = requireManageGuild(actor);
    const parsed = guildSettingsPatchSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Invalid settings value.');
    const updated = await this.repo.updateSettings(guildId, parsed.data);
    if (updated === null) throw notRegistered();
    return updated;
  }
}

function notRegistered(): AppError {
  return new AppError('NOT_FOUND', 'This server is not set up yet. Try again in a moment.');
}
