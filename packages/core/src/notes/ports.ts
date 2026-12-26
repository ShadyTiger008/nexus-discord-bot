import type { Viewer } from '../actor.js';
import type { Page } from '../page.js';
import type { Snowflake } from '../snowflake.js';
import type {
  Note,
  NoteCursor,
  NoteShare,
  NoteSummary,
  SharePermission,
  ShareTargetType,
  VisibleNote,
} from './types.js';

export type AddShareResult = 'OK' | 'NOT_FOUND' | 'LIMIT';

/**
 * Persistence port. Every method carries its scope (owner or viewer). Lookups by id include the
 * scope in the query, so a foreign id behaves exactly like a missing one.
 */
export interface NoteRepository {
  /** Insert unless the owner already has `maxOwned` notes. Returns null when over the limit. */
  createWithinLimit(
    input: { ownerUserId: Snowflake; title: string; body: string },
    maxOwned: number,
  ): Promise<Note | null>;

  /** Note if viewer is owner or holds a matching share; with the grants that apply to them. */
  findVisible(noteId: string, viewer: Viewer): Promise<VisibleNote | null>;

  /** Update if viewer is owner or holds an EDIT grant. Null if no such visible+editable note. */
  update(
    noteId: string,
    viewer: Viewer,
    patch: { title?: string; body?: string },
  ): Promise<Note | null>;

  /** Owner-only. Returns whether a row was deleted. Shares cascade. */
  deleteOwned(noteId: string, ownerUserId: Snowflake): Promise<boolean>;

  listOwned(
    ownerUserId: Snowflake,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>>;

  listSharedWithMe(
    viewer: Viewer,
    cursor: NoteCursor | null,
    limit: number,
  ): Promise<Page<NoteSummary, NoteCursor>>;

  /** Full-text search over notes the viewer owns or that are shared with them. */
  search(viewer: Viewer, query: string, limit: number): Promise<readonly NoteSummary[]>;

  /** Title-prefix match over notes the viewer owns or that are shared with them. */
  autocomplete(viewer: Viewer, prefix: string, limit: number): Promise<readonly NoteSummary[]>;

  /** Owner-only, one transaction: check owner, check limit, upsert share, mark SHARED. */
  addShare(
    noteId: string,
    ownerUserId: Snowflake,
    share: {
      targetType: ShareTargetType;
      targetId: Snowflake;
      permission: SharePermission;
    },
    maxShares: number,
  ): Promise<AddShareResult>;

  /** Owner-only. Removes the share; marks the note PRIVATE when none remain. */
  removeShare(
    noteId: string,
    ownerUserId: Snowflake,
    target: { targetType: ShareTargetType; targetId: Snowflake },
  ): Promise<boolean>;

  /** Owner-only listing of a note's shares (bounded by maxSharesPerNote). */
  listShares(noteId: string, ownerUserId: Snowflake): Promise<readonly NoteShare[] | null>;
}
