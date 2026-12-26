import { Client, GatewayIntentBits } from 'discord.js';
import {
  GuildService,
  InMemoryRateLimiter,
  MusicService,
  NoteService,
  TodoService,
} from '@nexus/core';
import {
  createPrismaClient,
  PrismaGuildRepository,
  PrismaNoteRepository,
  PrismaTodoRepository,
} from '@nexus/db';
import { botEnvSchema, createLogger, loadEnv } from '@nexus/shared';
import { buildCommands, buildComponents } from './commands/index.js';
import { registerEvents } from './events.js';
import { createInteractionRouter } from './interactions.js';
import { createLavalinkPlayer } from './music/lavalink.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  const env = loadEnv(botEnvSchema, process.env);
  const log = createLogger({ level: env.LOG_LEVEL, service: 'bot' });

  // Composition root: the only place concrete implementations are wired together.
  const db = createPrismaClient(env.DATABASE_URL, env.DATABASE_CA_CERT);
  const guilds = new GuildService(new PrismaGuildRepository(db));
  const notes = new NoteService(new PrismaNoteRepository(db));
  const todos = new TodoService(new PrismaTodoRepository(db));
  // Non-privileged intents only. Voice states say which voice channel a member is in.
  // allowedMentions none: stored text (notes, to-dos) can never ping anyone.
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    allowedMentions: { parse: [] },
  });
  const music = new MusicService(
    createLavalinkPlayer(
      client,
      { host: env.LAVALINK_HOST, port: env.LAVALINK_PORT, password: env.LAVALINK_PASSWORD },
      log,
    ),
  );
  const deps = { guilds, music, notes, todos };
  const route = createInteractionRouter({
    commands: buildCommands(deps),
    components: buildComponents(deps),
    limiter: new InMemoryRateLimiter(env.COMMAND_RATE_LIMIT, env.COMMAND_RATE_WINDOW_MS),
    lightLimiter: new InMemoryRateLimiter(env.LIGHT_RATE_LIMIT, env.COMMAND_RATE_WINDOW_MS),
    log,
  });

  registerEvents(client, { guilds, route, log });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      log.error('shutdown timed out, forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    try {
      await client.destroy();
      await db.$disconnect();
      log.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGINT', (s) => void shutdown(s));
  process.on('SIGTERM', (s) => void shutdown(s));
  process.on('unhandledRejection', (err) => {
    log.fatal({ err }, 'unhandled rejection');
    void shutdown('unhandledRejection');
  });

  await client.login(env.DISCORD_TOKEN);
}

main().catch((err: unknown) => {
  // Logger may not exist yet (bad env). Config errors never contain secret values.
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
