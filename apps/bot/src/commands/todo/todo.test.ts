import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';
import { describe, expect, it } from 'vitest';
import { AppError, type Todo } from '@nexus/core';
import { fakeInteraction, IDS, options, stubTodos } from '../../testkit.testkit.js';
import { createTodoComponents } from './components.js';
import { createTodoCommand } from './command.js';
import { listReply, todoReply } from './render.js';

const actor = { userId: IDS.user, guildId: IDS.guild, canManageGuild: false };
const setup = () => {
  const todos = stubTodos();
  return {
    todos,
    deps: {
      todos: todos.asService,
      notes: undefined as never,
      music: undefined as never,
      guilds: undefined as never,
    },
  };
};
const asCmd = (i: unknown) => i as ChatInputCommandInteraction;
const asBtn = (i: unknown) => i as ButtonInteraction;
const asSel = (i: unknown) => i as StringSelectMenuInteraction;
const asAuto = (i: unknown) => i as AutocompleteInteraction;
const cmd = (sub: string, values: Parameters<typeof options>[1] = {}) =>
  fakeInteraction('command', { options: options(sub, values) });

const todo = (over: Partial<Todo> = {}): Todo => ({
  id: IDS.todo,
  scope: 'PERSONAL',
  ownerUserId: IDS.user,
  guildId: null,
  title: 'T',
  details: null,
  status: 'OPEN',
  dueAt: null,
  completedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe('/todo command', () => {
  it('add defaults to PERSONAL and parses the due date', async () => {
    const { todos, deps } = setup();
    todos.create.mockResolvedValue(todo());
    const i = cmd('add', { title: 'Buy milk', due: '2026-12-31' });
    await createTodoCommand(deps).execute(asCmd(i), actor);
    expect(todos.create).toHaveBeenCalledWith(actor, {
      scope: 'PERSONAL',
      title: 'Buy milk',
      details: undefined,
      dueAt: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(i.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(i.editReply).toHaveBeenCalledOnce();
  });

  it('add with a bad due date fails before reaching the service', async () => {
    const { todos, deps } = setup();
    const i = cmd('add', { title: 'x', due: 'tomorrow' });
    await expect(createTodoCommand(deps).execute(asCmd(i), actor)).rejects.toBeInstanceOf(AppError);
    expect(todos.create).not.toHaveBeenCalled();
  });

  it('add with scope server passes GUILD through (the service enforces server context)', async () => {
    const { todos, deps } = setup();
    todos.create.mockResolvedValue(todo({ scope: 'GUILD', guildId: IDS.guild }));
    await createTodoCommand(deps).execute(asCmd(cmd('add', { title: 'x', scope: 'GUILD' })), actor);
    expect(todos.create.mock.calls[0]?.[1]).toMatchObject({ scope: 'GUILD' });
  });

  it('edit: absent keeps, "-" clears, value sets', async () => {
    const { todos, deps } = setup();
    todos.edit.mockResolvedValue(todo());
    await createTodoCommand(deps).execute(
      asCmd(cmd('edit', { todo: IDS.todo, details: '-', due: '2027-01-02' })),
      actor,
    );
    expect(todos.edit).toHaveBeenCalledWith(actor, IDS.todo, {
      title: undefined,
      details: null,
      dueAt: new Date('2027-01-02T00:00:00.000Z'),
    });
  });

  it('list defaults to personal/open; "all" means no status filter', async () => {
    const { todos, deps } = setup();
    todos.list.mockResolvedValue({ items: [], nextCursor: null });
    await createTodoCommand(deps).execute(asCmd(cmd('list')), actor);
    expect(todos.list).toHaveBeenLastCalledWith(actor, { scope: 'PERSONAL', status: 'OPEN' });
    await createTodoCommand(deps).execute(
      asCmd(cmd('list', { scope: 'GUILD', status: 'ALL' })),
      actor,
    );
    expect(todos.list).toHaveBeenLastCalledWith(actor, { scope: 'GUILD', status: null });
  });

  it('delete only asks for confirmation', async () => {
    const { todos, deps } = setup();
    todos.get.mockResolvedValue(todo());
    const i = cmd('delete', { todo: IDS.todo });
    await createTodoCommand(deps).execute(asCmd(i), actor);
    expect(todos.delete).not.toHaveBeenCalled();
    expect(JSON.stringify(i.editReply.mock.calls[0]?.[0])).toContain(`todo:delyes:${IDS.todo}`);
  });

  it('autocomplete uses the already-chosen scope option', async () => {
    const { todos, deps } = setup();
    todos.autocomplete.mockResolvedValue([todo({ title: 'Alpha', status: 'DONE' })]);
    const i = fakeInteraction('autocomplete', {
      options: options('done', { scope: 'GUILD' }, 'al'),
    });
    await createTodoCommand(deps).autocomplete?.(asAuto(i), actor);
    expect(todos.autocomplete).toHaveBeenCalledWith(actor, 'GUILD', 'al');
    expect(i.respond.mock.calls[0]?.[0]).toEqual([{ name: '✅ Alpha', value: IDS.todo }]);
  });
});

describe('todo components', () => {
  it('done/reopen/delyes act on the id from the customId via the service', async () => {
    const { todos, deps } = setup();
    const h = createTodoComponents(deps);
    todos.complete.mockResolvedValue(todo({ status: 'DONE' }));
    todos.reopen.mockResolvedValue(todo());
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['done', IDS.todo]);
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['reopen', IDS.todo]);
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['delyes', IDS.todo]);
    expect(todos.complete).toHaveBeenCalledWith(actor, IDS.todo);
    expect(todos.reopen).toHaveBeenCalledWith(actor, IDS.todo);
    expect(todos.delete).toHaveBeenCalledWith(actor, IDS.todo);
  });

  it('forged ids surface NOT_FOUND from the service; unknown actions are rejected', async () => {
    const { todos, deps } = setup();
    const h = createTodoComponents(deps);
    todos.complete.mockRejectedValue(new AppError('NOT_FOUND', 'That to-do was not found.'));
    await expect(
      h.button?.(asBtn(fakeInteraction('button')), actor, ['done', 'forged']),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      h.button?.(asBtn(fakeInteraction('button')), actor, ['nuke']),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('paging decodes scope/status/cursor and falls back safely on garbage', async () => {
    const { todos, deps } = setup();
    const h = createTodoComponents(deps);
    todos.list.mockResolvedValue({ items: [], nextCursor: null });
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['page', 'GUILD', 'DONE', IDS.todo]);
    expect(todos.list).toHaveBeenLastCalledWith(
      actor,
      { scope: 'GUILD', status: 'DONE' },
      IDS.todo,
    );
    await h.button?.(asBtn(fakeInteraction('button')), actor, ['page', 'bogus', 'bogus', '-']);
    expect(todos.list).toHaveBeenLastCalledWith(actor, { scope: 'PERSONAL', status: 'OPEN' }, null);
  });

  it('select opens the chosen to-do', async () => {
    const { todos, deps } = setup();
    todos.get.mockResolvedValue(todo());
    const i = fakeInteraction('select', { values: [IDS.todo] });
    await createTodoComponents(deps).select?.(asSel(i), actor, ['open']);
    expect(todos.get).toHaveBeenCalledWith(actor, IDS.todo);
    expect(i.editReply).toHaveBeenCalledOnce();
  });
});

describe('todo rendering', () => {
  it('escapes hostile titles/details and offers the right toggle button', () => {
    const open = todoReply(
      todo({ title: '**x** [a](https://evil.example)', details: '<@123456789012345678>' }),
    );
    const json = JSON.stringify(open);
    expect(json).not.toMatch(/(?<!\\)\]\(https/);
    expect(json).not.toContain('<@1');
    expect(json).toContain('todo:done:');
    expect(JSON.stringify(todoReply(todo({ status: 'DONE' })))).toContain('todo:reopen:');
  });

  it('list customIds fit Discord’s limit; empty list has no components', () => {
    const items = Array.from({ length: 10 }, () => todo({ title: 't'.repeat(200) }));
    const json = JSON.stringify(listReply('GUILD', 'ALL', items, IDS.todo, false).components);
    for (const m of json.matchAll(/"custom_id":"([^"]+)"/g))
      expect(m[1]?.length).toBeLessThanOrEqual(100);
    expect(listReply('PERSONAL', 'OPEN', [], null, true)).toMatchObject({ components: [] });
  });
});
