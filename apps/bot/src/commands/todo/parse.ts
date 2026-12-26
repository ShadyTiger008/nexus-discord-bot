import { AppError } from '@nexus/core';

/** `YYYY-MM-DD` (UTC midnight). Rejects impossible dates such as 2026-02-31. */
export function parseDueDate(raw: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (m) {
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(`${m[1]}-${m[2]}-${m[3]}`)) {
      return d;
    }
  }
  throw new AppError('VALIDATION', 'Use the date format YYYY-MM-DD, for example 2026-12-31.');
}

/** For optional text options in `/todo edit`: absent = keep, `-` = clear, otherwise the value. */
export function clearable<T>(raw: string | null, parse: (s: string) => T): T | null | undefined {
  if (raw === null) return undefined;
  return raw.trim() === '-' ? null : parse(raw);
}
