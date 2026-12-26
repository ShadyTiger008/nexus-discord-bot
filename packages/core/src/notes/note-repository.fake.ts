import { randomUUID } from 'node:crypto';
import type { Viewer } from '../actor.js';
import type { Page } from '../page.js';
import type { Snowflake } from '../snowflake.js';
import type { AddShareResult, NoteRepository } from './ports.js';
import type {
  Note,
  NoteCursor,
  NoteShare,
  NoteSummary,
  SharePermission,
  ShareTargetType,
  VisibleNote,
} from './types.js';

/** In-memory NoteRepository mirroring the real visibility rules. Test-only. */
export class FakeNoteRepository implements NoteRepository {
  readonly notes = new Map<string, Note>();
  readonly shares: NoteShare[] = [];
  private clock = 1_700_000_000_000;

  private tick(): Date {
    this.clock += 1;
    return new Date(this.clock);
  }

  private grantsFor(noteId: string, v: Viewer): SharePermission[] {
    return this.shares
      .filter(
        (s) =>
          s.noteId === noteId &&
          ((s.targetType === 'USER' && s.targetId === v.userId) ||
            (s.targetType === 'GUILD' && v.guildId !== null && s.targetId === v.guildId)),
      )
      .map((s) => s.permission);
  }

  private visible(v: Viewer): VisibleNote[] {
    return [...this.notes.values()].flatMap((note) => {
      const grants = this.grantsFor(note.id, v);
      return note.ownerUserId === v.userId || grants.length > 0 ? [{ note, grants }] : [];
    });
  }

  private summary(n: Note): NoteSummary {
    return {
      id: n.id,
      ownerUserId: n.ownerUserId,
      title: n.title,
      preview: n.body.slice(0, 80),
      updatedAt: n.updatedAt,
    };
  }

  private page(rows: Note[], cursor: NoteCursor | null, limit: number) {
    const sorted = rows.sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || (a.id < b.id ? 1 : -1),
    );
    const after = cursor
      ? sorted.filter(
          (n) =>
            n.updatedAt.getTime() < cursor.updatedAt.getTime() ||
            (n.updatedAt.getTime() === cursor.updatedAt.getTime() && n.id < cursor.id),
        )
      : sorted;
    const items = after.slice(0, limit);
    const last = items[items.length - 1];
    const hasMore = after.length > limit && last !== undefined;
    return {
      items: items.map((n) => this.summary(n)),
      nextCursor: hasMore ? { updatedAt: last.updatedAt, id: last.id } : null,
    };
  }

  createWithinLimit(
    input: { ownerUserId: Snowflake; title: string; body: string },
    maxOwned: number,
  ): Promise<Note | null> {
    const owned = [...this.notes.values()].filter((n) => n.ownerUserId === input.ownerUserId);
    if (owned.length >= maxOwned) return Promise.resolve(null);
    const now = this.tick();
    const note: Note = {
      id: randomUUID(),
      ...input,
      visibility: 'PRIVATE',
      createdAt: now,
      updatedAt: now,
    };
    this.notes.set(note.id, note);
    return Promise.resolve(note);
  }

  findVisible(noteId: string, viewer: Viewer): Promise<VisibleNote | null> {
    return Promise.resolve(this.visible(viewer).find((v) => v.note.id === noteId) ?? null);
  }

  update(
    noteId: string,
    viewer: Viewer,
    patch: { title?: string; body?: string },
  ): Promise<Note | null> {
    const v = this.visible(viewer).find((x) => x.note.id === noteId);
    if (!v || !(v.note.ownerUserId === viewer.userId || v.grants.includes('EDIT'))) {
      return Promise.resolve(null);
    }
    const next: Note = {
      ...v.note,
      ...(patch.title !== undefined && { title: patch.title }),
      ...(patch.body !== undefined && { body: patch.body }),
      updatedAt: this.tick(),
    };
    this.notes.set(noteId, next);
    return Promise.resolve(next);
  }

  deleteOwned(noteId: string, ownerUserId: Snowflake): Promise<boolean> {
    const n = this.notes.get(noteId);
    if (!n || n.ownerUserId !== ownerUserId) return Promise.resolve(false);
    this.notes.delete(noteId);
    for (let i = this.shares.length - 1; i >= 0; i--) {
      if (this.shares[i]?.noteId === noteId) this.shares.splice(i, 1);
    }
    return Promise.resolve(true);
  }

  listOwned(
    ownerUserId: Snowflake,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    const rows = [...this.notes.values()].filter((n) => n.ownerUserId === ownerUserId);
    return Promise.resolve(this.page(rows, cursor, limit));
  }

  listSharedWithMe(
    viewer: Viewer,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    const rows = this.visible(viewer)
      .filter((v) => v.note.ownerUserId !== viewer.userId)
      .map((v) => v.note);
    return Promise.resolve(this.page(rows, cursor, limit));
  }

  search(viewer: Viewer, query: string, limit: number): Promise<readonly NoteSummary[]> {
    const q = query.toLowerCase();
    return Promise.resolve(
      this.visible(viewer)
        .map((v) => v.note)
        .filter((n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
        .slice(0, limit)
        .map((n) => this.summary(n)),
    );
  }

  autocomplete(viewer: Viewer, prefix: string, limit: number): Promise<readonly NoteSummary[]> {
    const p = prefix.toLowerCase();
    return Promise.resolve(
      this.visible(viewer)
        .map((v) => v.note)
        .filter((n) => n.title.toLowerCase().startsWith(p))
        .slice(0, limit)
        .map((n) => this.summary(n)),
    );
  }

  addShare(
    noteId: string,
    ownerUserId: Snowflake,
    share: { targetType: ShareTargetType; targetId: Snowflake; permission: SharePermission },
    maxShares: number,
  ): Promise<AddShareResult> {
    const n = this.notes.get(noteId);
    if (!n || n.ownerUserId !== ownerUserId) return Promise.resolve('NOT_FOUND');
    const existing = this.shares.find(
      (s) =>
        s.noteId === noteId && s.targetType === share.targetType && s.targetId === share.targetId,
    );
    if (!existing && this.shares.filter((s) => s.noteId === noteId).length >= maxShares) {
      return Promise.resolve('LIMIT');
    }
    if (existing) this.shares.splice(this.shares.indexOf(existing), 1);
    this.shares.push({ noteId, ...share, grantedBy: ownerUserId, createdAt: this.tick() });
    this.notes.set(noteId, { ...n, visibility: 'SHARED' });
    return Promise.resolve('OK');
  }

  removeShare(
    noteId: string,
    ownerUserId: Snowflake,
    target: { targetType: ShareTargetType; targetId: Snowflake },
  ): Promise<boolean> {
    const n = this.notes.get(noteId);
    if (!n || n.ownerUserId !== ownerUserId) return Promise.resolve(false);
    const idx = this.shares.findIndex(
      (s) =>
        s.noteId === noteId && s.targetType === target.targetType && s.targetId === target.targetId,
    );
    if (idx < 0) return Promise.resolve(false);
    this.shares.splice(idx, 1);
    if (!this.shares.some((s) => s.noteId === noteId)) {
      this.notes.set(noteId, { ...n, visibility: 'PRIVATE' });
    }
    return Promise.resolve(true);
  }

  listShares(noteId: string, ownerUserId: Snowflake): Promise<readonly NoteShare[] | null> {
    const n = this.notes.get(noteId);
    if (!n || n.ownerUserId !== ownerUserId) return Promise.resolve(null);
    return Promise.resolve(this.shares.filter((s) => s.noteId === noteId));
  }
}
