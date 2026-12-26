import {
  type AddShareResult,
  type Note,
  type NoteCursor,
  type NoteRepository,
  type NoteShare,
  type NoteSummary,
  type Page,
  type SharePermission,
  type ShareTargetType,
  type Snowflake,
  type Viewer,
  type VisibleNote,
} from '@nexus/core';
import type { PrismaClient } from './client.js';
import { Prisma } from './generated/client.js';
import { isUuid, likePrefix, scope } from './scope.js';

const RECORD_NOT_FOUND = 'P2025';
const SHARE_LIST_CAP = 100; // service caps shares at 50; this is a hard backstop

const noteSelect = {
  id: true,
  ownerUserId: true,
  title: true,
  body: true,
  visibility: true,
  createdAt: true,
  updatedAt: true,
} as const;

interface SummaryRow {
  id: string;
  ownerUserId: string;
  title: string;
  preview: string;
  updatedAt: Date;
}

const toSummary = (r: SummaryRow): NoteSummary => ({ ...r });

/** Prisma `where` fragment: shares that apply to this viewer (their user id, or their current server). */
function shareTargets(v: Viewer): Prisma.NoteShareWhereInput[] {
  const targets: Prisma.NoteShareWhereInput[] = [{ targetType: 'USER', targetId: scope(v.userId) }];
  if (v.guildId !== null) targets.push({ targetType: 'GUILD', targetId: scope(v.guildId) });
  return targets;
}

/** SQL fragment: "note n is shared with viewer". Parameterized; guild branch only when in a server. */
function sharedWithSql(v: Viewer): Prisma.Sql {
  const user = scope(v.userId);
  const userBranch = Prisma.sql`(s."targetType" = 'USER' AND s."targetId" = ${user})`;
  const guildBranch =
    v.guildId === null
      ? Prisma.empty
      : Prisma.sql` OR (s."targetType" = 'GUILD' AND s."targetId" = ${scope(v.guildId)})`;
  return Prisma.sql`EXISTS (SELECT 1 FROM "NoteShare" s WHERE s."noteId" = n.id AND (${userBranch}${guildBranch}))`;
}

function cursorSql(c: NoteCursor | null): Prisma.Sql {
  return c === null
    ? Prisma.empty
    : Prisma.sql`AND (n."updatedAt", n.id) < (${c.updatedAt}::timestamp, ${c.id}::uuid)`;
}

function toPage(rows: SummaryRow[], limit: number): Page<NoteSummary, NoteCursor> {
  const items = rows.slice(0, limit).map(toSummary);
  const last = items[items.length - 1];
  const hasMore = rows.length > limit && last !== undefined;
  return { items, nextCursor: hasMore ? { updatedAt: last.updatedAt, id: last.id } : null };
}

const SUMMARY_COLS = Prisma.sql`n.id, n."ownerUserId", n.title, left(n.body, 80) AS preview, n."updatedAt"`;

export class PrismaNoteRepository implements NoteRepository {
  constructor(private readonly db: PrismaClient) {}

  async createWithinLimit(
    input: { ownerUserId: Snowflake; title: string; body: string },
    maxOwned: number,
  ): Promise<Note | null> {
    const owner = scope(input.ownerUserId);
    return this.db.$transaction(async (tx) => {
      // Serialize this owner's creates so the cap is exact, not best-effort.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'note:' + owner}, 0))`;
      if ((await tx.note.count({ where: { ownerUserId: owner } })) >= maxOwned) return null;
      return tx.note.create({
        data: { ownerUserId: owner, title: input.title, body: input.body },
        select: noteSelect,
      });
    });
  }

  async findVisible(noteId: string, viewer: Viewer): Promise<VisibleNote | null> {
    if (!isUuid(noteId)) return null;
    const targets = shareTargets(viewer);
    const row = await this.db.note.findFirst({
      where: {
        id: noteId,
        OR: [{ ownerUserId: viewer.userId }, { shares: { some: { OR: targets } } }],
      },
      select: { ...noteSelect, shares: { where: { OR: targets }, select: { permission: true } } },
    });
    if (row === null) return null;
    const { shares, ...note } = row;
    return { note, grants: shares.map((s) => s.permission) };
  }

