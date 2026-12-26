export interface RateLimiter {
  /** Returns true if the call is allowed and records it; false if the key is over the limit. */
  tryConsume(key: string): boolean;
}

/**
 * Fixed-window, in-memory limiter. Memory is bounded: expired windows are swept lazily and the
 * map is hard-capped (oldest windows evicted first).
 * ponytail: per-process only; move to Redis when the bot is sharded or run in several replicas.
 */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {
    if (limit < 1 || windowMs < 1 || maxKeys < 1) throw new RangeError('invalid rate limit config');
  }

  tryConsume(key: string): boolean {
    const t = this.now();
    const w = this.windows.get(key);
    if (w === undefined || t - w.start >= this.windowMs) {
      this.makeRoom(t);
      this.windows.delete(key); // re-insert so Map order == window start order
      this.windows.set(key, { start: t, count: 1 });
      return true;
    }
    if (w.count >= this.limit) return false;
    w.count += 1;
    return true;
  }

  private makeRoom(t: number): void {
    if (this.windows.size < this.maxKeys) return;
    // Map order is window-start order, so expired windows are at the front.
    for (const [k, w] of this.windows) {
      if (t - w.start < this.windowMs) break;
      this.windows.delete(k);
    }
    // All remaining windows are live and the map is still full: evict oldest to keep the cap.
    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next();
      if (oldest.done) break;
      this.windows.delete(oldest.value);
    }
  }
}
