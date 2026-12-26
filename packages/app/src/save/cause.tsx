import { Button } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { codeOf, type FailureCode } from '../persistence/api.ts';
import type { SaveView } from '../persistence/useSync.ts';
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
    case 'locked':
      return causes.locked;
    default:
      return causes.refused;
  }
}

/** Once open. Deleted elsewhere: what is shown exists only here. */
export const isGone = ({ failure, state }: SaveView): boolean =>
  failure === 'not-found' || state.failure === 'not-found';

/** What failed, and what to do, on a screen that holds no work. */
export function problemOf(error: unknown, textOf: (cause: string) => string, action?: ReactNode) {
  const code = codeOf(error);
  if (code !== 'unauthenticated') return { text: textOf(causeOf(code)), action };
  // Nothing to lose here: loading the page again leads to the sign-in.
  const signIn = <Button onPress={() => location.reload()}>{texts.session.signIn}</Button>;
  return { text: texts.session.failures['session-lost'], action: signIn };
}
