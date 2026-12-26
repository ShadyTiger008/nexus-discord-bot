import { DiscordAPIError } from 'discord.js';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { AppError } from '@nexus/core';
import { createLogger } from '@nexus/shared';
import { toUserMessage } from './errors.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _e, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { lines, log: createLogger({ level: 'info', service: 't' }, stream) };
}

describe('toUserMessage', () => {
  it('shows AppError messages verbatim and does not log them', () => {
    const { log, lines } = capture();
    expect(toUserMessage(new AppError('FORBIDDEN', 'Nope.'), log)).toBe('Nope.');
    expect(lines).toEqual([]);
  });

  it('hides internals of unexpected errors, logs them with a matching ref', () => {
    const { log, lines } = capture();
    const msg = toUserMessage(new Error('connection to db.internal:5432 refused'), log);
    expect(msg).toMatch(/Something went wrong.*\(ref [0-9a-f]{8}\)/);
    expect(msg).not.toContain('db.internal');
    const ref = /ref ([0-9a-f]{8})/.exec(msg)?.[1];
    expect(lines.join('')).toContain(`"ref":"${ref}"`);
    expect(lines.join('')).toContain('"level":50');
  });

  it('handles missing Discord permissions gracefully (warn, not error)', () => {
    const { log, lines } = capture();
    const err = new DiscordAPIError(
      { message: 'Missing Permissions', code: 50013 },
      50013,
      403,
      'POST',
      'u',
      {},
    );
    expect(toUserMessage(err, log)).toMatch(/missing a permission/);
    expect(lines.join('')).toContain('"level":40');
  });
});
