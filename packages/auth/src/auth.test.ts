import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { type AuthDeps, claimWithLocks, createAuth, randomText } from './auth.ts';
import { createOAuthServer, type OAuthOptions, PORTAL } from './testing/oauth-server.ts';

const APP = 'https://app.example/auth/callback';

function setup(options: Partial<OAuthOptions> = {}) {
  const server = createOAuthServer(options);
  const items = new Map<string, string>();
  const tab = { now: Date.UTC(2026, 0, 15, 10), waits: [] as number[], address: '', full: false };
  const deps = {
    fetch: server.fetch,
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (tab.full) throw new DOMException('full', 'QuotaExceededError');
        items.set(key, value);
      },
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
test.each(['denied', 'refused', 'http-500'] as const)(
  'a sign-in that fails (%s) names the page that asked',
  async (failure) => {
    const { server, tab, open } = setup({ failure });
    const auth = open();
    await auth.signIn('/e/abc');
    await expect(auth.init(server.authorize(tab.address))).rejects.toMatchObject({
      code: failure === 'http-500' ? 'unavailable' : 'refused',
      returnTo: '/e/abc',
    });
  },
);
test('a refusal without a state is still a refusal', async () => {
  const { open } = setup();
  const auth = open();
  await auth.signIn('/e/abc');
  await expect(auth.init(`${APP}?error=access_denied`)).rejects.toMatchObject({
    code: 'refused',
    returnTo: '/e/abc',
  });
  await expect(auth.init('https://app.example/e/abc?error=x')).resolves.toEqual({ returnTo: null });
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
test('renews early, in the background, once for simultaneous callers', async () => {
  const { server, tab, auth } = await signedIn();
  tab.now += minutes(24);
  expect((await auth.freshToken()).token).toBe('access-2');
  expect(renewals(server)).toBe(0);
  tab.now += minutes(2);
  const tokens = await Promise.all([auth.freshToken(), auth.freshToken(), auth.refresh('access-2')]);
  expect(tokens.map(({ token }) => token)).toEqual(['access-2', 'access-2', 'access-3']);
  expect(await auth.freshToken()).toEqual(tokens[2]);
  expect(renewals(server)).toBe(1);
  expect(tokens[2]?.expiresAt).toBe(tab.now + minutes(30));
});
test('close to the end, simultaneous callers wait for the same renewal', async () => {
  const { server, tab, auth } = await signedIn();
  tab.now += minutes(28);
  const tokens = await Promise.all([auth.freshToken(), auth.freshToken(), auth.refresh('access-2')]);
  expect(tokens.map(({ token }) => token)).toEqual(['access-3', 'access-3', 'access-3']);
  expect(renewals(server)).toBe(1);
});
test('a Portal that hangs does not hold back a valid token', async () => {
  const { server, tab, open } = await signedIn();
  let hangs = false;
  const auth = open(true, {
    fetch: (...args) => (hangs ? new Promise(() => {}) : server.fetch(...args)),
  });
  await auth.init('https://app.example/');
  hangs = true;
  tab.now += minutes(26);
  const answer = await Promise.race([auth.freshToken(), new Promise((end) => setTimeout(end, 200, 'late'))]);
  expect(answer).toMatchObject({ token: 'access-3' });
});
test('a refusal in the background is notified', async () => {
  const { server, tab, items, auth } = await signedIn();
  const states: string[] = [];
  auth.subscribe(() => states.push(auth.getState().status));
  server.options.failure = 'refused';
  tab.now += minutes(26);
  expect((await auth.freshToken()).token).toBe('access-2');
  await expect.poll(() => states).toEqual(['lost']);
  expect(items.size).toBe(0);
  await expect(auth.freshToken()).rejects.toMatchObject({ code: 'session-lost' });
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
    const valid = async () => expect((await auth.freshToken()).token).toBe('access-2');
    tab.now += minutes(26);
    await valid();
    expect(tab.waits).toEqual([]);
    // Joins the renewal started in the background.
    await expect(auth.refresh('access-2')).rejects.toMatchObject({ code: 'unavailable' });
    expect(tab.waits).toEqual([1000, 3000]);
    // No other series of attempts for a while.
    for (let i = 0; i < 3; i++) await valid();
    expect(renewals(server)).toBe(3);
    // Second half of the window: the caller waits, for one series only.
    tab.now += minutes(2);
    await valid();
    expect([renewals(server), tab.waits.length]).toEqual([6, 4]);
    await valid();
    expect(renewals(server)).toBe(6);
    // Expired: one series, single attempts for 30 seconds, then a series again.
    tab.now += minutes(3);
    for (const total of [9, 10, 13]) {
      await expect(auth.freshToken()).rejects.toMatchObject({ code: 'unavailable' });
      expect(renewals(server)).toBe(total);
      tab.now += 20_000;
    }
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
test('a full storage keeps the session of this page', async () => {
  const { server, tab, items, auth } = await signedIn({ rotation: 'strict' });
  tab.full = true;
  for (let i = 0; i < 2; i++) {
    tab.now += minutes(29);
    expect((await auth.freshToken()).expiresAt).toBe(tab.now + minutes(30));
  }
  expect([renewals(server), auth.getState().status]).toEqual([2, 'signed-in']);
  // The stored copy is out of date: a reload must not send it.
  expect(items.size).toBe(0);
  await auth.signOut();
  expect([...server.refreshTokens]).toEqual([]);
});
test('a sign-in ends with a full storage', async () => {
  const { server, tab, open } = setup({ rotation: 'strict' });
  const auth = open();
  await auth.signIn('/e/abc');
  tab.full = true;
  expect(await auth.init(server.authorize(tab.address))).toEqual({ returnTo: '/e/abc' });
  expect(auth.getState()).toEqual({ status: 'signed-in', username: 'demo' });
  expect((await auth.refresh()).token).toBe('access-3');
});
test.each([true, false])(
  'a storage emptied elsewhere does not end the session, reloaded %s',
  async (reload) => {
    const { server, items, open, auth: first } = await signedIn({ rotation: 'strict' });
    const auth = reload ? open() : first;
    server.options.failure = 'network';
    if (reload) await auth.init('https://app.example/');
    items.clear();
    server.options.failure = 'none';
    await auth.refresh();
    expect([auth.getState().status, items.size]).toEqual(['signed-in', 1]);
    items.clear();
    await auth.signOut();
    expect([...server.refreshTokens]).toEqual([]);
  },
);
test('a listener that throws does not prevent the revocation', async () => {
  const { server, auth } = await signedIn();
  auth.subscribe(() => {
    throw new Error('listener');
  });
  await expect(auth.signOut()).rejects.toThrow('listener');
  await expect.poll(() => server.refreshTokens.size).toBe(0);
});
test.each([
  { body: '<h1>Forbidden</h1>', status: 403, state: 'signed-in' },
  { body: '{"message":"not found"}', status: 404, state: 'signed-in' },
  { body: '{"error":"invalid_grant"}', status: 400, state: 'signed-out' },
  { body: '{"error":{"code":498}}', status: 200, state: 'signed-out' },
])('only an answer with an error is a refusal: $status $body', async ({ body, status, state }) => {
  const { open } = await signedIn();
  const auth = open(true, { fetch: async () => new Response(body, { status }) });
  await auth.init('https://app.example/');
  expect(auth.getState().status).toBe(state);
});
test.each(['https://app.example/e/abc', 'https://other.example/auth/callback'])(
  'a `state` at another address is not an answer: %s',
  async (address) => {
    const { server, tab, open } = setup();
    const auth = open();
    await auth.signIn('/');
    expect(await auth.init(`${address}?code=x&state=forged`)).toEqual({ returnTo: null });
    // The sign-in can still end.
    expect(await auth.init(server.authorize(tab.address))).toEqual({ returnTo: '/' });
  },
);
test('signing out cancels a sign-in', async () => {
  const { server, items, tab, open } = setup();
  const auth = open();
  await auth.signIn('/');
  const back = server.authorize(tab.address);
  await auth.signOut();
  expect(items.size).toBe(0);
  await expect(auth.init(back)).rejects.toMatchObject({ code: 'state-mismatch' });
  tab.address = '';
  const starting = auth.signIn('/');
  await auth.signOut();
  await starting;
  expect([tab.address, items.size]).toEqual(['', 0]);
});
test('signing out during the first renewal is notified once', async () => {
  const { server, open } = await signedIn();
  const { promise, resolve: answer } = Promise.withResolvers<void>();
  const auth = open(true, { fetch: (...args) => promise.then(() => server.fetch(...args)) });
  const states: string[] = [];
  auth.subscribe(() => {
    states.push(auth.getState().status);
  });
  const opening = auth.init('https://app.example/');
  await expect.poll(() => states).toEqual(['signed-in']);
  const out = auth.signOut();
  answer();
  await Promise.all([opening, out]);
  expect(states).toEqual(['signed-in', 'signed-out']);
});
test('requests send no cookie and follow no redirection', async () => {
  const { server, auth } = await signedIn();
  await auth.signOut();
  // Nothing is left to revoke.
  await auth.signOut();
  const safe = { method: 'POST', query: '', credentials: 'omit', redirect: 'error' };
  // The revocation survives the closing of the page.
  expect(server.calls).toMatchObject([
    { ...safe, path: 'token', keepalive: false },
    { ...safe, path: 'revokeToken', keepalive: true },
  ]);
});
test.each([
  { path: '/wrong/token' },
  { path: '/sharing/rest/oauth2/other' },
  { path: '/sharing/rest/oauth2/token?f=json' },
  { method: 'PUT' },
  { change: { f: 'html' }, status: 400 },
  { change: { client_id: 'other' }, status: 400 },
  { change: { grant_type: 'password' }, status: 400 },
  { status: 200 },
])('the simulated server is strict: %j', async (wrong) => {
  const { path = '/sharing/rest/oauth2/token', method = 'POST', change = {}, status = 404 } = wrong;
  const { server } = await signedIn();
  const params = {
    f: 'json',
    client_id: 'mapstudio',
    grant_type: 'refresh_token',
    refresh_token: 'refresh-2',
  };
  const body = new URLSearchParams({ ...params, ...change });
  expect((await server.fetch(PORTAL + path, { method, body })).status).toBe(status);
});
test.each([
  ['/authorize?', '/other?'],
  ['response_type=code', 'response_type=token'],
  ['client_id=mapstudio', 'client_id=other'],
  ['S256', 'plain'],
])('the simulated sign-in page is strict: %s', async (right, wrong) => {
  const { server, tab, open } = setup();
  await open().signIn('/');
  expect(tab.address).toContain(right);
  expect(() => server.authorize(tab.address.replace(right, wrong))).toThrow('expected');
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
  // session.ts hands window.sessionStorage to createAuth.
  expect(naming(/sessionStorage|mapstudio\.session/).sort()).toEqual(['packages/app/src/session.ts', store]);
  // Never the session (ADR-15): only the draft of a page that goes away, which knows of no token.
  const draft = 'packages/app/src/persistence/draft.ts';
  // And whether a person has seen the guided tour, or shows a ruler over the page: a mark, and no more.
  const tour = 'packages/app/src/onboarding/tour.ts';
  expect(naming(/localStorage/).sort()).toEqual([tour, draft]);
  for (const file of [tour, draft]) expect(naming(/token|session/i)).not.toContain(file);
});

test('the held token is given as long as it works, and never renews anything', async () => {
  const { auth, server, tab } = await signedIn();
  const { token, expiresAt } = await auth.freshToken();
  expect(auth.heldToken()?.token).toBe(token);
  tab.now = expiresAt - 1;
  expect(auth.heldToken()?.token).toBe(token);
  tab.now = expiresAt;
  expect(auth.heldToken()).toBeNull();
  expect(renewals(server)).toBe(0);
  tab.now = 0;
  await auth.signOut();
  expect(auth.heldToken()).toBeNull();
});
