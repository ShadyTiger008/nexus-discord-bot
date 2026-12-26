import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { lines, log: createLogger({ level: 'info', service: 'test' }, stream) };
}

describe('logger redaction', () => {
  it('redacts secrets at top level and nested', () => {
    const { log, lines } = capture();
    log.info(
      {
        token: 'sekret-tok-AAA',
        password: 'sekret-pw-BBB',
        config: { databaseUrl: 'postgres://u:sekret-db-CCC@h/db' },
      },
      'hello',
    );
    const out = lines.join('');
    for (const s of ['sekret-tok-AAA', 'sekret-pw-BBB', 'sekret-db-CCC'])
      expect(out).not.toContain(s);
    expect(out).toContain('[redacted]');
    expect(out).toContain('"service":"test"');
  });

  it('keeps user content and interaction tokens out of logged errors', () => {
    const { log, lines } = capture();
    const err = Object.assign(new Error('Unknown interaction'), {
      code: 10062,
      url: 'https://discord.com/api/v10/interactions/1/sekret-tok/callback',
      requestBody: { json: { content: 'sekret-note' } },
      detail: 'Failing row contains (sekret-row)',
      meta: { value: 'sekret-meta' },
    });
    const invalid = new Error('Invalid value: sekret-query');
    invalid.name = 'PrismaClientValidationError';
    log.error({ err }, 'failed');
    log.error({ err: invalid }, 'failed');
    log.error({ err: new Error('POST /webhooks/2/sekret-hook failed') }, 'failed');
    const out = lines.join('');
    expect(out).not.toContain('sekret');
    expect(out).toContain('10062');
    expect(out).toContain('Unknown interaction');
  });

  it('respects the level', () => {
    const { log, lines } = capture();
    log.debug('nope');
    expect(lines).toEqual([]);
  });
});
