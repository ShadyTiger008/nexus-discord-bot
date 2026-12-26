import { PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { AppError, GuildService, type Actor, type GuildRepository } from '@nexus/core';
import { stubNotes, stubTodos } from '../testkit.testkit.js';
import { helpText } from './help.js';
import { buildCommands, buildComponents, commandData } from './index.js';

describe('command definitions', () => {
  it('have unique, valid names and descriptions', () => {
    const names = commandData.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of commandData) {
      expect(c.name).toMatch(/^[\p{Ll}\p{N}_-]{1,32}$/u);
      expect(c.description.length).toBeLessThanOrEqual(100);
    }
  });

  it('never require Administrator by default and are guild-only', () => {
    for (const c of commandData) {
      const perms = c.default_member_permissions;
      if (perms != null) {
        expect(BigInt(perms) & PermissionFlagsBits.Administrator).toBe(0n);
      }
      expect(c.contexts).toEqual([0]); // InteractionContextType.Guild
    }
  });

  it('component prefixes are unique and every customId prefix used by renderers is registered', () => {
    const deps = {
      guilds: new GuildService({} as GuildRepository),
      music: undefined as never,
      notes: stubNotes().asService,
      todos: stubTodos().asService,
    };
    expect([...buildComponents(deps).keys()].sort()).toEqual(['note', 'todo']);
  });

  it('every subcommand option name/description respects Discord limits', () => {
    const walk = (opts: { name: string; description: string; options?: unknown[] }[]): void => {
      for (const o of opts) {
        expect(o.name).toMatch(/^[\p{Ll}\p{N}_-]{1,32}$/u);
        expect(o.description.length).toBeGreaterThan(0);
        expect(o.description.length).toBeLessThanOrEqual(100);
        walk((o.options ?? []) as typeof opts);
      }
    };
    for (const c of commandData) walk(c.options ?? []);
  });

  it('help lists every command and subcommand and fits in one embed', () => {
    const text = helpText(commandData);
    for (const name of ['/help', '/ping', '/settings view', '/note add', '/todo list']) {
      expect(text).toContain(`\`${name}\``);
    }
    expect(text.length).toBeLessThanOrEqual(4096);
  });

  it('registry matches the static definitions', () => {
    const repo = {} as GuildRepository;
    const commands = buildCommands({
      guilds: new GuildService(repo),
      music: undefined as never,
      notes: stubNotes().asService,
      todos: stubTodos().asService,
    });
    expect([...commands.keys()].sort()).toEqual(commandData.map((c) => c.name).sort());
  });
});

const G = '444444444444444444';
const member: Actor = { userId: '555555555555555555', guildId: G, canManageGuild: false };

function setup(settings: { locale: string } | null = { locale: 'en' }) {
  const repo: GuildRepository = {
    upsertJoined: vi.fn<GuildRepository['upsertJoined']>(),
    markLeft: vi.fn<GuildRepository['markLeft']>(),
    getSettings: vi
      .fn<GuildRepository['getSettings']>()
      .mockResolvedValue(settings && { guildId: G, ...settings }),
    updateSettings: vi
      .fn<GuildRepository['updateSettings']>()
      .mockResolvedValue(settings && { guildId: G, ...settings }),
  };
  const commands = buildCommands({
    guilds: new GuildService(repo),
    music: undefined as never,
    notes: stubNotes().asService,
    todos: stubTodos().asService,
  });
  const interaction = (sub: string) =>
    ({
      options: { getSubcommand: () => sub, getString: () => 'en' },
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    }) as unknown as ChatInputCommandInteraction & {
      deferReply: ReturnType<typeof vi.fn>;
      editReply: ReturnType<typeof vi.fn>;
    };
  return { repo, settings: commands.get('settings')!, interaction };
}

describe('/settings', () => {
  it('view is ephemeral and available to any member', async () => {
    const { settings, interaction } = setup();
    const i = interaction('view');
    await settings.execute(i, member);
    expect(i.deferReply).toHaveBeenCalledWith({ flags: 64 }); // MessageFlags.Ephemeral
    const arg = i.editReply.mock.calls[0]?.[0] as { content: string };
    expect(arg.content).toContain('en');
  });

  it('set-locale is denied for non-managers and never reaches the repository', async () => {
    const { settings, interaction, repo } = setup();
    await expect(settings.execute(interaction('set-locale'), member)).rejects.toBeInstanceOf(
      AppError,
    );
    expect(repo.updateSettings).not.toHaveBeenCalled();
  });

  it('set-locale works for managers', async () => {
    const { settings, interaction, repo } = setup();
    await settings.execute(interaction('set-locale'), { ...member, canManageGuild: true });
    expect(repo.updateSettings).toHaveBeenCalledWith(G, { locale: 'en' });
  });

  it('surfaces a friendly error when the guild is not registered', async () => {
    const { settings, interaction } = setup(null);
    await expect(settings.execute(interaction('view'), member)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
