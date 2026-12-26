import { Events, type Client } from 'discord.js';
import type { GuildService } from '@nexus/core';
import type { Logger } from '@nexus/shared';
import type { createInteractionRouter } from './interactions.js';

export interface EventDeps {
  guilds: GuildService;
  route: ReturnType<typeof createInteractionRouter>;
  log: Logger;
}

export function registerEvents(client: Client, { guilds, route, log }: EventDeps): void {
  // Event handlers must never reject: an unhandled rejection would crash the process.
  const safe =
    <A extends unknown[]>(name: string, fn: (...args: A) => Promise<void>) =>
    (...args: A): void => {
      fn(...args).catch((err: unknown) => log.error({ err, event: name }, 'event handler failed'));
    };

  client.once(
    Events.ClientReady,
    safe('ready', async (c) => {
      log.info({ user: c.user.tag, guilds: c.guilds.cache.size }, 'bot ready');
      // GuildCreate does not fire for guilds joined before this start, so register them here.
      for (const id of c.guilds.cache.keys()) {
        try {
          await guilds.onGuildJoined(id);
        } catch (err) {
          log.error({ err, guildId: id }, 'guild registration failed');
        }
      }
    }),
  );

  client.on(
    Events.InteractionCreate,
    safe('interactionCreate', (interaction) => route(interaction)),
  );

  // Joins while running. Startup registration happens in the ready handler.
  client.on(
    Events.GuildCreate,
    safe('guildCreate', async (guild) => {
      await guilds.onGuildJoined(guild.id);
      log.info({ guildId: guild.id }, 'guild registered');
    }),
  );

  client.on(
    Events.GuildDelete,
    safe('guildDelete', async (guild) => {
      // `available === false` means an outage, not a removal.
      if (!guild.available) return;
      await guilds.onGuildLeft(guild.id);
      log.info({ guildId: guild.id }, 'guild left');
    }),
  );

  client.on(Events.Error, (err) => log.error({ err }, 'discord client error'));
  client.on(Events.Warn, (msg) => log.warn({ msg }, 'discord client warning'));
}
