import { describe, expect, it, vi } from 'vitest';
import { MUSIC_LIMITS, MusicService, parseTrackRequest } from './service.js';

const G = '222222222222222222';
const actor = { userId: '111111111111111111', guildId: G, canManageGuild: false };
const voice = { userChannelId: '333333333333333333', textChannelId: '444444444444444444' };

function setup(botChannel: string | null = null, queued = 0) {
  const player = {
    botChannelId: vi.fn(() => botChannel),
    queuedCount: vi.fn(() => queued),
    enqueue: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    skip: vi.fn(),
    stop: vi.fn(),
    leave: vi.fn(),
    snapshot: vi.fn(),
  };
  return { player, music: new MusicService(player) };
}

describe('parseTrackRequest', () => {
  it('treats words as a search and keeps YouTube links', () => {
    expect(parseTrackRequest(' daft punk ')).toEqual({ kind: 'search', value: 'daft punk' });
    expect(parseTrackRequest('https://youtu.be/abc').kind).toBe('link');
  });

  it.each([
    '',
    'http://youtube.com/watch?v=1',
    'https://localhost/x',
    'https://169.254.169.254/latest',
    'https://youtube.com.evil.example/x',
    'https://youtube.com:8080/x',
    'file:///etc/passwd',
  ])('refuses %s', (q) => {
    expect(() => parseTrackRequest(q)).toThrow();
  });
});

describe('MusicService', () => {
  it('needs the caller in a voice channel, and in the bot’s one', async () => {
    const a = setup();
    await expect(a.music.play(actor, { ...voice, userChannelId: null }, 'x')).rejects.toThrow(
      /Join a voice channel/,
    );
    const b = setup('999999999999999999');
    await expect(b.music.play(actor, voice, 'x')).rejects.toThrow(/another voice channel/);
    await expect(b.music.skip(actor, voice)).rejects.toThrow(/another voice channel/);
    expect(b.player.enqueue).not.toHaveBeenCalled();
    expect(b.player.skip).not.toHaveBeenCalled();
  });

  it('controls need something playing; DMs are refused', async () => {
    const { music } = setup();
    await expect(music.stop(actor, voice)).rejects.toThrow(/Nothing is playing/);
    await expect(music.play({ ...actor, guildId: null }, voice, 'x')).rejects.toThrow(/server/);
  });

  it('caps the queue and only plays listed radio stations', async () => {
    const full = setup(null, MUSIC_LIMITS.maxQueued);
    await expect(full.music.play(actor, voice, 'x')).rejects.toThrow(/full/);
    const { music, player } = setup();
    await expect(music.radio(actor, voice, 'http://evil')).rejects.toThrow(/Unknown/);
    await music.radio(actor, voice, 'main');
    expect(player.enqueue).toHaveBeenCalledWith(
      G,
      { voiceChannelId: voice.userChannelId, textChannelId: voice.textChannelId },
      { kind: 'radio', value: 'https://stream.radioparadise.com/mp3-128' },
    );
  });
});
