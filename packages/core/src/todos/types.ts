import type { Snowflake } from '../snowflake.js';

export const TODO_LIMITS = {
  /** Stored rows (open + done), so storage stays bounded without a "reopen" limit race. */
  maxPersonal: 1_000,
  maxPerGuild: 500,
  titleMax: 200,
  detailsMax: 1_000,
  pageSize: 10,
  autocompleteSize: 25,
} as const;

export type TodoScope = 'PERSONAL' | 'GUILD';
export type TodoStatus = 'OPEN' | 'DONE';

export interface Todo {
  readonly id: string;
  readonly scope: TodoScope;
  /** Creator; owner for PERSONAL. */
  readonly ownerUserId: Snowflake;
  readonly guildId: Snowflake | null;
  readonly title: string;
  readonly details: string | null;
  readonly status: TodoStatus;
  readonly dueAt: Date | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface TodoPatch {
  title?: string;
  details?: string | null;
  dueAt?: Date | null;
  status?: TodoStatus;
}
