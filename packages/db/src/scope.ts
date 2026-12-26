import { isSnowflake, type Snowflake } from '@nexus/core';

/** Defence in depth: services validate, but a repository must never query with a malformed scope. */
export function scope(id: string): Snowflake {
  if (!isSnowflake(id)) throw new TypeError('scope id must be a Discord snowflake');
  return id;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed record id can never match a row; callers treat it as "not found". */
export function isUuid(id: string): boolean {
  return UUID.test(id);
}

/** Escape LIKE wildcards so user input is matched literally, then make it a prefix pattern. */
export function likePrefix(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&') + '%';
}
