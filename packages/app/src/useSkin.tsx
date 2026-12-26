import type { Auth } from '@mapstudio/auth';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { codeOf, createRequest, type FailureCode } from './persistence/api.ts';
import { signInAgain } from './persistence/leave.ts';
import { texts } from './texts.ts';
import { readSkin, skinTheme } from './theme.ts';

// Before another try, then twice as long each time.
const FIRST = 2000;
const LONGEST = 30_000;
/** Asking again would have the same answer, until the person signs in again. */
const isRefused = (code: FailureCode | null | undefined) =>
  code === 'unauthenticated' || code === 'forbidden';

/**
 * The page waits for its skin: in another one, it would be worked on and exported in the wrong colours. Gone, the page
 * says so and has another one. `unread`: what to show meanwhile, once a reading failed. It is tried again by itself.
 */
export function useSkin(ref: string | undefined, auth: Auth): { isReady: boolean; unread: ReactNode } {
  const [turn, setTurn] = useState(0);
  const [ended, setEnded] = useState<{ ref: string; failure: FailureCode | null }>();
  const last = ended?.ref === ref ? ended : undefined;
  const isReady = ref === undefined || skinTheme(ref) !== null || last?.failure === null;
  useEffect(() => {
    if (isReady) return;
    let isCurrent = true;
    let timer = 0;
    readSkin(createRequest({ auth, fetch, tab: crypto.randomUUID() }), ref).then(
      () => isCurrent && setEnded({ ref, failure: null }),
      (error) => {
        if (!isCurrent) return;
        const failure = codeOf(error);
        setEnded({ ref, failure });
        if (isRefused(failure)) return;
        timer = window.setTimeout(() => setTurn(turn + 1), Math.min(FIRST * 2 ** turn, LONGEST));
      },
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [ref, isReady, auth, turn]);
  const [cannotLeave, setCannotLeave] = useState(false);
  const signIn = () => {
    setCannotLeave(false);
    signInAgain(auth, location.pathname + location.search).catch(() => setCannotLeave(true));
  };
  const { page, session } = texts;
  const unread =
    !isReady &&
    last &&
    (isRefused(last.failure) ? (
      <Banner tone="error" action={<Button onPress={signIn}>{session.signInAgain}</Button>}>
        {last.failure === 'forbidden' ? page.refusedSkin : page.lostSkin}
        {cannotLeave && ` ${session.failures.unavailable}`}
      </Banner>
    ) : (
      <Banner tone="error" action={<Button onPress={() => setTurn(turn + 1)}>{page.retry}</Button>}>
        {page.unreadSkin}
      </Banner>
    ));
  return { isReady, unread };
}
