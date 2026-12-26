import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  AppError,
  MUSIC_LIMITS,
  RADIO_STATIONS,
  type Actor,
  type MusicService,
  type QueueSnapshot,
  type VoiceContext,
} from '@nexus/core';
import { EPHEMERAL, safe } from '../ui.js';
import type { Command, CommandDeps } from './types.js';

const base = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild);

const playData = base('play', 'Play a song by name or YouTube link.')
  .addStringOption((o) =>
    o
      .setName('song')
      .setDescription('Song name or YouTube link')
      .setRequired(true)
      .setMaxLength(MUSIC_LIMITS.queryMax),
  )
  .toJSON();

const radioData = base('radio', 'Play a radio station.')
  .addStringOption((o) =>
    o
      .setName('station')
      .setDescription('Station')
      .setRequired(true)
      .addChoices(...Object.entries(RADIO_STATIONS).map(([value, s]) => ({ name: s.name, value }))),
  )
  .toJSON();

const CONTROLS = {
  pause: ['Pause the music.', 'Paused.'],
  resume: ['Resume the music.', 'Resumed.'],
  skip: ['Skip the current track.', 'Skipped.'],
  stop: ['Stop and clear the queue.', 'Stopped and cleared the queue.'],
  leave: ['Leave the voice channel.', 'Left the voice channel.'],
} as const;
type Control = keyof typeof CONTROLS;
const controlNames = Object.keys(CONTROLS) as Control[];

const queueData = base('queue', 'Show what is playing and what is next.').toJSON();

export const musicData = [
  playData,
  radioData,
  ...controlNames.map((n) => base(n, CONTROLS[n][0]).toJSON()),
  queueData,
];

function voiceOf(i: ChatInputCommandInteraction): VoiceContext {
  return {
    userChannelId: i.guild?.voiceStates.cache.get(i.user.id)?.channelId ?? null,
    textChannelId: i.channelId,
  };
}

/** Fail with a clear message instead of joining silently and playing nothing. */
function checkBotPermissions(i: ChatInputCommandInteraction): void {
  const channel = i.guild?.voiceStates.cache.get(i.user.id)?.channel;
  const me = i.guild?.members.me;
  if (!channel || !me) return;
  const needed = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.Speak,
  ];
  if (!channel.permissionsFor(me).has(needed)) {
    throw new AppError(
      'FORBIDDEN',
      'I need View Channel, Connect and Speak permissions in your voice channel.',
    );
  }
}

export function queueText({ current, upcoming, paused }: QueueSnapshot): string {
  if (current === null) return 'Nothing is playing.';
  const lines = upcoming.slice(0, 10).map((t, n) => `**${n + 1}.** ${safe(t.title, 100)}`);
  if (upcoming.length > 10) lines.push(`…and ${upcoming.length - 10} more`);
  const now = `**${paused ? 'Paused' : 'Now playing'}:** ${safe(current.title, 150)}${current.isLive ? ' (live)' : ''}`;
  return [now, ...lines].join('\n');
}

export function createMusicCommands({ music }: CommandDeps): Command[] {
  const command = (
    data: Command['data'],
    run: (m: MusicService, i: ChatInputCommandInteraction, a: Actor) => Promise<string>,
  ): Command => ({
    data,
    async execute(i, actor) {
      // Discord allows 3s to acknowledge: do it before talking to the audio server.
      await i.deferReply({ flags: EPHEMERAL });
      await i.editReply({ content: await run(music, i, actor) });
    },
  });

  const added = ({ track, startsNow }: Awaited<ReturnType<MusicService['play']>>) =>
    `${startsNow ? 'Playing' : 'Added to the queue'}: **${safe(track.title, 150)}**`;

  return [
    command(playData, async (m, i, actor) => {
      checkBotPermissions(i);
      return added(await m.play(actor, voiceOf(i), i.options.getString('song', true)));
    }),
    command(radioData, async (m, i, actor) => {
      checkBotPermissions(i);
      return added(await m.radio(actor, voiceOf(i), i.options.getString('station', true)));
    }),
    ...controlNames.map((name, n) =>
      command(musicData[n + 2]!, async (m, i, actor) => {
        await m[name](actor, voiceOf(i));
        return CONTROLS[name][1];
      }),
    ),
    command(queueData, (m, _i, actor) => Promise.resolve(queueText(m.queue(actor)))),
  ];
}
