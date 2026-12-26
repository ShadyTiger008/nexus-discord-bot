import { Events, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { GuildService } from '@nexus/core';
import { registerEvents } from './events.js';
import { capturingLog } from './testkit.testkit.js';

describe('ready event', () => {
  it('registers every already-joined guild, continuing past a failure', async () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const client = {
      once: (e: string, fn: (...args: unknown[]) => void) => handlers.set(e, fn),
      on: (e: string, fn: (...args: unknown[]) => void) => handlers.set(e, fn),
    };
    const onGuildJoined = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue(1);
    const { log, lines } = capturingLog();
    registerEvents(client as unknown as Client, {
      guilds: { onGuildJoined } as unknown as GuildService,
      route: vi.fn(),
      log,
    });

    handlers.get(Events.ClientReady)?.({
      user: { tag: 'nexus' },
      guilds: {
        cache: new Map([
          ['1', {}],
          ['2', {}],
        ]),
      },
    });

    await vi.waitFor(() => expect(onGuildJoined).toHaveBeenCalledTimes(2));
    expect(lines.join('')).toContain('guild registration failed');
  });
});
