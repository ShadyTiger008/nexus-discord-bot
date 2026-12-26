import { describe, expect, it } from 'vitest';
import { AppError } from '@nexus/core';
import { clearable, parseDueDate } from './parse.js';

describe('parseDueDate', () => {
  it('parses a valid date as UTC midnight', () => {
    expect(parseDueDate('2026-12-31').toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(parseDueDate(' 2028-02-29 ').toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it.each([
    '',
    'tomorrow',
    '2026-13-01',
    '2026-02-31',
    '2026-2-3',
    '2026-12-31T10:00',
    '31-12-2026',
  ])('rejects %j', (raw) => {
    expect(() => parseDueDate(raw)).toThrow(AppError);
  });
});

describe('clearable', () => {
  it('absent = keep, dash = clear, otherwise parsed', () => {
    expect(clearable(null, (s) => s)).toBeUndefined();
    expect(clearable('-', (s) => s)).toBeNull();
    expect(clearable(' - ', (s) => s)).toBeNull();
    expect(clearable('x', (s) => s.toUpperCase())).toBe('X');
  });
});
