import { PermissionFlagsBits, type BaseInteraction } from 'discord.js';
import type { Actor } from '@nexus/core';

/** Build the Actor only from the signed interaction payload, never from command options. */
export function actorFromInteraction(
  i: Pick<BaseInteraction, 'user' | 'guildId' | 'memberPermissions'>,
): Actor {
  return {
    userId: i.user.id,
    guildId: i.guildId,
    canManageGuild: i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false,
  };
}
