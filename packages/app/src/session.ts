import { type Auth, AuthError, claimWithLocks, createAuth, randomText } from '@mapstudio/auth';
import {
  type AppConfig,
  type AppSettings,
  appConfigSchema,
  appSettingsSchema,
  CHARTER_SKIN,
  type Right,
} from '@mapstudio/core';
import type { DataSession } from './data/open.ts';

export type Started = {
  auth: Auth;
  config: AppConfig;
  // Why the sign-in that ends here failed. `auth` can start another one.
  failure: AuthError | null;
};
/** Of one person: a new one is opened for the next, so that no result passes from one to the other. */
export type Session = {
  auth: Auth;
  /** What this person may publish. The service checks it again. */
  rights: readonly Right[];
  /** The zonings have contours, and nothing says in which projection to draw them. */
  lacksProjection: boolean;
  /** The skin of a new infographic: the charter of the organisation, if there is one. */
  firstSkin: string;
  /** The service makes long jobs. Without it, nothing of them is loaded, asked for or shown. */
  jobs: boolean;
  /**
   * To call at each opening. Loads the data client and its cache, once, and reads the settings each time: a threshold
   * may have been published. Rejects if they cannot be read, and after a sign-out, even one that came meanwhile.
   */
  openData: () => Promise<DataSession>;
};

const RETURN = '/auth/callback';
/** Also the path of the route: an address that shows its screen without being the return would wait for ever. */
export const CALLBACK = /^\/auth\/callback\/?$/i;
const TIMEOUT_MS = 10_000;

// Beside the tokens, and never one of them: a person asked not to see the notice about the browser again.
const NOTICE = 'mapstudio.browser-notice';
export function isNoticeHidden(): boolean {
  try {
    return window.sessionStorage.getItem(NOTICE) !== null;
  } catch {
    return false;
  }
}
export function hideNotice(): void {
  try {
    window.sessionStorage.setItem(NOTICE, '1');
  } catch {
    // Refused by the browser: back at the next page.
  }
}

const ask = (path: string, headers: Record<string, string> = {}) =>
  fetch(path, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
async function read<T>(response: Response, schema: { parse(input: unknown): T }): Promise<T> {
  if (!response.ok) throw new Error(`The service answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Of this application, or the library: history.replaceState throws on the address of another origin. */
function ownAddress(returnTo: string | null): string {
  const url = URL.parse(returnTo ?? '/', location.origin);
  return url?.origin === location.origin && !CALLBACK.test(url.pathname) ? url.href : `${location.origin}/`;
}

async function start(): Promise<Started> {
  const config = await read(await ask('/api/config'), appConfigSchema);
  const auth = createAuth(
    { ...config, redirectUri: `${location.origin}${RETURN}` },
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
    if (CALLBACK.test(location.pathname)) history.replaceState(null, '', address);
  };
  try {
    const { returnTo } = await auth.init(location.href);
    leaveTo(ownAddress(returnTo));
    return { auth, config, failure: null };
  } catch (error) {
    leaveTo(RETURN);
    if (!(error instanceof AuthError)) throw error;
    return { auth, config, failure: error };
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

/** In words: the skins themselves would weigh on the library. */
export function firstSkinOf(skins: AppSettings['skins']): string {
  const charter = skins.find(({ id }) => id === CHARTER_SKIN);
  return charter ? `${charter.id}@${charter.version}` : 'editorial@1';
}

export async function openSession({ auth, config }: Pick<Started, 'auth' | 'config'>): Promise<Session> {
  const askWith = ({ token }: { token: string }) =>
    ask('/api/settings', { 'X-Esri-Authorization': `Bearer ${token}` });
  const readSettings = async () => {
    const fresh = await auth.freshToken();
    let response = await askWith(fresh);
    if (response.status === 401) response = await askWith(await auth.refresh(fresh.token));
    return read(response, appSettingsSchema);
  };
  const settings = await readSettings();
  const refuseSignedOut = () => {
    if (auth.getState().status === 'signed-out') throw new Error('The person signed out');
  };
  let opened: DataSession | null = null;
  const load = async () => {
    refuseSignedOut();
    if (opened) {
      await opened.renew();
      refuseSignedOut();
      return opened;
    }
    const [{ openData }, now] = await Promise.all([import('./data/open.ts'), readSettings()]);
    refuseSignedOut();
    opened = openData(auth, config, now, readSettings);
    return opened;
  };
  let opening: Promise<DataSession> | null = null;
  const openData = () => {
    opening ??= load().finally(() => {
      opening = null;
    });
    return opening;
  };
  const { rights, projection, zonings, skins, jobs } = settings;
  const firstSkin = firstSkinOf(skins);
  const lacksProjection = projection === null && zonings.some(({ hasShapes }) => hasShapes);
  return { auth, rights, lacksProjection, firstSkin, jobs, openData };
}