  async update(
    noteId: string,
    viewer: Viewer,
    patch: { title?: string; body?: string },
  ): Promise<Note | null> {
    if (!isUuid(noteId)) return null;
    const targets = shareTargets(viewer);
    try {
      return await this.db.note.update({
        where: {
          id: noteId,
          OR: [
            { ownerUserId: viewer.userId },
            { shares: { some: { permission: 'EDIT', OR: targets } } },
          ],
        },
        data: patch,
        select: noteSelect,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === RECORD_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  }

  async deleteOwned(noteId: string, ownerUserId: Snowflake): Promise<boolean> {
    if (!isUuid(noteId)) return false;
    const { count } = await this.db.note.deleteMany({
      where: { id: noteId, ownerUserId: scope(ownerUserId) },
    });
    return count > 0;
  }

  async listOwned(
    ownerUserId: Snowflake,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    const rows = await this.db.$queryRaw<SummaryRow[]>`
      SELECT ${SUMMARY_COLS} FROM "Note" n
      WHERE n."ownerUserId" = ${scope(ownerUserId)} ${cursorSql(cursor)}
      ORDER BY n."updatedAt" DESC, n.id DESC
      LIMIT ${limit + 1}`;
    return toPage(rows, limit);
  }

  async listSharedWithMe(
    viewer: Viewer,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    const rows = await this.db.$queryRaw<SummaryRow[]>`
      SELECT ${SUMMARY_COLS} FROM "Note" n
      WHERE n."ownerUserId" <> ${scope(viewer.userId)} AND ${sharedWithSql(viewer)} ${cursorSql(cursor)}
      ORDER BY n."updatedAt" DESC, n.id DESC
      LIMIT ${limit + 1}`;
    return toPage(rows, limit);
  }

  async search(viewer: Viewer, query: string, limit: number): Promise<readonly NoteSummary[]> {
    const user = scope(viewer.userId);
    // Two selective branches: the owner's notes (bounded by the per-user cap, uses the owner index)
    // and notes shared with the viewer. UNION ALL is safe: the branches are disjoint by owner.
    const rows = await this.db.$queryRaw<(SummaryRow & { rank: number })[]>`
      SELECT * FROM (
        (SELECT ${SUMMARY_COLS}, ts_rank(n."searchVector", q) AS rank
           FROM "Note" n, websearch_to_tsquery('simple', ${query}) q
          WHERE n."ownerUserId" = ${user} AND n."searchVector" @@ q)
        UNION ALL
        (SELECT ${SUMMARY_COLS}, ts_rank(n."searchVector", q) AS rank
           FROM "Note" n, websearch_to_tsquery('simple', ${query}) q
          WHERE n."ownerUserId" <> ${user} AND ${sharedWithSql(viewer)} AND n."searchVector" @@ q)
      ) r
      ORDER BY rank DESC, "updatedAt" DESC, id DESC
      LIMIT ${limit}`;
    return rows.map(toSummary);
  }

  async autocomplete(
    viewer: Viewer,
    prefix: string,
    limit: number,
  ): Promise<readonly NoteSummary[]> {
    const user = scope(viewer.userId);
    const pattern = likePrefix(prefix);
    const rows = await this.db.$queryRaw<SummaryRow[]>`
      SELECT * FROM (
        (SELECT ${SUMMARY_COLS} FROM "Note" n
          WHERE n."ownerUserId" = ${user} AND n.title ILIKE ${pattern})
        UNION ALL
        (SELECT ${SUMMARY_COLS} FROM "Note" n
          WHERE n."ownerUserId" <> ${user} AND ${sharedWithSql(viewer)} AND n.title ILIKE ${pattern})
      ) r
      ORDER BY "updatedAt" DESC, id DESC
      LIMIT ${limit}`;
    return rows.map(toSummary);
  }

  async addShare(
    noteId: string,
    ownerUserId: Snowflake,
    share: { targetType: ShareTargetType; targetId: Snowflake; permission: SharePermission },
    maxShares: number,
  ): Promise<AddShareResult> {
    if (!isUuid(noteId)) return 'NOT_FOUND';
    const owner = scope(ownerUserId);
    const targetId = scope(share.targetId);
    return this.db.$transaction(async (tx) => {
      // Row lock on the note: owner check + exact share cap under concurrency.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Note" WHERE id = ${noteId}::uuid AND "ownerUserId" = ${owner} FOR UPDATE`;
      if (locked.length === 0) return 'NOT_FOUND';
      const key = { noteId, targetType: share.targetType, targetId };
      const existing = await tx.noteShare.findUnique({
        where: { noteId_targetType_targetId: key },
        select: { noteId: true },
      });
      if (existing === null && (await tx.noteShare.count({ where: { noteId } })) >= maxShares) {
        return 'LIMIT';
      }
      await tx.noteShare.upsert({
        where: { noteId_targetType_targetId: key },
        create: { ...key, permission: share.permission, grantedBy: owner },
        update: { permission: share.permission },
        select: { noteId: true },
      });
      await tx.note.update({
        where: { id: noteId },
        data: { visibility: 'SHARED' },
        select: { id: true },
      });
      return 'OK';
    });
  }

  async removeShare(
    noteId: string,
    ownerUserId: Snowflake,
    target: { targetType: ShareTargetType; targetId: Snowflake },
  ): Promise<boolean> {
    if (!isUuid(noteId)) return false;
    const owner = scope(ownerUserId);
    const targetId = scope(target.targetId);
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Note" WHERE id = ${noteId}::uuid AND "ownerUserId" = ${owner} FOR UPDATE`;
      if (locked.length === 0) return false;
      const { count } = await tx.noteShare.deleteMany({
        where: { noteId, targetType: target.targetType, targetId },
      });
      if (count === 0) return false;
      if ((await tx.noteShare.count({ where: { noteId } })) === 0) {
        await tx.note.update({
          where: { id: noteId },
          data: { visibility: 'PRIVATE' },
          select: { id: true },
        });
      }
      return true;
    });
  }

  async listShares(noteId: string, ownerUserId: Snowflake): Promise<readonly NoteShare[] | null> {
    if (!isUuid(noteId)) return null;
    const note = await this.db.note.findFirst({
      where: { id: noteId, ownerUserId: scope(ownerUserId) },
      select: {
        shares: {
          orderBy: { createdAt: 'asc' },
          take: SHARE_LIST_CAP,
        },
      },
    });
    return note === null ? null : note.shares;
  }
}
