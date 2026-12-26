import { InteractionContextType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { SUPPORTED_LOCALES, type GuildSettings } from '@nexus/core';
import type { Command, CommandDeps } from './types.js';

// No default member permission: everyone may `view`; `set-locale` is enforced in GuildService.
export const settingsData = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('View or change this server’s Nexus settings.')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('view').setDescription('Show current settings.'))
  .addSubcommand((s) =>
    s
      .setName('set-locale')
      .setDescription('Set the language (requires Manage Server).')
      .addStringOption((o) =>
        o
          .setName('locale')
          .setDescription('Language')
          .setRequired(true)
          .addChoices(...SUPPORTED_LOCALES.map((l) => ({ name: l, value: l }))),
      ),
  )
  .toJSON();

function render(s: GuildSettings): string {
  return `**Server settings**\nLanguage: \`${s.locale}\``;
}

export function createSettingsCommand({ guilds }: CommandDeps): Command {
  return {
    data: settingsData,
    async execute(interaction, actor) {
      const sub = interaction.options.getSubcommand();
      // Discord allows 3s to acknowledge: do it before any database work.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const settings =
        sub === 'set-locale'
          ? await guilds.updateSettings(actor, {
              locale: interaction.options.getString('locale', true),
            })
          : await guilds.getSettings(actor);
      await interaction.editReply({ content: render(settings) });
    },
  };
}
