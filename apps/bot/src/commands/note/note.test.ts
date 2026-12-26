import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';
import { describe, expect, it } from 'vitest';
import { AppError, type NoteSummary, type NoteView } from '@nexus/core';
import { fakeInteraction, fields, IDS, options, stubNotes } from '../../testkit.testkit.js';
import { createNoteComponents } from './components.js';
import { createNoteCommand } from './command.js';
import { decodeCursor, encodeCursor, listReply, noteReply } from './render.js';

const actor = { userId: IDS.user, guildId: IDS.guild, canManageGuild: false };
const deps = () => {
  const notes = stubNotes();
  return {
    notes,
    deps: {
      notes: notes.asService,
      todos: undefined as never,
      music: undefined as never,
      guilds: undefined as never,
    },
  };
};
const asCmd = (i: unknown) => i as ChatInputCommandInteraction;
const asBtn = (i: unknown) => i as ButtonInteraction;
const asSel = (i: unknown) => i as StringSelectMenuInteraction;
const asModal = (i: unknown) => i as ModalSubmitInteraction;
const asAuto = (i: unknown) => i as AutocompleteInteraction;

const view = (
  over: Partial<NoteView['note']> = {},
  access: NoteView['access'] = 'OWNER',
): NoteView => ({
  access,
  note: {
    id: IDS.note,
    ownerUserId: IDS.user,
    title: 'T',
    body: 'B',
    visibility: 'PRIVATE',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  },
});
const cmd = (sub: string, values: Parameters<typeof options>[1] = {}) =>
  fakeInteraction('command', { options: options(sub, values) });

