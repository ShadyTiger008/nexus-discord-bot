import { Events, GatewayDispatchEvents, type Client } from 'discord.js';
import { LavalinkManager, type Player, type Track, type UnresolvedTrack } from 'lavalink-client';
import { AppError, type MusicPlayer, type QueuedTrack, type TrackRequest } from '@nexus/core';
import type { Logger } from '@nexus/shared';
import { safe } from '../ui.js';

const IDLE_LEAVE_MS = 5 * 60_000;

const unavailable = () =>
  new AppError('UNAVAILABLE', 'Music is unavailable right now. Please try again shortly.');

const toQueued = (t: Track | UnresolvedTrack): QueuedTrack => ({
  title: t.info.title ?? 'Unknown title',
  isLive: t.info.isStream === true,
});

/** Lavalink-backed player. One lavalink-client player (and queue) per server. */
export function createLavalinkPlayer(
  client: Client,
  node: { host: string; port: number; password: string },
  log: Logger,
): MusicPlayer {
  const manager = new LavalinkManager({
    nodes: [{ id: 'local', host: node.host, port: node.port, authorization: node.password }],
    sendToShard: (guildId, payload) => client.guilds.cache.get(guildId)?.shard.send(payload),
    autoSkip: true,
    playerOptions: {
      onDisconnect: { destroyPlayer: true },
      onEmptyQueue: { destroyAfterMs: IDLE_LEAVE_MS },
    },
  });

  // Without an 'error' listener a node outage would crash the process.
  manager.nodeManager.on('error', (_n, err) => log.warn({ err }, 'lavalink node error'));
  manager.nodeManager.on('connect', () => log.info('lavalink connected'));
  // /play has already answered by the time a stream is refused, so say so in the channel.
  manager.on('trackError', (p, track) => {
    log.warn({ guildId: p.guildId }, 'track failed to play');
    const channel = p.textChannelId ? client.channels.cache.get(p.textChannelId) : undefined;
    if (!channel?.isSendable()) return;
    const title = safe(track?.info.title ?? 'that track', 150);
    void channel
      .send(`I could not play **${title}**: the source refused it. Try another song.`)
      .catch((err: unknown) => log.warn({ err }, 'could not report a failed track'));
  });

  client.on(Events.Raw, (packet: { t?: string }) => {
    if (packet.t === undefined) return;
    const voiceEvents: string[] = [
      GatewayDispatchEvents.VoiceStateUpdate,
      GatewayDispatchEvents.VoiceServerUpdate,
      GatewayDispatchEvents.ChannelDelete,
    ];
    if (!voiceEvents.includes(packet.t)) return;
    void manager
      .sendRawData(packet as Parameters<typeof manager.sendRawData>[0])
      .catch((err: unknown) => log.warn({ err }, 'voice update failed'));
  });
  client.once(Events.ClientReady, (c) => {
    void manager
      .init({ id: c.user.id, username: c.user.username })
      .catch((err: unknown) => log.error({ err }, 'lavalink init failed'));
  });

  const playerOf = (guildId: string): Player => {
    const player = manager.getPlayer(guildId);
    if (player === undefined) throw new AppError('NOT_FOUND', 'Nothing is playing.');
    return player;
  };

  async function find(player: Player, request: TrackRequest): Promise<Track> {
    const query =
      request.kind === 'search'
        ? { query: request.value, source: 'ytmsearch' as const }
        : { query: request.value };
    const result = await player.search(query, null);
    const track = result.tracks[0] as Track | undefined;
    if (result.loadType === 'error' || track === undefined) {
      throw new AppError('NOT_FOUND', 'I could not find anything playable for that.');
    }
    return track;
  }

  return {
    botChannelId: (guildId) => manager.getPlayer(guildId)?.voiceChannelId ?? null,
    queuedCount: (guildId) => manager.getPlayer(guildId)?.queue.tracks.length ?? 0,

    async enqueue(guildId, channel, request) {
      if (!manager.useable) throw unavailable();
      const existing = manager.getPlayer(guildId);
      const player =
        existing ?? manager.createPlayer({ guildId, ...channel, selfDeaf: true, volume: 100 });
      try {
        const track = await find(player, request);
        if (!player.connected) await player.connect();
        // A radio stream never ends, so anything requested after it takes its place.
        const replace = request.kind === 'radio' || player.queue.current?.info.isStream === true;
        if (replace) await player.queue.splice(0, player.queue.tracks.length);
        await player.queue.add(track);
        const idle = !player.playing && !player.paused;
        if (idle) await player.play();
        else if (replace) await player.skip();
        return { track: toQueued(track), startsNow: idle || replace };
      } catch (err) {
        // Do not sit in a voice channel after a failed first request.
        if (existing === undefined) await player.destroy();
        throw err;
      }
    },

    async pause(guildId) {
      const p = playerOf(guildId);
      if (!p.paused) await p.pause();
    },
    async resume(guildId) {
      const p = playerOf(guildId);
      if (p.paused) await p.resume();
    },
    async skip(guildId) {
      const p = playerOf(guildId);
      if (p.queue.tracks.length > 0) await p.skip();
      else await p.stopPlaying(true);
    },
    async stop(guildId) {
      await playerOf(guildId).stopPlaying(true);
    },
    async leave(guildId) {
      await playerOf(guildId).destroy();
    },
    snapshot(guildId) {
      const p = manager.getPlayer(guildId);
      return {
        current: p?.queue.current ? toQueued(p.queue.current) : null,
        upcoming: p?.queue.tracks.map(toQueued) ?? [],
        paused: p?.paused ?? false,
      };
    },
  };
}
