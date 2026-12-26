import { z } from 'zod';

/** Discord snowflake: 17-20 digit decimal string. Never a JS number (precision loss). */
export const snowflakeSchema = z.string().regex(/^\d{17,20}$/, 'invalid snowflake');
export type Snowflake = z.infer<typeof snowflakeSchema>;

export function isSnowflake(value: unknown): value is Snowflake {
  return snowflakeSchema.safeParse(value).success;
}
