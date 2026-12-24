import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { type AuthDeps, claimWithLocks, createAuth, randomText } from './auth.ts';
import { createOAuthServer, type OAuthOptions, PORTAL } from './testing/oauth-server.ts';

const APP = 'https://app.example/auth/callback';

function setup(options: Partial<OAuthOptions> = {}) {
  const server = createOAuthServer(options);
  const items = new Map<string, string>();
  const tab = { now: Date.UTC(2026, 0, 15, 10), waits: [] as number[], address: '' };
  const deps = {
    fetch: server.fetch,
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
    now: () => tab.now,
    wait: async (ms: number) => void tab.waits.push(ms),
    random: randomText,
    navigate: (url: string) => {
      tab.address = url;
    },
  };
  // `claim` false: the tab is a copy of another one, still open.
  const open = (claim: boolean | Promise<boolean> = true, others: Partial<AuthDeps> = {}) =>
    createAuth(
      { portalUrl: PORTAL, clientId: 'mapstudio', redirectUri: APP },
      { ...deps, claim: async () => claim, ...others },
    );
  return { server, items, tab, open };
}
async function signedIn(options: Partial<OAuthOptions> = {}) {
  const context = setup(options);
  const auth = context.open();
  await auth.signIn('/e/abc');
  const result = await auth.init(context.server.authorize(context.tab.address));
  return { ...context, auth, result };
}
const minutes = (n: number) => n * 60_000;
const renewals = (server: ReturnType<typeof createOAuthServer>) =>
  server.calls.filter(({ params }) => params.grant_type === 'refresh_token').length;

