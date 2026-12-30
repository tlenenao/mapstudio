import type { ApiError, ApiErrorCode } from '@mapstudio/core';
import type { z } from 'zod';

const STATUS: Record<ApiErrorCode, number> = {
  invalid: 400,
  unauthenticated: 401,
  forbidden: 403,
  'no-source-access': 403,
  'not-found': 404,
  conflict: 409,
  'in-use': 409,
  'too-large': 413,
  'map-refused': 422,
  'job-running': 409,
  'style-refused': 422,
  locked: 423,
  quota: 429,
  'export-quota': 429,
  'series-quota': 429,
  'assistant-quota': 429,
  'asset-quota': 409,
  'asset-count': 409,
  'storage-quota': 429,
  unreadable: 500,
  unsupported: 501,
  'jobs-off': 501,
  busy: 503,
  unavailable: 503,
  'export-timeout': 504,
};

/** The only errors whose content reaches the client. */
export class ApiFailure extends Error {
  override name = 'ApiFailure';
  readonly code: ApiErrorCode;
  readonly body: ApiError;
  readonly status: number;
  /** For the log only. */
  readonly reason: string;
  constructor(
    code: ApiErrorCode,
    // `status`: when that of the code is not the right one.
    {
      reason = code,
      status = STATUS[code],
      ...details
    }: Omit<ApiError, 'error'> & { reason?: string; status?: number } = {},
  ) {
    super(code);
    this.code = code;
    this.reason = reason;
    this.status = status;
    this.body = { error: code, ...details };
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
