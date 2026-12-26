import type { Viewer } from '../actor.js';
import type { Page } from '../page.js';
import type { Snowflake } from '../snowflake.js';
import type { Todo, TodoPatch, TodoScope, TodoStatus } from './types.js';

/**
 * Persistence port. "Visible" always means: PERSONAL and owned by viewer.userId, or GUILD and
 * guildId equals viewer.guildId. The predicate is part of every by-id query.
 */
export interface TodoRepository {
  /** Insert unless the scope already holds `maxStored` rows (personal: per owner; guild: per guild). */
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
  ): Promise<Todo | null>;

  findVisible(todoId: string, viewer: Viewer): Promise<Todo | null>;

  /** Applies the patch (sets/clears completedAt with status). Null if not visible. */
  update(todoId: string, viewer: Viewer, patch: TodoPatch): Promise<Todo | null>;

  /** Delete if visible. Returns whether a row was deleted. Authorization is decided by the service. */
  deleteVisible(todoId: string, viewer: Viewer): Promise<boolean>;

  /** Keyset by id (UUIDv7 is time-ordered). `scope` GUILD requires viewer.guildId. */
  list(
    viewer: Viewer,
    scope: TodoScope,
    status: TodoStatus | null,
    cursor: string | null,
    limit: number,
  ): Promise<Page<Todo, string>>;

  autocomplete(
    viewer: Viewer,
    scope: TodoScope,
    prefix: string,
    limit: number,
  ): Promise<readonly Todo[]>;
}