test('signs in with PKCE and returns to the page', async () => {
  const { tab, items, auth, result } = await signedIn();
  const query = new URL(tab.address).searchParams;
  expect(query.get('code_challenge_method')).toBe('S256');
  expect(query.get('expiration')).toBe('600');
  expect(result).toEqual({ returnTo: '/e/abc' });
  expect(auth.getState()).toEqual({ status: 'signed-in', username: 'demo' });
  expect([...items.keys()]).toEqual(['mapstudio.session']);
  // The access token is only kept in memory.
  expect(JSON.stringify([...items]).includes('access-')).toBe(false);
});
test('refuses an unknown, replayed or late answer', async () => {
  const { server, tab, open } = setup();
  const auth = open();
  await expect(auth.init(`${APP}?code=x&state=forged`)).rejects.toMatchObject({ code: 'state-mismatch' });
  await auth.signIn('/');
  const back = server.authorize(tab.address);
  await auth.init(back);
  await expect(auth.init(back)).rejects.toMatchObject({ code: 'state-mismatch' });
  await auth.signIn('/');
  tab.now += minutes(11);
  await expect(auth.init(server.authorize(tab.address))).rejects.toMatchObject({ code: 'state-mismatch' });
});
test('refuses a forged answer while a sign-in is pending', async () => {
  const { server, tab, open } = setup();
  const auth = open();
  await auth.signIn('/');
  const back = new URL(server.authorize(tab.address));
  back.searchParams.set('state', 'forged');
  await expect(auth.init(back.href)).rejects.toMatchObject({ code: 'state-mismatch' });
  expect([server.calls.length, auth.getState().status]).toEqual([0, 'signed-out']);
});
test('renews early, once for simultaneous callers', async () => {
  const { server, tab, auth } = await signedIn();
  tab.now += minutes(24);
  expect((await auth.freshToken()).token).toBe('access-2');
  tab.now += minutes(2);
  const tokens = await Promise.all([auth.freshToken(), auth.freshToken(), auth.refresh('access-2')]);
  expect(new Set(tokens.map(({ token }) => token)).size).toBe(1);
  expect(renewals(server)).toBe(1);
  expect(tokens[0]?.expiresAt).toBe(tab.now + minutes(30));
});
test.each<OAuthOptions['rotation']>(['none', 'soft', 'strict'])(
  'reloads the page, rotation %s',
  async (rotation) => {
    const { auth, tab, open } = await signedIn({ rotation });
    for (let i = 0; i < 3; i++) {
      tab.now += minutes(29);
      await auth.freshToken();
    }
    const reloaded = open();
    expect(await reloaded.init('https://app.example/e/abc')).toEqual({ returnTo: null });
    expect(reloaded.getState()).toEqual({ status: 'signed-in', username: 'demo' });
  },
);
test.each<OAuthOptions['failure']>(['http-500', 'json-500', 'network'])(
  'survives an outage: %s',
  async (failure) => {
    const { server, tab, auth } = await signedIn();
    server.options.failure = failure;
    tab.now += minutes(26);
    expect((await auth.freshToken()).token).toBe('access-2');
    expect(tab.waits).toEqual([1000, 3000]);
    tab.now += minutes(5);
    await expect(auth.freshToken()).rejects.toMatchObject({ code: 'unavailable' });
    expect(auth.getState().status).toBe('signed-in');
    server.options.failure = 'none';
    expect((await auth.freshToken()).token).toBe('access-3');
  },
);
test('a refusal loses the session without leaving the page', async () => {
  const { server, tab, items, auth } = await signedIn();
  const before = tab.address;
  let notified = 0;
  auth.subscribe(() => {
    notified += 1;
  });
  server.options.failure = 'refused';
  await expect(auth.refresh()).rejects.toMatchObject({ code: 'session-lost' });
  expect([auth.getState(), notified, tab.address, items.size]).toEqual([
    { status: 'lost', username: 'demo' },
    1,
    before,
    0,
  ]);
  expect(renewals(server)).toBe(1);
});
test('a refused token is renewed once, even if it looked fresh', async () => {
  const { server, auth } = await signedIn();
  const { token } = await auth.freshToken();
  const renewed = await auth.refresh(token);
  expect(renewed.token).not.toBe(token);
  expect((await auth.refresh(token)).token).toBe(renewed.token);
  expect(renewals(server)).toBe(1);
});
test('signing out during a renewal does not bring the session back', async () => {
  const { server, items, auth } = await signedIn();
  const renewal = auth.refresh();
  const out = auth.signOut();
  await expect(renewal).rejects.toMatchObject({ code: 'session-lost' });
  await out;
  expect([auth.getState().status, items.size]).toEqual(['signed-out', 0]);
  expect(server.calls.at(-1)).toMatchObject({ path: 'revokeToken', params: { auth_token: 'refresh-2' } });
  await expect(auth.freshToken()).rejects.toMatchObject({ code: 'session-lost' });
});
test.each<OAuthOptions['rotation']>(['soft', 'strict'])(
  'signing out during a renewal leaves no live refresh token, rotation %s',
  async (rotation) => {
    const { server, items, auth } = await signedIn({ rotation });
    const renewal = auth.refresh();
    await Promise.all([auth.signOut(), expect(renewal).rejects.toMatchObject({ code: 'session-lost' })]);
    expect([[...server.refreshTokens], items.size]).toEqual([[], 0]);
  },
);
test('signing out while a sign-in ends leaves no live refresh token', async () => {
  const { server, items, tab, open } = setup();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const auth = open(promise);
  await auth.signIn('/');
  const ending = auth.init(server.authorize(tab.address));
  await expect.poll(() => server.refreshTokens.size).toBe(1);
  await auth.signOut();
  resolve(true);
  await expect(ending).rejects.toMatchObject({ code: 'refused' });
  expect([auth.getState().status, items.size, [...server.refreshTokens]]).toEqual(['signed-out', 0, []]);
});
test('a duplicated tab signs in again and leaves the original alone', async () => {
  const { server, items, auth, open } = await signedIn({ rotation: 'strict' });
  const calls = server.calls.length;
  const saved = [...items];
  const copy = open(false);
  expect(await copy.init('https://app.example/e/abc')).toEqual({ returnTo: null });
  expect([copy.getState().status, items.size, server.calls.length]).toEqual(['signed-out', 0, calls]);
  // The storage of each tab is its own.
  for (const [key, value] of saved) items.set(key, value);
  expect((await auth.refresh()).username).toBe('demo');
});
test('one tab at a time holds a session', async () => {
  const held = new Set<string>();
  const locks = {
    request: (name: string, options: { signal: AbortSignal }, use: () => Promise<void>) => {
      if (held.has(name))
        return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason));
        });
      held.add(name);
      return use();
    },
  } as unknown as LockManager;
  const claim = claimWithLocks(locks);
  expect([await claim('a'), await claim('b'), await claim('a')]).toEqual([true, true, false]);
  expect([...held]).toEqual(['mapstudio.tab.a', 'mapstudio.tab.b']);
});
test('signs out even when the Portal is down', async () => {
  const { server, auth } = await signedIn();
  server.options.failure = 'network';
  await auth.signOut();
  expect(auth.getState()).toEqual({ status: 'signed-out' });
});
test('opens signed out when the stored session is refused, signed in when the Portal is down', async () => {
  const { server, open } = await signedIn();
  server.options.failure = 'http-500';
  const offline = open();
  await offline.init('https://app.example/');
  expect(offline.getState().status).toBe('signed-in');
  server.options.failure = 'refused';
  const refused = open();
  await refused.init('https://app.example/');
  expect(refused.getState()).toEqual({ status: 'signed-out' });
});
test.each([true, false])('signing out while a reload claims its session, claim %s', async (granted) => {
  const { server, items, open } = await signedIn();
  const { promise, resolve: answer } = Promise.withResolvers<boolean>();
  // As with a real lock: once held by `init`, it is not granted again.
  const answers = [promise, Promise.resolve(false)];
  const reloaded = open(true, { claim: async () => answers.shift() ?? false });
  const states: string[] = [];
  reloaded.subscribe(() => states.push(reloaded.getState().status));
  const opening = reloaded.init('https://app.example/');
  const out = reloaded.signOut();
  expect(items.size).toBe(0);
  answer(granted);
  await Promise.all([opening, out]);
  expect(new Set(states)).toEqual(new Set(['signed-out']));
  expect(renewals(server)).toBe(0);
  // Not granted: the session belongs to the original tab, which keeps it.
  expect(server.refreshTokens.size).toBe(granted ? 0 : 1);
});
test('a tab does not use a session before it holds it', async () => {
  const { server, open } = await signedIn({ rotation: 'strict' });
  const { promise, resolve: answer } = Promise.withResolvers<boolean>();
  const copy = open(promise);
  const opening = copy.init('https://app.example/');
  await expect(copy.freshToken()).rejects.toMatchObject({ code: 'session-lost' });
  await expect(copy.refresh()).rejects.toMatchObject({ code: 'session-lost' });
  answer(false);
  await opening;
  expect(renewals(server)).toBe(0);
});
test.each([
  { tab: 'a copy', holds: false, left: 1 },
  { tab: 'the only tab', holds: true, left: 0 },
])('signing out after a failed sign-in revokes only a session of its own: $tab', async ({ holds, left }) => {
  const { server, items, open } = await signedIn();
  const auth = open(holds);
  await expect(auth.init(`${APP}?code=x&state=forged`)).rejects.toMatchObject({ code: 'state-mismatch' });
  await auth.signOut();
  expect([items.size, server.refreshTokens.size]).toEqual([0, left]);
});
test('signing out between two attempts sends no other renewal', async () => {
  const { server, items, open } = await signedIn();
  const { promise, resolve: resume } = Promise.withResolvers<void>();
  const auth = open(true, { wait: () => promise });
  server.options.failure = 'network';
  const opening = auth.init('https://app.example/');
  await expect.poll(() => renewals(server)).toBe(1);
  server.options.failure = 'none';
  await auth.signOut();
  resume();
  await opening;
  expect([renewals(server), auth.getState().status, items.size]).toEqual([1, 'signed-out', 0]);
});
test('a refusal that arrives after signing out changes nothing', async () => {
  const { server, auth } = await signedIn();
  server.options.failure = 'refused';
  const renewal = auth.refresh();
  await Promise.all([auth.signOut(), expect(renewal).rejects.toMatchObject({ code: 'session-lost' })]);
  expect(auth.getState()).toEqual({ status: 'signed-out' });
});
test('a late complaint about an old token does not bring back an expired one', async () => {
  const { tab, auth } = await signedIn();
  const { token } = await auth.freshToken();
  await auth.refresh(token);
  tab.now += minutes(31);
  expect((await auth.refresh(token)).expiresAt).toBe(tab.now + minutes(30));
});
test('a full storage does not renew twice', async () => {
  const { server, open, items } = await signedIn({ rotation: 'strict' });
  const auth = open(true, {
    storage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: () => {
        throw new Error('full');
      },
      removeItem: (key) => void items.delete(key),
    },
  });
  await auth.init('https://app.example/').catch(() => {});
  expect([renewals(server), auth.getState().status]).toEqual([1, 'signed-in']);
});
test('calls fetch as browsers require, without a receiver, and with a time limit', async () => {
  const { server, tab, open } = setup();
  const auth = open(true, {
    fetch: function (this: unknown, ...args: Parameters<typeof fetch>) {
      if (this !== undefined) throw new TypeError('Illegal invocation');
      expect(args[1]?.signal).toBeInstanceOf(AbortSignal);
      return server.fetch(...args);
    },
  });
  await auth.signIn('/');
  await auth.init(server.authorize(tab.address));
  expect(auth.getState().status).toBe('signed-in');
});
test('errors and addresses carry no secret', async () => {
  const { server, tab, items, open } = setup();
  const auth = open();
  await auth.signIn('/');
  const { state, verifier } = JSON.parse(items.get('mapstudio.sign-in') ?? '');
  expect(tab.address).not.toContain(verifier);
  const back = server.authorize(tab.address);
  server.options.failure = 'refused';
  const error = await auth.init(back).catch((reason: Error) => reason);
  expect(error).toMatchObject({ message: 'auth: refused' });
  expect((error as Error).cause).toBeUndefined();
  for (const secret of [state, verifier, 'code-1']) expect(JSON.stringify(error)).not.toContain(secret);
  // Requests are POSTs without a query.
  expect(server.calls).toMatchObject([{ path: 'token', method: 'POST', query: '' }]);
});
test('the stored session is only touched in one place', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const sources = globSync('packages/*/src/**/*.{ts,tsx}', { cwd: root }).filter(
    (file) => !/\.test\.tsx?$/.test(file),
  );
  const naming = (pattern: RegExp) =>
    sources.filter((file) => pattern.test(readFileSync(resolve(root, file), 'utf8')));
  const store = 'packages/auth/src/token-store.ts';
  // session.ts comes with task 1.12: it hands window.sessionStorage to createAuth.
  const places = naming(/sessionStorage|mapstudio\.session/);
  expect(places).toContain(store);
  expect(places.filter((file) => file !== store && file !== 'packages/app/src/session.ts')).toEqual([]);
  expect(naming(/localStorage/)).toEqual([]);
});
