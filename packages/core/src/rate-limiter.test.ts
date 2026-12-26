import { describe, expect, it } from 'vitest';
import { InMemoryRateLimiter } from './rate-limiter.js';

function make(limit = 2, windowMs = 1000, maxKeys = 100) {
  let t = 0;
  const limiter = new InMemoryRateLimiter(limit, windowMs, maxKeys, () => t);
  return { limiter, advance: (ms: number) => (t += ms) };
}

describe('InMemoryRateLimiter', () => {
  it('allows up to the limit then blocks', () => {
    const { limiter } = make(2);
    expect([1, 2, 3].map(() => limiter.tryConsume('u'))).toEqual([true, true, false]);
  });

  it('resets after the window', () => {
    const { limiter, advance } = make(1, 1000);
    expect(limiter.tryConsume('u')).toBe(true);
    expect(limiter.tryConsume('u')).toBe(false);
    advance(1000);
    expect(limiter.tryConsume('u')).toBe(true);
  });

  it('tracks keys independently', () => {
    const { limiter } = make(1);
    expect(limiter.tryConsume('a')).toBe(true);
    expect(limiter.tryConsume('b')).toBe(true);
    expect(limiter.tryConsume('a')).toBe(false);
  });

  it('stays bounded: evicts oldest live window when full (regression: unbounded map)', () => {
    const { limiter } = make(1, 1000, 2);
    limiter.tryConsume('a');
    limiter.tryConsume('b');
    limiter.tryConsume('c'); // evicts 'a'
    expect(limiter.tryConsume('b')).toBe(false); // still tracked
    expect(limiter.tryConsume('a')).toBe(true); // forgotten, fresh window
  });

  it('sweeps expired windows before evicting live ones', () => {
    const { limiter, advance } = make(1, 1000, 2);
    limiter.tryConsume('a');
    advance(1500);
    limiter.tryConsume('b');
    limiter.tryConsume('c'); // 'a' expired and is swept; 'b' stays
    expect(limiter.tryConsume('b')).toBe(false);
  });

  it('rejects invalid config', () => {
    expect(() => new InMemoryRateLimiter(0, 1000)).toThrow(RangeError);
  });
});
