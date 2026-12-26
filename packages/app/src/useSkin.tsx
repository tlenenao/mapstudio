import type { Auth } from '@mapstudio/auth';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { createRequest } from './persistence/api.ts';
import { texts } from './texts.ts';
import { readSkin, skinTheme } from './theme.ts';

// Before another try, then twice as long each time.
const FIRST = 2000;
const LONGEST = 30_000;

/**
 * The page waits for its skin: in another one, it would be worked on and exported in the wrong colours. Gone, the page
 * says so and has another one. `unread`: what to show meanwhile, once a reading failed. It is tried again by itself.
 */
export function useSkin(ref: string | undefined, auth: Auth): { isReady: boolean; unread: ReactNode } {
  const [turn, setTurn] = useState(0);
  const [ended, setEnded] = useState<{ ref: string; failed: boolean }>();
  const last = ended?.ref === ref ? ended : undefined;
  const isReady = ref === undefined || skinTheme(ref) !== null || last?.failed === false;
  useEffect(() => {
    if (isReady) return;
    let isCurrent = true;
    let timer = 0;
    readSkin(createRequest({ auth, fetch, tab: crypto.randomUUID() }), ref).then(
      () => isCurrent && setEnded({ ref, failed: false }),
      () => {
        if (!isCurrent) return;
        setEnded({ ref, failed: true });
        timer = window.setTimeout(() => setTurn(turn + 1), Math.min(FIRST * 2 ** turn, LONGEST));
      },
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [ref, isReady, auth, turn]);
  const unread = !isReady && last && (
    <Banner tone="error" action={<Button onPress={() => setTurn(turn + 1)}>{texts.page.retry}</Button>}>
      {texts.page.unreadSkin}
    </Banner>
  );
  return { isReady, unread };
}