describe('/note command', () => {
  it('add opens the note modal without touching the service', async () => {
    const { notes, deps: d } = deps();
    const i = cmd('add');
    await createNoteCommand(d).execute(asCmd(i), actor);
    expect(i.showModal).toHaveBeenCalledOnce();
    expect(i.deferReply).not.toHaveBeenCalled();
    expect(
      (i.showModal.mock.calls[0]?.[0] as { toJSON(): { custom_id: string } }).toJSON().custom_id,
    ).toBe('note:add');
    expect(notes.create).not.toHaveBeenCalled();
  });

  it('view fetches with the actor and replies ephemerally', async () => {
    const { notes, deps: d } = deps();
    notes.get.mockResolvedValue(view());
    const i = cmd('view', { note: IDS.note });
    await createNoteCommand(d).execute(asCmd(i), actor);
    expect(notes.get).toHaveBeenCalledWith(actor, IDS.note);
    expect(i.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(i.editReply).toHaveBeenCalledOnce();
  });

  it('edit is refused for view-only access, before any modal is shown', async () => {
    const { notes, deps: d } = deps();
    notes.get.mockResolvedValue(view({}, 'VIEW'));
    const i = cmd('edit', { note: IDS.note });
    await expect(createNoteCommand(d).execute(asCmd(i), actor)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(i.showModal).not.toHaveBeenCalled();
  });

  it('delete only asks for confirmation; nothing is deleted yet', async () => {
    const { notes, deps: d } = deps();
    notes.get.mockResolvedValue(view());
    const i = cmd('delete', { note: IDS.note });
    await createNoteCommand(d).execute(asCmd(i), actor);
    expect(notes.delete).not.toHaveBeenCalled();
    expect(JSON.stringify(i.editReply.mock.calls[0]?.[0])).toContain(`note:delyes:${IDS.note}`);
  });

  describe('share target validation', () => {
    const run = (values: Parameters<typeof options>[1]) => {
      const { notes, deps: d } = deps();
      return {
        notes,
        p: createNoteCommand(d).execute(asCmd(cmd('share', { note: IDS.note, ...values })), actor),
      };
    };

    it('shares with a user, default permission VIEW', async () => {
      const { notes, p } = run({ user: { id: IDS.other, bot: false } });
      await p;
      expect(notes.share).toHaveBeenCalledWith(
        actor,
        IDS.note,
        { type: 'USER', userId: IDS.other },
        'VIEW',
      );
    });

    it('shares with the server with an explicit permission', async () => {
      const { notes, p } = run({ server: true, permission: 'EDIT' });
      await p;
      expect(notes.share).toHaveBeenCalledWith(actor, IDS.note, { type: 'GUILD' }, 'EDIT');
    });

    it.each([
      ['neither', {}],
      ['both', { user: { id: IDS.other, bot: false }, server: true }],
      ['a bot', { user: { id: IDS.bot, bot: true } }],
      ['server:false only', { server: false }],
    ])('rejects %s without calling the service', async (_n, values) => {
      const { notes, p } = run(values);
      await expect(p).rejects.toBeInstanceOf(AppError);
      expect(notes.share).not.toHaveBeenCalled();
    });
  });

  it('autocomplete returns <=25 choices with names <=100 chars, marking shared notes', async () => {
    const { notes, deps: d } = deps();
    const rows: NoteSummary[] = Array.from({ length: 25 }, (_, n) => ({
      id: IDS.note,
      ownerUserId: n === 0 ? IDS.other : IDS.user,
      title: 'x'.repeat(100),
      preview: '',
      updatedAt: new Date(),
    }));
    notes.autocomplete.mockResolvedValue(rows);
    const i = fakeInteraction('autocomplete', { options: options('view', {}, 'xx') });
    await createNoteCommand(d).autocomplete?.(asAuto(i), actor);
    const choices = i.respond.mock.calls[0]?.[0] as { name: string; value: string }[];
    expect(notes.autocomplete).toHaveBeenCalledWith(actor, 'xx');
    expect(choices).toHaveLength(25);
    expect(choices.every((c) => c.name.length <= 100)).toBe(true);
    expect(choices[0]?.name.endsWith('…') || choices[0]?.name.includes('shared')).toBe(true);
  });
});

describe('note components', () => {
  it('delete button asks again; delyes deletes the id from the customId via the service', async () => {
    const { notes, deps: d } = deps();
    const h = createNoteComponents(d);
    notes.get.mockResolvedValue(view());
    const del = fakeInteraction('button');
    await h.button?.(asBtn(del), actor, ['del', IDS.note]);
    expect(notes.delete).not.toHaveBeenCalled();
    const yes = fakeInteraction('button');
    await h.button?.(asBtn(yes), actor, ['delyes', IDS.note]);
    expect(notes.delete).toHaveBeenCalledWith(actor, IDS.note);
    expect(yes.deferUpdate).toHaveBeenCalledOnce();
    expect(yes.editReply).toHaveBeenCalledOnce();
  });

  it('a forged id surfaces the service NOT_FOUND (no data, no crash)', async () => {
    const { notes, deps: d } = deps();
    notes.get.mockRejectedValue(new AppError('NOT_FOUND', 'That note was not found.'));
    await expect(
      createNoteComponents(d).button?.(asBtn(fakeInteraction('button')), actor, ['edit', 'forged']),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    notes.delete.mockRejectedValue(new AppError('NOT_FOUND', 'That note was not found.'));
    await expect(
      createNoteComponents(d).button?.(asBtn(fakeInteraction('button')), actor, [
        'delyes',
        'forged',
      ]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('unknown actions are NOT_FOUND', async () => {
    const { deps: d } = deps();
    await expect(
      createNoteComponents(d).button?.(asBtn(fakeInteraction('button')), actor, ['nuke', IDS.note]),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      createNoteComponents(d).select?.(
        asSel(fakeInteraction('select', { values: [IDS.note] })),
        actor,
        ['other'],
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('select opens the chosen note; page buttons decode the cursor and update in place', async () => {
    const { notes, deps: d } = deps();
    const h = createNoteComponents(d);
    notes.get.mockResolvedValue(view());
    const sel = fakeInteraction('select', { values: [IDS.note] });
    await h.select?.(asSel(sel), actor, ['open']);
    expect(notes.get).toHaveBeenCalledWith(actor, IDS.note);

    notes.listOwned.mockResolvedValue({ items: [], nextCursor: null });
    const btn = fakeInteraction('button');
    const cursor = encodeCursor({ updatedAt: new Date(1_700_000_000_123), id: IDS.note });
    await h.button?.(asBtn(btn), actor, ['page', 'mine', cursor]);
    expect(notes.listOwned.mock.calls[0]?.[1]).toEqual({
      updatedAt: new Date(1_700_000_000_123),
      id: IDS.note,
    });
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['page', 'mine', '-']);
    expect(notes.listOwned.mock.calls[1]?.[1]).toBeNull();
  });

  it('modal add creates from the two fields only; edit updates by customId id', async () => {
    const { notes, deps: d } = deps();
    const h = createNoteComponents(d);
    notes.create.mockResolvedValue(view().note);
    const add = fakeInteraction('modal', {
      fields: fields({ title: 'T', body: 'B', ownerUserId: IDS.other }),
    });
    await h.modal?.(asModal(add), actor, ['add']);
    expect(notes.create).toHaveBeenCalledWith(actor, { title: 'T', body: 'B' });

    notes.get.mockResolvedValue(view());
    const edit = fakeInteraction('modal', { fields: fields({ title: 'T2', body: 'B2' }) });
    await h.modal?.(asModal(edit), actor, ['edit', IDS.note]);
    expect(notes.update).toHaveBeenCalledWith(actor, IDS.note, { title: 'T2', body: 'B2' });
  });
});

describe('note rendering', () => {
  it('escapes hostile note text and clips long bodies', () => {
    const reply = noteReply(
      view({
        title: '**T**',
        body: '[x](https://evil.example) <@123456789012345678> ' + 'y'.repeat(5000),
      }),
    );
    const embed = JSON.stringify(reply.embeds?.[0]);
    expect(embed).not.toMatch(/(?<!\\)\]\(https/);
    expect(embed).not.toContain('<@1');
    expect(
      reply.embeds?.[0] && 'toJSON' in reply.embeds[0]
        ? (reply.embeds[0].toJSON().description ?? '').length
        : 0,
    ).toBeLessThanOrEqual(3800);
  });

  it('shows Edit/Delete only as far as access allows', () => {
    const ids = (a: NoteView['access']) => JSON.stringify(noteReply(view({}, a)).components);
    expect(ids('OWNER')).toContain('note:edit:');
    expect(ids('OWNER')).toContain('note:del:');
    expect(ids('EDIT')).toContain('note:edit:');
    expect(ids('EDIT')).not.toContain('note:del:');
    expect(ids('VIEW')).not.toContain('note:edit:');
  });

  it('cursors round-trip; garbage decodes to the first page', () => {
    const c = { updatedAt: new Date(1_800_000_000_999), id: IDS.note };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    for (const bad of [undefined, '-', '', 'x.y', `abc.${IDS.note}`, '1; DROP']) {
      expect(decodeCursor(bad)).toBeNull();
    }
  });

  it('list customIds stay within Discord’s 100-char limit; select has <=25 options', () => {
    const items: NoteSummary[] = Array.from({ length: 10 }, () => ({
      id: IDS.note,
      ownerUserId: IDS.user,
      title: 't'.repeat(100),
      preview: 'p'.repeat(80),
      updatedAt: new Date(),
    }));
    const reply = listReply('x', items, {
      kind: 'shared',
      nextCursor: { updatedAt: new Date(1_800_000_000_999), id: IDS.note },
      isFirst: false,
    });
    const json = JSON.stringify(reply.components);
    for (const m of json.matchAll(/"custom_id":"([^"]+)"/g))
      expect(m[1]?.length).toBeLessThanOrEqual(100);
    expect(json.match(/"label":"[^"]*","value"/g)?.length).toBe(10);
  });

  it('empty results render a plain message without components', () => {
    expect(listReply('x', [])).toMatchObject({ components: [] });
  });
});
