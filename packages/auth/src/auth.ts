import { createTokenStore } from './token-store.ts';

export type AuthConfig = { portalUrl: string; clientId: string; redirectUri: string };
export type FreshToken = { token: string; expiresAt: number; username: string };
// lost: the Portal refused to renew the session. The page and its unsaved work stay where they are.
export type AuthState = { status: 'signed-out' } | { status: 'signed-in' | 'lost'; username: string };
export type AuthDeps = {
  fetch: typeof fetch;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
  random: () => string;
  navigate: (url: string) => void;
  /** Holds a session for this tab until it closes. False: another open tab already holds it. */
  claim: (id: string) => Promise<boolean>;
};
export type AuthErrorCode = 'session-lost' | 'unavailable' | 'refused' | 'state-mismatch';
export class AuthError extends Error {
  override name = 'AuthError';
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode) {
    super(`auth: ${code}`);
    this.code = code;
  }
}
export type Auth = {
  /** To call once, with the address of the page. `returnTo` is set when it ends a sign-in. */
  init(url: string): Promise<{ returnTo: string | null }>;
  signIn(returnTo: string): Promise<void>;
  signOut(): Promise<void>;
  /** A token good for at least a few minutes, renewed first if needed. */
  freshToken(): Promise<FreshToken>;
  /** Forced renewal, after a server refused `rejected`. */
  refresh(rejected?: string): Promise<FreshToken>;
  getState(): AuthState;
  subscribe(listener: () => void): () => void;
};

const SESSION_MINUTES = 600;
const EARLY_MS = 5 * 60_000;
const SIGN_IN_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
const RETRY_MS = [1000, 3000];

type Tokens = { access_token: string; expires_in: number; username: string; refresh_token?: string };
class Refused extends Error {}

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
export const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));
/** For `AuthDeps.claim`. A reload frees the lock at once; a copy gives up after half a second. */
export const claimWithLocks = (locks: LockManager) => (id: string) =>
  new Promise<boolean>((resolve) => {
    locks
      .request(`mapstudio.tab.${id}`, { signal: AbortSignal.timeout(500) }, () => {
        resolve(true);
        // Never settles: the lock is held until the tab closes.
        return new Promise(() => {});
      })
      .catch(() => resolve(false));
  });
const challengeOf = async (verifier: string) =>
  base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

