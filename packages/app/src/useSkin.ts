import type { Auth } from '@mapstudio/auth';
import { useEffect, useState } from 'react';
import { createRequest } from './persistence/api.ts';
import { readSkin, skinTheme } from './theme.ts';

/** False while the skin of the definition is read. Not found, the page says so and has another one. */
export function useSkin(ref: string | undefined, auth: Auth): boolean {
  const [tried, setTried] = useState<string>();
  const isReady = ref === undefined || ref === tried || skinTheme(ref) !== null;
  useEffect(() => {
    if (isReady) return;
    let isCurrent = true;
    const end = () => isCurrent && setTried(ref);
    readSkin(createRequest({ auth, fetch, tab: crypto.randomUUID() }), ref).then(end, end);
    return () => {
      isCurrent = false;
    };
  }, [ref, isReady, auth]);
  return isReady;
}
