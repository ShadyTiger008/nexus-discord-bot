import type { Snowflake } from '../snowflake.js';

export const NOTE_LIMITS = {
  maxPerUser: 2_000,
  maxSharesPerNote: 50,
  titleMax: 100,
  bodyMax: 4_000,
  queryMax: 100,
  pageSize: 10,
  autocompleteSize: 25,
  searchSize: 10,
} as const;

export type NoteVisibility = 'PRIVATE' | 'SHARED';
export type SharePermission = 'VIEW' | 'EDIT';
export type ShareTargetType = 'USER' | 'GUILD';
export type NoteAccess = 'OWNER' | 'EDIT' | 'VIEW';

export interface Note {
  readonly id: string;
  readonly ownerUserId: Snowflake;
  readonly title: string;
  readonly body: string;
  readonly visibility: NoteVisibility;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** List/search/autocomplete row. Never carries the full body. */
export interface NoteSummary {
  readonly id: string;
  readonly ownerUserId: Snowflake;
  readonly title: string;
  readonly preview: string;
  readonly updatedAt: Date;
}

export interface NoteShare {
  readonly noteId: string;
  readonly targetType: ShareTargetType;
  readonly targetId: Snowflake;
  readonly permission: SharePermission;
  readonly grantedBy: Snowflake;
  readonly createdAt: Date;
}

/**
 * A note the viewer may see, plus the share grants that apply to THIS viewer
 * (a USER share to them and/or a GUILD share to the server they act in).
 * The repository only returns a note when the viewer is the owner or holds a grant.
 */
export interface VisibleNote {
  readonly note: Note;
  readonly grants: readonly SharePermission[];
}

export interface NoteView {
  readonly note: Note;
  readonly access: NoteAccess;
}

export interface NoteCursor {
  readonly updatedAt: Date;
  readonly id: string;
}

export type ShareTarget =
  { readonly type: 'USER'; readonly userId: Snowflake } | { readonly type: 'GUILD' };