export function createAuth(config: AuthConfig, deps: AuthDeps): Auth {
  const store = createTokenStore(deps.storage);
  // Called without a receiver: browsers refuse `deps.fetch(...)`.
  const { fetch } = deps;
  const endpoint = `${config.portalUrl}/sharing/rest/oauth2`;
  const listeners = new Set<() => void>();
  let state: AuthState = { status: 'signed-out' };
  let current: (FreshToken & { renewAt: number }) | null = null;
  let renewing: Promise<FreshToken> | null = null;
  // Changes at each sign-in and sign-out: an answer to an older session is dropped.
  let session = 0;

  const setState = (next: AuthState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  async function post(path: string, params: Record<string, string>): Promise<unknown> {
    const response = await fetch(`${endpoint}/${path}`, {
      method: 'POST',
      body: new URLSearchParams({ f: 'json', client_id: config.clientId, ...params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      credentials: 'omit',
    });
    if (response.status >= 500 || response.status === 429) throw new Error('unavailable');
    const body = await response.json();
    const code = body?.error?.code ?? (response.ok ? undefined : response.status);
    if (code !== undefined) throw code >= 500 || code === 429 ? new Error('unavailable') : new Refused();
    return body;
  }
  async function requestTokens(params: Record<string, string>): Promise<Tokens> {
    const body = (await post('token', params)) as Partial<Tokens>;
    if (!body.access_token || !body.username || !((body.expires_in ?? 0) > 0))
      throw new Error('unexpected answer');
    return body as Tokens;
  }
  // Best effort: the local copies are already gone.
  const revoke = (refreshToken: string) =>
    post('revokeToken', { auth_token: refreshToken, token_type_hint: 'refresh_token' }).catch(() => {});
  function accept(tokens: Tokens, refreshToken: string, id: string): FreshToken {
    const now = deps.now();
    const lifetime = tokens.expires_in * 1000;
    const { access_token: token, username } = tokens;
    // Measured from the reception: the clock of the server does not count.
    const fresh = { token, username, expiresAt: now + lifetime };
    current = { ...fresh, renewAt: now + lifetime - Math.min(EARLY_MS, lifetime / 2) };
    store.write({ refreshToken: tokens.refresh_token ?? refreshToken, username, id });
    if (state.status !== 'signed-in' || state.username !== username)
      setState({ status: 'signed-in', username });
    return fresh;
  }
  function lose(username: string): AuthError {
    current = null;
    store.clear();
    setState({ status: 'lost', username });
    return new AuthError('session-lost');
  }
  async function renew(): Promise<FreshToken> {
    const mine = session;
    // Signed out: the stored session, if any, may belong to the tab this one was copied from.
    const saved = state.status === 'signed-in' ? store.read() : null;
    if (!saved) throw new AuthError('session-lost');
    for (let attempt = 0; ; attempt++) {
      let tokens: Tokens;
      try {
        tokens = await requestTokens({ grant_type: 'refresh_token', refresh_token: saved.refreshToken });
      } catch (error) {
        if (mine !== session) throw new AuthError('session-lost');
        if (error instanceof Refused) throw lose(saved.username);
        const delay = RETRY_MS[attempt];
        if (delay === undefined) throw new AuthError('unavailable');
        await deps.wait(delay);
        if (mine !== session) throw new AuthError('session-lost');
        continue;
      }
      if (mine !== session) {
        // Signed out meanwhile: a new refresh token would otherwise stay valid for hours.
        if (tokens.refresh_token) await revoke(tokens.refresh_token);
        throw new AuthError('session-lost');
      }
      return accept(tokens, saved.refreshToken, saved.id);
    }
  }
  const renewOnce = () => {
    if (renewing) return renewing;
    const mine: Promise<FreshToken> = renew().finally(() => {
      if (renewing === mine) renewing = null;
    });
    renewing = mine;
    return mine;
  };

  async function freshToken(): Promise<FreshToken> {
    const held = current;
    if (held && deps.now() < held.renewAt)
      return { token: held.token, username: held.username, expiresAt: held.expiresAt };
    try {
      return await renewOnce();
    } catch (error) {
      // The Portal is down but the token still works.
      if (
        held &&
        current === held &&
        (error as AuthError).code === 'unavailable' &&
        deps.now() < held.expiresAt
      ) {
        return { token: held.token, username: held.username, expiresAt: held.expiresAt };
      }
      throw error;
    }
  }

  return {
    async init(url) {
      const { searchParams } = new URL(url);
      const answered = searchParams.get('state');
      if (answered !== null) {
        const pending = store.takePending();
        if (!pending || pending.state !== answered || deps.now() - pending.at > SIGN_IN_MS) {
          throw new AuthError('state-mismatch');
        }
        const code = searchParams.get('code');
        if (!code) throw new AuthError('refused');
        const mine = ++session;
        renewing = null;
        let tokens: Tokens;
        try {
          tokens = await requestTokens({
            grant_type: 'authorization_code',
            code,
            redirect_uri: config.redirectUri,
            code_verifier: pending.verifier,
          });
        } catch (error) {
          throw new AuthError(error instanceof Refused ? 'refused' : 'unavailable');
        }
        const { refresh_token: refreshToken } = tokens;
        if (!refreshToken) throw new AuthError('refused');
        const id = deps.random();
        if (mine === session) await deps.claim(id);
        if (mine !== session) {
          // Signed out meanwhile, before or during the claim.
          await revoke(refreshToken);
          throw new AuthError('refused');
        }
        accept(tokens, refreshToken, id);
        return { returnTo: pending.returnTo };
      }
      const saved = store.read();
      if (!saved) return { returnTo: null };
      const mine = session;
      const claimed = await deps.claim(saved.id);
      if (mine !== session) {
        // Signed out during the claim: the storage is already empty.
        if (claimed) await revoke(saved.refreshToken);
      } else if (!claimed) {
        // A duplicated tab: with rotation, sharing the refresh token would end one of the two sessions.
        // Only this copy is erased. Nothing is revoked: the original tab still uses it.
        store.clear();
      } else {
        setState({ status: 'signed-in', username: saved.username });
        try {
          await renewOnce();
        } catch (error) {
          // Nothing is open yet: a refusal simply means signing in again.
          if ((error as AuthError).code === 'session-lost') setState({ status: 'signed-out' });
        }
      }
      return { returnTo: null };
    },
    async signIn(returnTo) {
      const pending = { state: deps.random(), verifier: deps.random(), returnTo, at: deps.now() };
      const url = new URL(`${endpoint}/authorize`);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        response_type: 'code',
        redirect_uri: config.redirectUri,
        state: pending.state,
        code_challenge: await challengeOf(pending.verifier),
        code_challenge_method: 'S256',
        expiration: String(SESSION_MINUTES),
      }).toString();
      store.writePending(pending);
      deps.navigate(url.href);
    },
    async signOut() {
      const saved = store.read();
      const held = state.status === 'signed-in';
      session++;
      current = null;
      renewing = null;
      store.clear();
      setState({ status: 'signed-out' });
      // Never revokes the session of the tab this one was copied from.
      if (saved && (held || (await deps.claim(saved.id)))) await revoke(saved.refreshToken);
    },
    freshToken,
    async refresh(rejected) {
      // Another caller already renewed the token that was refused.
      if (rejected !== undefined && current && current.token !== rejected) return freshToken();
      return renewOnce();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
