import { createOAuthServer, PORTAL } from '@mapstudio/auth/testing';
import { REPAIRS } from '@mapstudio/data/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORIGIN = 'https://app.example';
type Answer = () => Response | Promise<Response>;

let server: ReturnType<typeof createOAuthServer>;
let page: URL;
let replaced: string[];
let left: string[];
let service: Record<string, Answer>;
let asked: { path: string; token: string | null }[];

beforeEach(() => {
  vi.resetModules();
  server = createOAuthServer();
  replaced = [];
  left = [];
  asked = [];
  service = {
    '/api/config': () => Response.json({ portalUrl: PORTAL, clientId: 'mapstudio' }),
    '/api/settings': () =>
      Response.json({
        trustedUrls: ['https://portal.example/server'],
        timeZone: 'Etc/UTC',
        indicators: [REPAIRS],
      }),
  };
  const items = new Map<string, string>();
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  });
  vi.stubGlobal('location', {
    origin: ORIGIN,
    get href() {
      return page.href;
    },
    get pathname() {
      return page.pathname;
    },
    assign: (url: string) => void left.push(url),
  });
  vi.stubGlobal('history', {
    replaceState: (_state: unknown, _title: string, address: string) => {
      const next = new URL(address, page);
      if (next.origin !== ORIGIN) throw new DOMException('another origin', 'SecurityError');
      page = next;
      replaced.push(next.href);
    },
  });
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, _options: object, hold: () => Promise<void>) => hold() },
  });
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const answer = service[input];
    if (!answer) return server.fetch(input, init);
    asked.push({ path: input, token: new Headers(init.headers).get('x-esri-authorization') });
    return answer();
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Another load of the page. The storage of the tab stays. */
async function load(address: string) {
  vi.resetModules();
  page = new URL(address, ORIGIN);
  return import('./session.ts');
}
async function returnFrom(returnTo: string) {
  const { auth } = await (await load('/')).startAuth();
  await auth.signIn(returnTo);
  return load(server.authorize(left.at(-1) ?? ''));
}

test('a sign-in returns to the page that asked for it, once for all who ask', async () => {
  const { startAuth } = await returnFrom('/e/abc?x=1#y');
  expect(page.search).toContain('code=');
  const [first, second] = await Promise.all([startAuth(), startAuth()]);
  expect(second).toBe(first);
  expect(first).toMatchObject({ returnTo: '/e/abc?x=1#y', failure: null });
  expect(first.auth.getState()).toEqual({ status: 'signed-in', username: 'demo' });
  expect(replaced).toEqual([`${ORIGIN}/e/abc?x=1#y`]);
});
test('the code leaves the address only once the sign-in has ended', async () => {
  const { startAuth } = await returnFrom('/');
  const { promise, resolve } = Promise.withResolvers<void>();
  const config = service['/api/config'] as Answer;
  service['/api/config'] = () => promise.then(config);
  const started = startAuth();
  expect(page.search).toContain('code=');
  resolve();
  await started;
  expect(page.href).toBe(`${ORIGIN}/`);
});
test.each([
  '//other.example/x',
  '/\\other.example/x',
  'https://other.example/',
  '/\t/other.example',
  '/auth/callback',
])('a return to %j leads to the library', async (returnTo) => {
  const { startAuth } = await returnFrom(returnTo);
  expect((await startAuth()).failure).toBeNull();
  expect(page.href).toBe(`${ORIGIN}/`);
});
test('a refused sign-in leaves no code in the address, and another one can start', async () => {
  const { startAuth } = await returnFrom('/e/abc');
  server.options.failure = 'refused';
  const { auth, failure } = await startAuth();
  expect(failure).toBe('refused');
  expect(page.href).toBe(`${ORIGIN}/auth/callback`);
  await auth.signIn('/');
  expect(left).toHaveLength(2);
});
test('a silent service rejects, keeps the answer of the Portal, and can be asked again', async () => {
  const { startAuth } = await returnFrom('/e/abc');
  const config = service['/api/config'] as Answer;
  // What a server of static files answers.
  service['/api/config'] = () =>
    new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
  await expect(startAuth()).rejects.toThrow();
  expect(page.search).toContain('code=');
  service['/api/config'] = config;
  expect((await startAuth()).returnTo).toBe('/e/abc');
});
test('an ordinary address stays as it is', async () => {
  const { startAuth } = await load('/e/abc?code=1&state=2');
  expect(await startAuth()).toMatchObject({ returnTo: null, failure: null });
  expect(replaced).toEqual([]);
});

