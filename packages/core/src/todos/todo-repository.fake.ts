import { randomUUID } from 'node:crypto';
import type { Viewer } from '../actor.js';
import type { Page } from '../page.js';
import type { Snowflake } from '../snowflake.js';
import type { TodoRepository } from './ports.js';
import type { Todo, TodoPatch, TodoScope, TodoStatus } from './types.js';

/** In-memory TodoRepository mirroring the real visibility rules. Test-only. */
export class FakeTodoRepository implements TodoRepository {
  readonly todos = new Map<string, Todo>();
  private seq = 0;

  private isVisible(t: Todo, v: Viewer): boolean {
    return t.scope === 'PERSONAL'
      ? t.ownerUserId === v.userId
      : v.guildId !== null && t.guildId === v.guildId;
  }

  createWithinLimit(
    input: {
      scope: TodoScope;
      ownerUserId: Snowflake;
      guildId: Snowflake | null;
      title: string;
      details: string | null;
      dueAt: Date | null;
    },
    maxStored: number,
  ): Promise<Todo | null> {
    const stored = [...this.todos.values()].filter((t) =>
      input.scope === 'PERSONAL'
        ? t.scope === 'PERSONAL' && t.ownerUserId === input.ownerUserId
        : t.scope === 'GUILD' && t.guildId === input.guildId,
    );
    if (stored.length >= maxStored) return Promise.resolve(null);
    const now = new Date(1_700_000_000_000 + ++this.seq);
    // Valid, time-ordered v7-shaped UUID: sequence first (like a timestamp), random tail.
    const id = `${this.seq.toString(16).padStart(8, '0')}-0000-7000-8000-${randomUUID().slice(-12)}`;
    const todo: Todo = {
      id,
      ...input,
      status: 'OPEN',
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.todos.set(id, todo);
    return Promise.resolve(todo);
  }

  findVisible(todoId: string, viewer: Viewer): Promise<Todo | null> {
    const t = this.todos.get(todoId);
    return Promise.resolve(t && this.isVisible(t, viewer) ? t : null);
  }

  update(todoId: string, viewer: Viewer, patch: TodoPatch): Promise<Todo | null> {
    const t = this.todos.get(todoId);
    if (!t || !this.isVisible(t, viewer)) return Promise.resolve(null);
    const next: Todo = {
      ...t,
      ...(patch.title !== undefined && { title: patch.title }),
      ...(patch.details !== undefined && { details: patch.details }),
      ...(patch.dueAt !== undefined && { dueAt: patch.dueAt }),
      ...(patch.status !== undefined && {
        status: patch.status,
        completedAt: patch.status === 'DONE' ? new Date() : null,
      }),
      updatedAt: new Date(),
    };
    this.todos.set(todoId, next);
    return Promise.resolve(next);
  }

  deleteVisible(todoId: string, viewer: Viewer): Promise<boolean> {
    const t = this.todos.get(todoId);
    if (!t || !this.isVisible(t, viewer)) return Promise.resolve(false);
    this.todos.delete(todoId);
    return Promise.resolve(true);
  }

  list(
    viewer: Viewer,
    scope: TodoScope,
    status: TodoStatus | null,
    cursor: string | null,
    limit: number,
  ): Promise<Page<Todo, string>> {
    const rows = [...this.todos.values()]
      .filter((t) => t.scope === scope && this.isVisible(t, viewer))
      .filter((t) => status === null || t.status === status)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .filter((t) => cursor === null || t.id > cursor);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return Promise.resolve({
      items,
      nextCursor: rows.length > limit && last !== undefined ? last.id : null,
    });
  }

  autocomplete(
    viewer: Viewer,
    scope: TodoScope,
    prefix: string,
    limit: number,
  ): Promise<readonly Todo[]> {
    const p = prefix.toLowerCase();
    return Promise.resolve(
      [...this.todos.values()]
        .filter((t) => t.scope === scope && this.isVisible(t, viewer))
        .filter((t) => t.title.toLowerCase().startsWith(p))
        .slice(0, limit),
    );
  }
}
