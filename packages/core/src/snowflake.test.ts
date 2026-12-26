import { describe, expect, it } from 'vitest';
import { isSnowflake } from './snowflake.js';

describe('isSnowflake', () => {
  it.each(['12345678901234567', '123456789012345678', '12345678901234567890'])('accepts %s', (v) =>
    expect(isSnowflake(v)).toBe(true),
  );
  it.each([
    '',
    '123',
    "1' OR '1'='1",
    '1234567890123456a',
    '123456789012345678901',
    12345678901234567n,
    1.2e17,
    null,
  ])('rejects %s', (v) => expect(isSnowflake(v)).toBe(false));
});
