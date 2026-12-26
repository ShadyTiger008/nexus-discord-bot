import { z } from 'zod';
import { requireGuild, viewerOf, type Actor } from '../actor.js';
import { AppError } from '../errors.js';
import type { Page } from '../page.js';
import type { TodoRepository } from './ports.js';
import {
  TODO_LIMITS,
  type Todo,
  type TodoPatch,
  type TodoScope,
  type TodoStatus,
} from './types.js';

const title = z.string().trim().min(1).max(TODO_LIMITS.titleMax);
const details = z.string().trim().max(TODO_LIMITS.detailsMax);
const dueAt = z.date().refine((d) => !Number.isNaN(d.getTime()), 'invalid date');
const scopeSchema = z.enum(['PERSONAL', 'GUILD']);
const statusSchema = z.enum(['OPEN', 'DONE']);
const idSchema = z.uuid();
const createSchema = z.object({
  scope: scopeSchema,
  title,
  details: details.optional(),
  dueAt: dueAt.optional(),
});
const editSchema = z
  .object({
    title: title.optional(),
    details: details.nullable().optional(),
    dueAt: dueAt.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'nothing to update');

const notFound = () => new AppError('NOT_FOUND', 'That to-do was not found.');

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError('VALIDATION', `Invalid ${what}.`);
  return r.data;
}

/** A malformed id is indistinguishable from a missing to-do (forged component ids). */
function parseId(value: unknown): string {
  const r = idSchema.safeParse(value);
  if (!r.success) throw notFound();
  return r.data;
}

/** GUILD to-dos need a server context; PERSONAL ones work anywhere. */
function checkScope(actor: Actor, scope: TodoScope): void {
  if (scope === 'GUILD') requireGuild(actor);
}

export class TodoService {
  constructor(private readonly repo: TodoRepository) {}

  async create(actor: Actor, input: unknown): Promise<Todo> {
    const data = parse(createSchema, input, 'to-do');
    checkScope(actor, data.scope);
    const todo = await this.repo.createWithinLimit(
      {
        scope: data.scope,
        ownerUserId: actor.userId,
        guildId: data.scope === 'GUILD' ? actor.guildId : null,
        title: data.title,
        details: data.details && data.details.length > 0 ? data.details : null,
        dueAt: data.dueAt ?? null,
      },
      data.scope === 'GUILD' ? TODO_LIMITS.maxPerGuild : TODO_LIMITS.maxPersonal,
    );
    if (todo === null) {
      const max = data.scope === 'GUILD' ? TODO_LIMITS.maxPerGuild : TODO_LIMITS.maxPersonal;
      throw new AppError('VALIDATION', `The list is full (${max} to-dos). Delete some first.`);
    }
    return todo;
  }

  async get(actor: Actor, todoId: unknown): Promise<Todo> {
    const todo = await this.repo.findVisible(parseId(todoId), viewerOf(actor));
    if (todo === null) throw notFound();
    return todo;
  }

  async list(
    actor: Actor,
    input: { scope: unknown; status?: unknown },
    cursor: string | null = null,
  ): Promise<Page<Todo, string>> {
    const scope = parse(scopeSchema, input.scope, 'scope');
    const status: TodoStatus | null =
      input.status === undefined || input.status === null
        ? null
        : parse(statusSchema, input.status, 'status');
    checkScope(actor, scope);
    const after = cursor === null ? null : parseId(cursor);
    return await this.repo.list(viewerOf(actor), scope, status, after, TODO_LIMITS.pageSize);
  }

  async complete(actor: Actor, todoId: unknown): Promise<Todo> {
    return await this.patch(actor, todoId, { status: 'DONE' });
  }

  async reopen(actor: Actor, todoId: unknown): Promise<Todo> {
    return await this.patch(actor, todoId, { status: 'OPEN' });
  }

  async edit(actor: Actor, todoId: unknown, input: unknown): Promise<Todo> {
    return await this.patch(actor, todoId, parse(editSchema, input, 'to-do'));
  }

  /** PERSONAL: owner (guaranteed by visibility). GUILD: the creator or a Manage Server member. */
  async delete(actor: Actor, todoId: unknown): Promise<void> {
    const id = parseId(todoId);
    const todo = await this.repo.findVisible(id, viewerOf(actor));
    if (todo === null) throw notFound();
    const allowed =
      todo.scope === 'PERSONAL'
        ? todo.ownerUserId === actor.userId
        : todo.ownerUserId === actor.userId || actor.canManageGuild;
    if (!allowed) {
      throw new AppError('FORBIDDEN', 'Only the creator or a server manager can delete this.');
    }
    if (!(await this.repo.deleteVisible(id, viewerOf(actor)))) throw notFound();
  }

  async autocomplete(actor: Actor, scope: unknown, prefix: string): Promise<readonly Todo[]> {
    const s = scopeSchema.safeParse(scope);
    if (!s.success || (s.data === 'GUILD' && actor.guildId === null)) return [];
    return this.repo.autocomplete(
      viewerOf(actor),
      s.data,
      prefix.trim().slice(0, TODO_LIMITS.titleMax),
      TODO_LIMITS.autocompleteSize,
    );
  }

  private async patch(actor: Actor, todoId: unknown, patch: TodoPatch): Promise<Todo> {
    const updated = await this.repo.update(parseId(todoId), viewerOf(actor), patch);
    if (updated === null) throw notFound();
    return updated;
  }
}
