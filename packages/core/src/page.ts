/** Keyset page: `nextCursor` is null on the last page. Never offset-based. */
export interface Page<T, C> {
  readonly items: readonly T[];
  readonly nextCursor: C | null;
}
