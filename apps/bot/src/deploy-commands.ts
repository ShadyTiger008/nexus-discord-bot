import { REST, Routes } from 'discord.js';
import { botEnvSchema, createLogger, loadEnv } from '@nexus/shared';
import { commandData } from './commands/index.js';

// Explicit, manual step. Not run on start or build. Needs no database.
const env = loadEnv(
  botEnvSchema.pick({
    NODE_ENV: true,
    LOG_LEVEL: true,
    DISCORD_TOKEN: true,
    DISCORD_CLIENT_ID: true,
    DISCORD_DEV_GUILD_ID: true,
  }),
  process.env,
);
const log = createLogger({ level: env.LOG_LEVEL, service: 'deploy-commands' });
const rest = new REST({ version: '10' }).setToken(env.DISCORD_TOKEN);

const route =
  env.DISCORD_DEV_GUILD_ID === undefined
    ? Routes.applicationCommands(env.DISCORD_CLIENT_ID)
    : Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_DEV_GUILD_ID);

try {
  await rest.put(route, { body: commandData });
  log.info(
    { count: commandData.length, scope: env.DISCORD_DEV_GUILD_ID ? 'guild' : 'global' },
    'commands registered',
  );
} catch (err) {
  log.error({ err }, 'command registration failed');
  process.exit(1);
}
