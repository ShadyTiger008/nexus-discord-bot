import { requireGuild, type Actor } from '../actor.js';
import { AppError } from '../errors.js';
import type { Snowflake } from '../snowflake.js';

export const MUSIC_LIMITS = { queryMax: 200, maxQueued: 100 } as const;

export const RADIO_STATIONS = {
  main: { name: 'Radio Paradise: Main Mix', url: 'https://stream.radioparadise.com/mp3-128' },
  mellow: { name: 'Radio Paradise: Mellow', url: 'https://stream.radioparadise.com/mellow-128' },
  rock: { name: 'Radio Paradise: Rock', url: 'https://stream.radioparadise.com/rock-128' },
} as const;
export type StationId = keyof typeof RADIO_STATIONS;

export type TrackRequest =
  | { readonly kind: 'search' | 'link'; readonly value: string }
  | { readonly kind: 'radio'; readonly value: string };

export interface QueuedTrack {
  readonly title: string;
  readonly isLive: boolean;
}

export interface QueueSnapshot {
  readonly current: QueuedTrack | null;
  readonly upcoming: readonly QueuedTrack[];
  readonly paused: boolean;
}

/** Where the caller is, read from the gateway by the adapter. Never from command options. */
export interface VoiceContext {
  readonly userChannelId: Snowflake | null;
  readonly textChannelId: Snowflake;
}

/** Implemented by the Discord/Lavalink adapter. Every method is scoped to one server. */
export interface MusicPlayer {
  botChannelId(guildId: Snowflake): string | null;
  queuedCount(guildId: Snowflake): number;
  /** Joins if needed. A live stream already playing is replaced; otherwise the track is queued. */
  enqueue(
    guildId: Snowflake,
    channel: { voiceChannelId: Snowflake; textChannelId: Snowflake },
    request: TrackRequest,
  ): Promise<{ track: QueuedTrack; startsNow: boolean }>;
  pause(guildId: Snowflake): Promise<void>;
  resume(guildId: Snowflake): Promise<void>;
  skip(guildId: Snowflake): Promise<void>;
  stop(guildId: Snowflake): Promise<void>;
  leave(guildId: Snowflake): Promise<void>;
  snapshot(guildId: Snowflake): QueueSnapshot;
}

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'music.youtube.com', 'youtu.be']);

/**
 * The audio server can fetch any URL, so only YouTube links are passed through as links. Any other
 * URL is refused; everything else is a search.
 */
export function parseTrackRequest(input: string): TrackRequest {
  const value = input.trim();
  if (value.length === 0 || value.length > MUSIC_LIMITS.queryMax) {
    throw new AppError('VALIDATION', 'Give a song name or a YouTube link.');
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return { kind: 'search', value };
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== 'https:' || !YOUTUBE_HOSTS.has(url.hostname) || url.port !== '') {
    throw new AppError('VALIDATION', 'Only https YouTube links are supported.');
  }
  return { kind: 'link', value: url.toString() };
}

export class MusicService {
  constructor(private readonly player: MusicPlayer) {}

  async play(actor: Actor, voice: VoiceContext, query: string) {
    return await this.add(actor, voice, parseTrackRequest(query));
  }

  async radio(actor: Actor, voice: VoiceContext, station: string) {
    if (!Object.hasOwn(RADIO_STATIONS, station)) {
      throw new AppError('VALIDATION', 'Unknown radio station.');
    }
    const { url } = RADIO_STATIONS[station as StationId];
    return await this.add(actor, voice, { kind: 'radio', value: url });
  }

  async pause(actor: Actor, voice: VoiceContext): Promise<void> {
    await this.player.pause(this.requireListener(actor, voice));
  }

  async resume(actor: Actor, voice: VoiceContext): Promise<void> {
    await this.player.resume(this.requireListener(actor, voice));
  }

  async skip(actor: Actor, voice: VoiceContext): Promise<void> {
    await this.player.skip(this.requireListener(actor, voice));
  }

  async stop(actor: Actor, voice: VoiceContext): Promise<void> {
    await this.player.stop(this.requireListener(actor, voice));
  }

  async leave(actor: Actor, voice: VoiceContext): Promise<void> {
    await this.player.leave(this.requireListener(actor, voice));
  }

  /** Any member may look at their own server's queue. */
  queue(actor: Actor): QueueSnapshot {
    return this.player.snapshot(requireGuild(actor));
  }

  private async add(actor: Actor, voice: VoiceContext, request: TrackRequest) {
    const guildId = requireGuild(actor);
    const voiceChannelId = this.requireSameChannel(guildId, voice);
    if (this.player.queuedCount(guildId) >= MUSIC_LIMITS.maxQueued) {
      throw new AppError('VALIDATION', `The queue is full (${MUSIC_LIMITS.maxQueued} tracks).`);
    }
    return await this.player.enqueue(
      guildId,
      { voiceChannelId, textChannelId: voice.textChannelId },
      request,
    );
  }

  /** In a voice channel, and in the bot's one if the bot is already in one. */
  private requireSameChannel(guildId: Snowflake, voice: VoiceContext): Snowflake {
    if (voice.userChannelId === null) {
      throw new AppError('FORBIDDEN', 'Join a voice channel first.');
    }
    const botChannel = this.player.botChannelId(guildId);
    if (botChannel !== null && botChannel !== voice.userChannelId) {
      throw new AppError('FORBIDDEN', 'I am already playing in another voice channel.');
    }
    return voice.userChannelId;
  }

  /** For controls: the bot must be connected, and the caller with it. */
  private requireListener(actor: Actor, voice: VoiceContext): Snowflake {
    const guildId = requireGuild(actor);
    if (this.player.botChannelId(guildId) === null) {
      throw new AppError('NOT_FOUND', 'Nothing is playing.');
    }
    this.requireSameChannel(guildId, voice);
    return guildId;
  }
}
