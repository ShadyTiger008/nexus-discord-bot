import { z } from 'zod';
import { viewerOf, type Actor } from '../actor.js';
import { AppError } from '../errors.js';
import type { Page } from '../page.js';
import { snowflakeSchema, type Snowflake } from '../snowflake.js';
import type { NoteRepository } from './ports.js';
import {
  NOTE_LIMITS,
  type Note,
  type NoteAccess,
  type NoteCursor,
  type NoteShare,
  type NoteSummary,
  type NoteView,
  type SharePermission,
  type ShareTarget,
  type VisibleNote,
} from './types.js';

const title = z.string().trim().min(1).max(NOTE_LIMITS.titleMax);
const body = z.string().min(1).max(NOTE_LIMITS.bodyMax);
const createSchema = z.object({ title, body });
const updateSchema = z
  .object({ title: title.optional(), body: body.optional() })
  .refine((v) => v.title !== undefined || v.body !== undefined, 'nothing to update');
const noteIdSchema = z.uuid();
const querySchema = z.string().trim().min(1).max(NOTE_LIMITS.queryMax);
const permissionSchema = z.enum(['VIEW', 'EDIT']);

const notFound = () => new AppError('NOT_FOUND', 'That note was not found.');
const invalid = (what: string) => new AppError('VALIDATION', `Invalid ${what}.`);

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw invalid(what);
  return r.data;
}

/** A malformed id is indistinguishable from a missing note (forged component ids). */
function parseNoteId(value: unknown): string {
  const r = noteIdSchema.safeParse(value);
  if (!r.success) throw notFound();
  return r.data;
}

/** Pure access decision from repository facts. */
export function accessOf(actor: Actor, visible: VisibleNote): NoteAccess {
  if (visible.note.ownerUserId === actor.userId) return 'OWNER';
  return visible.grants.includes('EDIT') ? 'EDIT' : 'VIEW';
}

export class NoteService {
  constructor(private readonly repo: NoteRepository) {}

  async create(actor: Actor, input: unknown): Promise<Note> {
    const data = parse(createSchema, input, 'note');
    const note = await this.repo.createWithinLimit(
      { ownerUserId: actor.userId, ...data },
      NOTE_LIMITS.maxPerUser,
    );
    if (note === null) {
      throw new AppError('VALIDATION', `You can store at most ${NOTE_LIMITS.maxPerUser} notes.`);
    }
    return note;
  }

  async get(actor: Actor, noteId: unknown): Promise<NoteView> {
    const visible = await this.repo.findVisible(parseNoteId(noteId), viewerOf(actor));
    if (visible === null) throw notFound();
    return { note: visible.note, access: accessOf(actor, visible) };
  }

  async update(actor: Actor, noteId: unknown, input: unknown): Promise<Note> {
    const id = parseNoteId(noteId);
    const patch = parse(updateSchema, input, 'note');
    // Edit rights are enforced in the repository predicate as well; the pre-check gives a clear
    // NOT_FOUND vs FORBIDDEN split only for notes the actor can already see.
    const visible = await this.repo.findVisible(id, viewerOf(actor));
    if (visible === null) throw notFound();
    if (accessOf(actor, visible) === 'VIEW') {
      throw new AppError('FORBIDDEN', 'You only have view access to this note.');
    }
    const updated = await this.repo.update(id, viewerOf(actor), patch);
    if (updated === null) throw notFound();
    return updated;
  }

  async delete(actor: Actor, noteId: unknown): Promise<void> {
    const id = parseNoteId(noteId);
    const visible = await this.repo.findVisible(id, viewerOf(actor));
    if (visible === null) throw notFound();
    if (accessOf(actor, visible) !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the owner can delete a note.');
    }
    if (!(await this.repo.deleteOwned(id, actor.userId))) throw notFound();
  }

  listOwned(
    actor: Actor,
    cursor: NoteCursor | null = null,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    return this.repo.listOwned(actor.userId, cursor, NOTE_LIMITS.pageSize);
  }

  listSharedWithMe(
    actor: Actor,
    cursor: NoteCursor | null = null,
  ): Promise<Page<NoteSummary, NoteCursor>> {
    return this.repo.listSharedWithMe(viewerOf(actor), cursor, NOTE_LIMITS.pageSize);
  }

  async search(actor: Actor, query: unknown): Promise<readonly NoteSummary[]> {
    const q = parse(querySchema, query, 'search query');
    return await this.repo.search(viewerOf(actor), q, NOTE_LIMITS.searchSize);
  }

  async autocomplete(actor: Actor, prefix: string): Promise<readonly NoteSummary[]> {
    // Never throws on odd input: autocomplete is typed live. Over-long prefixes are truncated.
    return this.repo.autocomplete(
      viewerOf(actor),
      prefix.trim().slice(0, NOTE_LIMITS.titleMax),
      NOTE_LIMITS.autocompleteSize,
    );
  }

  async share(
    actor: Actor,
    noteId: unknown,
    target: ShareTarget,
    permission: unknown = 'VIEW',
  ): Promise<void> {
    const id = parseNoteId(noteId);
    const perm: SharePermission = parse(permissionSchema, permission, 'permission');
    const { targetType, targetId } = this.resolveTarget(actor, target);
    const result = await this.repo.addShare(
      id,
      actor.userId,
      { targetType, targetId, permission: perm },
      NOTE_LIMITS.maxSharesPerNote,
    );
    if (result === 'NOT_FOUND') throw notFound();
    if (result === 'LIMIT') {
      throw new AppError(
        'VALIDATION',
        `A note can be shared with at most ${NOTE_LIMITS.maxSharesPerNote} targets.`,
      );
    }
  }

  async unshare(actor: Actor, noteId: unknown, target: ShareTarget): Promise<void> {
    const id = parseNoteId(noteId);
    const { targetType, targetId } = this.resolveTarget(actor, target);
    if (!(await this.repo.removeShare(id, actor.userId, { targetType, targetId }))) {
      throw notFound();
    }
  }

  async listShares(actor: Actor, noteId: unknown): Promise<readonly NoteShare[]> {
    const shares = await this.repo.listShares(parseNoteId(noteId), actor.userId);
    if (shares === null) throw notFound();
    return shares;
  }

  /**
   * GUILD targets are always the server the owner is acting in right now (never a free parameter),
   * so a note cannot be shared into a server the actor is not in.
   */
  private resolveTarget(
    actor: Actor,
    target: ShareTarget,
  ): { targetType: 'USER' | 'GUILD'; targetId: Snowflake } {
    if (target.type === 'GUILD') {
      if (actor.guildId === null) {
        throw new AppError('FORBIDDEN', 'Sharing with a server only works inside that server.');
      }
      return { targetType: 'GUILD', targetId: actor.guildId };
    }
    const userId = parse(snowflakeSchema, target.userId, 'user');
    if (userId === actor.userId) throw invalid('share target: you already own this note');
    return { targetType: 'USER', targetId: userId };
  }
}
