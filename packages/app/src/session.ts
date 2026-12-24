import {
  type Auth,
  AuthError,
  type AuthErrorCode,
  claimWithLocks,
  createAuth,
  randomText,
} from '@mapstudio/auth';
import { type AppConfig, type AppSettings, appConfigSchema, appSettingsSchema } from '@mapstudio/core';
import { createDataClient, type DataClient, DataError } from '@mapstudio/data';
import { QueryClient } from '@tanstack/react-query';

export type Started = {
  auth: Auth;
  config: AppConfig;
  returnTo: string | null;
  // Why the sign-in that ends here failed. `auth` can start another one.
  failure: AuthErrorCode | null;
};
/** Of one person: a new one is opened for the next, so that no result passes from one to the other. */
export type Session = {
  auth: Auth;
  settings: AppSettings;
  data: DataClient;
  // In memory only.
  cache: QueryClient;
};

const CALLBACK = '/auth/callback';
const TIMEOUT_MS = 10_000;

const ask = (path: string, headers: Record<string, string> = {}) =>
  fetch(path, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
async function read<T>(response: Response, schema: { parse(input: unknown): T }): Promise<T> {
  if (!response.ok) throw new Error(`The service answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Of this application, or the library: history.replaceState throws on the address of another origin. */
function ownAddress(returnTo: string | null): string {
  const url = URL.parse(returnTo ?? '/', location.origin);
  return url?.origin === location.origin && url.pathname !== CALLBACK ? url.href : `${location.origin}/`;
}

async function start(): Promise<Started> {
  const config = await read(await ask('/api/config'), appConfigSchema);
  const auth = createAuth(
    { ...config, redirectUri: `${location.origin}${CALLBACK}` },
    {
      fetch,
      storage: window.sessionStorage,
      now: Date.now,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      random: randomText,
      navigate: (url) => location.assign(url),
      claim: claimWithLocks(navigator.locks),
    },
  );
  // Replaced, not followed: neither the address nor the history keeps the code and the state.
  const leaveTo = (address: string) => {
    if (location.pathname === CALLBACK) history.replaceState(null, '', address);
  };
  try {
    const { returnTo } = await auth.init(location.href);
    leaveTo(ownAddress(returnTo));
    return { auth, config, returnTo, failure: null };
  } catch (error) {
    leaveTo(CALLBACK);
    if (!(error instanceof AuthError)) throw error;
    return { auth, config, returnTo: null, failure: error.code };
  }
}
let started: Promise<Started> | null = null;
/** Once for the page, whoever asks: an answer of the Portal is only read once. Rejects if the service is silent. */
export function startAuth(): Promise<Started> {
  started ??= start().catch((error) => {
    started = null;
    throw error;
  });
  return started;
}

const PASSING = ['unreachable', 'timeout'];

export async function openSession({ auth, config }: Pick<Started, 'auth' | 'config'>): Promise<Session> {
  const askWith = ({ token }: { token: string }) =>
    ask('/api/settings', { 'X-Esri-Authorization': `Bearer ${token}` });
  const fresh = await auth.freshToken();
  let response = await askWith(fresh);
  if (response.status === 401) response = await askWith(await auth.refresh(fresh.token));
  const settings = await read(response, appSettingsSchema);
  return {
    auth,
    settings,
    data: createDataClient({
      tokens: auth,
      // The settings only name the servers beside the Portal.
      trustedUrls: [config.portalUrl, ...settings.trustedUrls],
      now: Date.now,
    }),
    cache: new QueryClient({
      defaultOptions: {
        queries: {
          gcTime: 30 * 60_000,
          // Offline, a request must fail and say so, not wait without a word.
          networkMode: 'always',
          // Any other failure would come back the same.
          retry: (count, error) => count < 1 && error instanceof DataError && PASSING.includes(error.code),
        },
      },
    }),
  };
}

/** Ends once the Portal has answered, or not. The screen does not have to wait. */
export function signOut({ auth, cache }: Session): Promise<void> {
  const told = auth.signOut();
  // Aborts what is on its way: `auth` may have given its token a moment ago.
  cache.clear();
  return told;
}
