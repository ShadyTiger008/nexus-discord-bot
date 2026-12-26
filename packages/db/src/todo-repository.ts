import type {
  Page,
  Snowflake,
  Todo,
  TodoPatch,
  TodoRepository,
  TodoScope,
  TodoStatus,
  Viewer,
} from '@nexus/core';
import type { PrismaClient } from './client.js';
import { Prisma } from './generated/client.js';
import { isUuid, likePrefix, scope } from './scope.js';

const RECORD_NOT_FOUND = 'P2025';

const todoSelect = {
  id: true,
  scope: true,
  ownerUserId: true,
  guildId: true,
  title: true,
  details: true,
  status: true,
  dueAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** "Visible" = my personal to-dos, or the to-dos of the server I am acting in right now. */
function visibleWhere(v: Viewer): Prisma.TodoWhereInput {
  const personal: Prisma.TodoWhereInput = { scope: 'PERSONAL', ownerUserId: scope(v.userId) };
  return v.guildId === null
    ? personal
    : { OR: [personal, { scope: 'GUILD', guildId: scope(v.guildId) }] };
}

/** Scope-specific key for list-style queries. Null when GUILD is asked for outside a server. */
function scopeWhere(v: Viewer, s: TodoScope): Prisma.TodoWhereInput | null {
  if (s === 'PERSONAL') return { scope: 'PERSONAL', ownerUserId: scope(v.userId) };
  return v.guildId === null ? null : { scope: 'GUILD', guildId: scope(v.guildId) };
}

export class PrismaTodoRepository implements TodoRepository {
  constructor(private readonly db: PrismaClient) {}

  async createWithinLimit(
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
    const owner = scope(input.ownerUserId);
    const guildId = input.guildId === null ? null : scope(input.guildId);
    const lockKey = input.scope === 'GUILD' ? `todo:g:${guildId}` : `todo:u:${owner}`;
    const where: Prisma.TodoWhereInput =
      input.scope === 'GUILD'
        ? { scope: 'GUILD', guildId }
        : { scope: 'PERSONAL', ownerUserId: owner };
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      if ((await tx.todo.count({ where })) >= maxStored) return null;
      return tx.todo.create({
        data: {
          scope: input.scope,
          ownerUserId: owner,
          guildId,
          title: input.title,
          details: input.details,
          dueAt: input.dueAt,
        },
        select: todoSelect,
      });
    });
  }

  async findVisible(todoId: string, viewer: Viewer): Promise<Todo | null> {
    if (!isUuid(todoId)) return null;
    return this.db.todo.findFirst({
      where: { id: todoId, ...visibleWhere(viewer) },
      select: todoSelect,
    });
  }

  async update(todoId: string, viewer: Viewer, patch: TodoPatch): Promise<Todo | null> {
    if (!isUuid(todoId)) return null;
    const { status, ...rest } = patch;
    try {
      return await this.db.todo.update({
        where: { id: todoId, AND: [visibleWhere(viewer)] },
        data: {
          ...rest,
          ...(status !== undefined && {
            status,
            completedAt: status === 'DONE' ? new Date() : null,
          }),
        },
        select: todoSelect,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === RECORD_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  }

  async deleteVisible(todoId: string, viewer: Viewer): Promise<boolean> {
    if (!isUuid(todoId)) return false;
    const { count } = await this.db.todo.deleteMany({
      where: { id: todoId, ...visibleWhere(viewer) },
    });
    return count > 0;
  }

  async list(
    viewer: Viewer,
    s: TodoScope,
    status: TodoStatus | null,
    cursor: string | null,
    limit: number,
  ): Promise<Page<Todo, string>> {
    const base = scopeWhere(viewer, s);
    if (base === null || (cursor !== null && !isUuid(cursor))) {
      return { items: [], nextCursor: null };
    }
    const rows = await this.db.todo.findMany({
      where: {
        ...base,
        ...(status !== null && { status }),
        ...(cursor !== null && { id: { gt: cursor } }),
      },
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: todoSelect,
    });
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > limit && last !== undefined ? last.id : null };
  }

  async autocomplete(
    viewer: Viewer,
    s: TodoScope,
    prefix: string,
    limit: number,
  ): Promise<readonly Todo[]> {
    const user = scope(viewer.userId);
    let scopeSql: Prisma.Sql;
    if (s === 'PERSONAL') {
      scopeSql = Prisma.sql`"scope" = 'PERSONAL' AND "ownerUserId" = ${user}`;
    } else if (viewer.guildId === null) {
      return [];
    } else {
      scopeSql = Prisma.sql`"scope" = 'GUILD' AND "guildId" = ${scope(viewer.guildId)}`;
    }
    // Raw SQL: Prisma's startsWith does not escape LIKE wildcards here, so '%' would match all.
    return this.db.$queryRaw<Todo[]>`
      SELECT id, scope, "ownerUserId", "guildId", title, details, status, "dueAt",
             "completedAt", "createdAt", "updatedAt"
      FROM "Todo"
      WHERE ${scopeSql} AND title ILIKE ${likePrefix(prefix)}
      ORDER BY id DESC
      LIMIT ${limit}`;
  }
}
