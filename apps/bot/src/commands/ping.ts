import { InteractionContextType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { Command } from './types.js';

export const pingData = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Check that Nexus is alive.')
  .setContexts(InteractionContextType.Guild)
  .toJSON();

export function createPingCommand(): Command {
  return {
    data: pingData,
    async execute(interaction) {
      const latency = Math.round(interaction.client.ws.ping);
      await interaction.reply({
        content: latency >= 0 ? `Pong! Gateway latency: ${latency} ms` : 'Pong!',
        flags: MessageFlags.Ephemeral,
      });
    },
  };
}
