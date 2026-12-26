import {
  type GuildRepository,
  type GuildSettings,
  type GuildSettingsPatch,
  type Snowflake,
} from '@nexus/core';
import { scope } from './scope.js';
import { Prisma } from './generated/client.js';
import type { PrismaClient } from './client.js';

const RECORD_NOT_FOUND = 'P2025';

export class PrismaGuildRepository implements GuildRepository {
  constructor(private readonly db: PrismaClient) {}

  async upsertJoined(guildId: Snowflake): Promise<void> {
    const id = scope(guildId);
    // One transaction: a Guild never exists without its settings row.
    await this.db.$transaction([
      this.db.guild.upsert({
        where: { id },
        create: { id },
        update: { leftAt: null },
        select: { id: true },
      }),
      this.db.guildSettings.upsert({
        where: { guildId: id },
        create: { guildId: id },
        update: {},
        select: { guildId: true },
      }),
    ]);
  }

  async markLeft(guildId: Snowflake): Promise<void> {
    const id = scope(guildId);
    await this.db.guild.updateMany({
      where: { id, leftAt: null },
      data: { leftAt: new Date() },
    });
  }

  async getSettings(guildId: Snowflake): Promise<GuildSettings | null> {
    const id = scope(guildId);
    return this.db.guildSettings.findUnique({
      where: { guildId: id },
      select: { guildId: true, locale: true },
    });
  }

  async updateSettings(
    guildId: Snowflake,
    patch: GuildSettingsPatch,
  ): Promise<GuildSettings | null> {
    const id = scope(guildId);
    try {
      return await this.db.guildSettings.update({
        where: { guildId: id },
        data: patch,
        select: { guildId: true, locale: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === RECORD_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  }
}
