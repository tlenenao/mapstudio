import { createOAuthServer, PORTAL } from '@mapstudio/auth/testing';
import { REPAIRS, SETTINGS } from '@mapstudio/data/testing';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORIGIN = 'https://app.example';
type Answer = () => Response | Promise<Response>;

let server: ReturnType<typeof createOAuthServer>;
let page: URL;
let replaced: string[];
let left: string[];
let service: Record<string, Answer>;
let asked: { path: string; token: string | null; init: RequestInit }[];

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
        ...SETTINGS,
        trustedUrls: ['https://portal.example/server'],
        publicUrls: [],
        timeZone: 'Etc/UTC',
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
    asked.push({ path: input, token: new Headers(init.headers).get('x-esri-authorization'), init });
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
  expect(first.failure).toBeNull();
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
  '/Auth/callback/',
])('a return to %j leads to the library', async (returnTo) => {
  const { startAuth } = await returnFrom(returnTo);
  expect((await startAuth()).failure).toBeNull();
  expect(page.href).toBe(`${ORIGIN}/`);
});
test('a refused sign-in leaves no code in the address, and another one can start', async () => {
  const { startAuth } = await returnFrom('/e/abc');
  server.options.failure = 'refused';
  const { auth, failure } = await startAuth();
  expect(failure).toMatchObject({ code: 'refused', returnTo: '/e/abc' });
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
  await startAuth();
  expect(page.href).toBe(`${ORIGIN}/e/abc`);
});
test('an ordinary address stays as it is', async () => {
  const { startAuth } = await load('/e/abc?code=1&state=2');
  expect((await startAuth()).failure).toBeNull();
  expect(replaced).toEqual([]);
});
test.each(['/auth/callback/?code=1&state=2', '/Auth/callback?code=1'])(
  'the code leaves %s, which the router also takes for the return',
  async (address) => {
    const { startAuth, CALLBACK } = await load(address);
    expect(page.pathname).toMatch(CALLBACK);
    await startAuth();
    expect(page.href).toBe(`${ORIGIN}/`);
  },
);
test('an unexpected failure rejects, and leaves no code either', async () => {
  const { startAuth } = await returnFrom('/e/abc');
  vi.stubGlobal('navigator', {});
  await expect(startAuth()).rejects.toThrow(TypeError);
  expect(page.href).toBe(`${ORIGIN}/auth/callback`);
});

async function opened() {
  const session = await returnFrom('/');
  const started = await session.startAuth();
  return { ...session, started };
}
test('the settings are asked with the token, renewed once when the service refuses it', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const { openSession, started } = await opened();
  const settings = service['/api/settings'] as Answer;
  let refusals = 1;
  service['/api/settings'] = () =>
    refusals-- > 0 ? Response.json({ error: 'unauthenticated' }, { status: 401 }) : settings();
  const session = await openSession(started);
  expect((await session.openData()).settings.timeZone).toBe('Etc/UTC');
  // A page elsewhere never receives the token, and a silent service does not hold the screen.
  expect(asked.map(({ init }) => init.redirect)).toEqual(asked.map(() => 'error'));
  expect(timeout.mock.calls).toContainEqual([10_000]);
  expect(asked.map(({ init }) => init.signal)).toEqual(
    asked.map(() => expect.toBeOneOf(timeout.mock.results.map(({ value }) => value))),
  );
  const tokens = asked.filter(({ path }) => path === '/api/settings').map(({ token }) => token);
  expect(tokens).toEqual([
    expect.stringMatching(/^Bearer access-/),
    expect.stringMatching(/^Bearer access-/),
    // Read again for the page.
    tokens[1],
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
  const { openSession, started } = await opened();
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
  const told = session.auth.signOut();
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
  const { openSession, started } = await opened();
  const session = await openSession(started);
  const opening = session.openData();
  expect(session.openData()).toBe(opening);
  const told = session.auth.signOut();
  await expect(opening).rejects.toThrow('signed out');
  await expect(session.openData()).rejects.toThrow('signed out');
  await told;
});
test('a data client that did not load can be asked again', async () => {
  const { openSession, started } = await opened();
  const session = await openSession(started);
  vi.doMock('./data/open.ts', () => {
    throw new Error('offline');
  });
  await expect(session.openData()).rejects.toThrow();
  vi.doUnmock('./data/open.ts');
  expect((await session.openData()).settings.timeZone).toBe('Etc/UTC');
});
test('each opening reads the thresholds again, in the same cache, and none opens on the old ones', async () => {
  const { openSession, started } = await opened();
  const publish = (...thresholds: { layer: string; threshold: number }[]) => {
    service['/api/settings'] = () =>
      Response.json({ ...SETTINGS, thresholds, trustedUrls: [], publicUrls: [], timeZone: 'Etc/UTC' });
  };
  const at = (threshold: number, layer = REPAIRS.source.layerUrl) => ({ layer, threshold });
  const session = await openSession(started);
  // Published between the sign-in and the first page.
  publish(at(5));
  const data = await session.openData();
  expect(data.settings.thresholds).toEqual([at(5)]);
  const changed = vi.fn();
  const stop = data.subscribe(changed);
  publish(at(11));
  expect(await session.openData()).toBe(data);
  expect(data.settings.thresholds).toEqual([at(11)]);
  expect(changed).toHaveBeenCalledTimes(1);
  // For the export: whether one went up, or is new.
  expect(await data.renew()).toBe(false);
  expect(changed).toHaveBeenCalledTimes(1);
  publish(at(5));
  expect(await data.renew()).toBe(false);
  publish(at(5), at(3, 'https://portal.example/rest/services/New/FeatureServer/0'));
  expect(await data.renew()).toBe(true);
  service['/api/settings'] = () => new Response(null, { status: 503 });
  await expect(session.openData()).rejects.toThrow('503');
  await expect(data.renew()).rejects.toThrow('503');
  stop();
});
test('a lost session keeps its results: the page and its work stay', async () => {
  const { openSession, started } = await opened();
  const { auth, openData } = await openSession(started);
  const { cache } = await openData();
  cache.setQueryData(['data', 'kept'], 240);
  server.options.failure = 'refused';
  await expect(auth.refresh()).rejects.toThrow('session-lost');
  expect(auth.getState().status).toBe('lost');
  expect(cache.getQueryData(['data', 'kept'])).toBe(240);
});
test('offline, a request is sent and fails instead of waiting', async () => {
  const { openSession, started } = await opened();
  const { cache } = await (await openSession(started)).openData();
  onlineManager.setOnline(false);
  try {
    expect(await cache.fetchQuery({ queryKey: ['data'], queryFn: async () => 1 })).toBe(1);
  } finally {
    onlineManager.setOnline(true);
  }
}, 1000);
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
  for (const code of [
    'refused',
    'denied',
    'sign-in-needed',
    'aborted',
    'changed',
    'token',
    'query',
    'unexpected',
  ] as const)
    expect(await count(new DataError(code)), code).toBe(1);
  for (const code of ['unreachable', 'timeout'] as const)
    expect(await count(new DataError(code)), code).toBe(2);
});
