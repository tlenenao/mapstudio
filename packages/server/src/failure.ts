import type { ApiError, ApiErrorCode } from '@mapstudio/core';
import type { z } from 'zod';

const STATUS: Record<ApiErrorCode, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'too-large': 413,
  'map-refused': 422,
  locked: 423,
  quota: 429,
  'export-quota': 429,
  unreadable: 500,
  unsupported: 501,
  busy: 503,
  unavailable: 503,
  'export-timeout': 504,
};

/** The only errors whose content reaches the client. */
export class ApiFailure extends Error {
  override name = 'ApiFailure';
  readonly code: ApiErrorCode;
  readonly body: ApiError;
  /** For the log only. */
  readonly reason: string;
  constructor(
    code: ApiErrorCode,
    { reason = code, ...details }: Omit<ApiError, 'error'> & { reason?: string } = {},
  ) {
    super(code);
    this.code = code;
    this.reason = reason;
    this.body = { error: code, ...details };
  }
  get status(): number {
    return STATUS[this.code];
  }
}

// Messages and properties of driver errors can hold a connection string: only a code or a class name is kept.
export function reasonOf(error: unknown): string {
  if (error instanceof ApiFailure) return error.reason;
  const { code, name, cause } = error as { code?: unknown; name?: string; cause?: { code?: unknown } };
  // A number is the old code of a DOMException, whose name says more.
  return [code, cause?.code].find((value) => typeof value === 'string') ?? name ?? 'unknown';
}

/** For everything received. The issues of Zod stay here: they may repeat a text of the person. */
export function parse<T extends z.ZodType>(
  schema: T,
  input: unknown,
  code: ApiErrorCode = 'invalid',
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiFailure(code);
  return result.data;
}
