import type { Auth } from '@mapstudio/auth';
import type { AppConfig, AppSettings } from '@mapstudio/core';
import { createDataClient, type DataClient, DataError } from '@mapstudio/data';
import { QueryClient } from '@tanstack/react-query';
import { learnSkins } from '../theme.ts';

export type DataSession = {
  auth: Auth;
  portalUrl: string;
  settings: AppSettings;
  data: DataClient;
  // In memory only.
  cache: QueryClient;
};

const passes = (error: unknown) =>
  error instanceof DataError && ['unreachable', 'timeout'].includes(error.code);

/** Only for `openSession`, which loads this module on demand: the library does without it. */
export function openData(auth: Auth, config: AppConfig, settings: AppSettings): DataSession {
  learnSkins([...settings.skins, ...settings.ownSkins]);
  const cache = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 30 * 60_000,
        // Offline, a request must fail and say so, not wait without a word.
        networkMode: 'always',
        // Any other failure would come back the same.
        retry: (count, error) => count < 1 && passes(error),
        // What is out of date, or failed. The cache only sees the return once mounted. With a value, a failure
        // is that of a renewal, which nobody sees: always tried again.
        refetchOnWindowFocus: ({ state: { data, error } }) => data !== undefined || !error || passes(error),
      },
    },
  });
  // Without it, a second attempt due in a hidden tab would never be made.
  cache.mount();
  // Also aborts what is on its way: `auth` may have given its token a moment ago.
  auth.subscribe(() => {
    if (auth.getState().status !== 'signed-out') return;
    cache.unmount();
    cache.clear();
  });
  const data = createDataClient({
    tokens: auth,
    // The settings only name the servers beside the Portal.
    trustedUrls: [config.portalUrl, ...settings.trustedUrls],
    now: Date.now,
    zonings: settings.zonings,
  });
  return { auth, portalUrl: config.portalUrl, settings, data, cache };
}