async function opened() {
  const session = await returnFrom('/');
  const started = await session.startAuth();
  return { ...session, started };
}
test('the settings are asked with the token, renewed once when the service refuses it', async () => {
  const { openSession, started } = await opened();
  const settings = service['/api/settings'] as Answer;
  let refusals = 1;
  service['/api/settings'] = () =>
    refusals-- > 0 ? Response.json({ error: 'unauthenticated' }, { status: 401 }) : settings();
  const session = await openSession(started);
  expect(session.settings.timeZone).toBe('Etc/UTC');
  const tokens = asked.filter(({ path }) => path === '/api/settings').map(({ token }) => token);
  expect(tokens).toEqual([
    expect.stringMatching(/^Bearer access-/),
    expect.stringMatching(/^Bearer access-/),
  ]);
  expect(tokens[0]).not.toBe(tokens[1]);
  refusals = 2;
  await expect(openSession(started)).rejects.toThrow('401');
});
test('a layer behind the address of the Portal gets the token too, another server does not', async () => {
  const { openSession, started } = await opened();
  const { data } = await (await openSession(started)).openData();
  const bodies: string[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({ error: { code: 400 } });
  });
  const at = (layerUrl: string) => ({ ...REPAIRS, source: { ...REPAIRS.source, layerUrl } });
  const { signal } = new AbortController();
  for (const host of [
    `${PORTAL}/sharing/servers/1`,
    'https://portal.example/server',
    'https://other.example',
  ])
    await expect(data.fingerprint(at(`${host}/rest/services/A/MapServer/0`), signal)).rejects.toThrow(
      'query',
    );
  expect(bodies.map((body) => body.includes('token=access-'))).toEqual([true, true, false]);
});
test('signing out stops what is on its way and forgets every result, without waiting for the Portal', async () => {
  const { openSession, signOut, started } = await opened();
  const session = await openSession(started);
  const { cache } = await session.openData();
  cache.setQueryData(['data', 'kept'], 240);
  let signal: AbortSignal | undefined;
  const late = Promise.withResolvers<number>();
  const running = cache
    .fetchQuery({
      queryKey: ['data', 'running'],
      queryFn: (context) => {
        signal = context.signal;
        return late.promise;
      },
    })
    .catch(() => 'dropped');
  const revoked = Promise.withResolvers<void>();
  const answer = server.fetch;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    await revoked.promise;
    return answer(...args);
  });
  const told = signOut(session);
  expect(session.auth.getState()).toEqual({ status: 'signed-out' });
  expect(signal?.aborted).toBe(true);
  expect(cache.getQueryCache().getAll()).toEqual([]);
  late.resolve(1);
  expect(await running).toBe('dropped');
  expect(cache.getQueryCache().getAll()).toEqual([]);
  revoked.resolve();
  await told;
});
test('signing out while the data client is still loading leaves none behind', async () => {
  const { openSession, signOut, started } = await opened();
  const session = await openSession(started);
  const opening = session.openData();
  expect(session.openData()).toBe(opening);
  const told = signOut(session);
  await expect(opening).rejects.toThrow('signed out');
  await expect(session.openData()).rejects.toThrow('signed out');
  await told;
});
test('only a passing failure is asked again, once', async () => {
  const { openSession, started } = await opened();
  const { DataError } = await import('@mapstudio/data');
  const { cache } = await (await openSession(started)).openData();
  const count = async (error: Error) => {
    let calls = 0;
    const queryFn = async () => {
      calls++;
      throw error;
    };
    await cache
      .fetchQuery({ queryKey: [error.message], queryFn, retryDelay: 0, retry: retryOf() })
      .catch(() => {});
    return calls;
  };
  const retryOf = () => cache.getDefaultOptions().queries?.retry ?? false;
  for (const code of ['refused', 'denied', 'aborted', 'changed', 'token', 'query', 'unexpected'] as const)
    expect(await count(new DataError(code)), code).toBe(1);
  for (const code of ['unreachable', 'timeout'] as const)
    expect(await count(new DataError(code)), code).toBe(2);
});
