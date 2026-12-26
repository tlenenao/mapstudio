import { DataError } from '@mapstudio/data';
import { ApiFailure } from '../persistence/api.ts';
import { texts } from '../texts.ts';

/** Never the message of the server: only what the code says. */
export function messageOf(error: unknown): string {
  const { errors, refusals, unread } = texts.data;
  if (error instanceof ApiFailure) return error.code === 'unauthenticated' ? errors.token : unread;
  if (!(error instanceof DataError)) return errors.unexpected;
  return error.reason ? refusals[error.reason] : errors[error.code];
}
