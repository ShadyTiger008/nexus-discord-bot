import { describe, expect, it } from 'vitest';
import { connectionOptions } from './client.js';

describe('connectionOptions', () => {
  it('leaves local databases as they are', () => {
    const url = 'postgresql://u:p@localhost:5433/nexus';
    expect(connectionOptions(url)).toEqual({ connectionString: url });
  });

  it('forces verified TLS for remote hosts, ignoring URL downgrades', () => {
    const o = connectionOptions('postgresql://u:p@db.example.com:5432/x?sslmode=disable');
    expect(o.connectionString).not.toContain('sslmode');
    expect(o.ssl).toEqual({ rejectUnauthorized: true });
  });
});
