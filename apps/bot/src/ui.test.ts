import { describe, expect, it } from 'vitest';
import { clip, safe } from './ui.js';

describe('safe()', () => {
  it('neutralizes markdown, masked links and mention tokens', () => {
    const out = safe('**bold** [click](https://evil.example) <@123456789012345678> @everyone', 500);
    expect(out).not.toContain('**bold**');
    expect(out).not.toMatch(/(?<!\\)\]\(https/);
    expect(out).not.toContain('<@1');
    expect(out).toContain('everyone'); // text kept; pings are blocked by allowedMentions
  });

  it('never exceeds the limit', () => {
    expect(safe('x'.repeat(5000), 3800).length).toBeLessThanOrEqual(3800);
    expect(clip('abc', 3)).toBe('abc');
    expect(clip('abcd', 3)).toBe('ab…');
  });
});
