import type { FailureCode } from '../persistence/api.ts';
import { texts } from '../texts.ts';

const { causes } = texts.save;
/** Why a call failed, after a colon. */
export function causeOf(code: FailureCode | null): string {
  switch (code) {
    case null:
    case 'offline':
    case 'unavailable':
      return causes.silent;
    case 'unauthenticated':
      return causes.session;
    case 'quota':
      return causes.quota;
    case 'too-recent':
      return causes.recent;
    default:
      return causes.refused;
  }
}
