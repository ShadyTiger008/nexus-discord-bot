export type AppErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'RATE_LIMITED' | 'UNAVAILABLE';

/**
 * Expected, user-facing failure. `userMessage` is safe to show to end users:
 * it must never contain internals, ids of other tenants, or secrets.
 * Anything that is not an AppError is treated as a bug and logged.
 */
export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    readonly userMessage: string,
    options?: { cause?: unknown },
  ) {
    super(userMessage, options);
    this.name = 'AppError';
  }
}
