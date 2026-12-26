import { expect, test, vi } from 'vitest';
import { MapError, mapError } from './errors.ts';
import { guard, lastCheck, type MapSetup, type Request, signing, watchTraffic } from './guards.ts';

const PORTAL = 'https://portal.example/portal';
const LAYER = 'https://portal.example/server/rest/services/Atlas/FeatureServer/0';
const SERVICE_OF_TILES = 'https://portal.example/server/rest/services/Plain/MapServer';
const SETUP = {
  portalUrl: PORTAL,
  trustedUrls: ['https://portal.example/server'],
  publicUrls: ['https://open.example/arcgis'],
  assetsUrl: 'https://app.example/sdk/',
  fontsUrl: 'https://app.example/glyphs/',
};
const LAYER_SERVER = { server: 'https://portal.example/server' };
const LATER = 2_000_000_000_000;
const refusal = (httpStatus: number) =>
  Object.assign(new Error(`${httpStatus}`), { details: { httpStatus } });

// The first token is the current one, the next ones come from a refresh.
function fakeAuth({ tokens, username = 'demo' }: { tokens: string[]; username?: string }) {
  const left = [...tokens];
  const given: string[] = [];
  const refreshed: (string | undefined)[] = [];
  const fresh = () => ({ token: left[0] ?? '', expiresAt: LATER, username });
  const auth = {
    given,
    refreshed,
    lost: false,
    async freshToken() {
      if (auth.lost) throw Object.assign(new Error('auth: session-lost'), { code: 'session-lost' });
      given.push(left[0] ?? '');
      return fresh();
    },
    async refresh(rejected?: string) {
      refreshed.push(rejected);
      left.shift();
      return fresh();
    },
    subscribe: () => () => {},
    getState: () => ({ status: 'signed-in' as const, username }),
  } satisfies MapSetup['auth'] & Record<string, unknown>;
  return auth;
}
const identity = () => {
  const calls: string[] = [];
  const credentials = new Map<string, { token: string; userId: string }>();
  return {
    calls,
    registerToken: ({ server, token, userId }: { server: string; token: string; userId: string }) => {
      calls.push(`register ${token}`);
      credentials.set(server, { token, userId });
    },
    findCredential: (url: string) => credentials.get(url),
    destroyCredentials: () => {
      calls.push('destroy');
      credentials.clear();
    },
    generateToken: async (_server: unknown, _user: unknown, options?: { token?: string }) => {
      if (options?.token === 'old') throw refusal(498);
      return { token: `layer-${options?.token}`, expires: LATER };
    },
    signIn: async (_url: string, _server?: unknown): Promise<unknown> => {
      throw new Error('a window opened');
    },
  };
};

test('a token refused early is refreshed once, and the request goes on', async () => {
  const auth = fakeAuth({ tokens: ['old', 'new'] });
  const sdk = identity();
  guard(sdk, { ...SETUP, auth });
  await expect(sdk.generateToken(LAYER_SERVER, null, { token: 'old' })).resolves.toMatchObject({
    token: 'layer-new',
  });
  expect(auth.refreshed).toEqual(['old']);
});
test('a second refusal is an error, not a loop', async () => {
  const auth = fakeAuth({ tokens: ['old', 'old'] });
  const sdk = identity();
  guard(sdk, { ...SETUP, auth });
  await expect(sdk.generateToken(LAYER_SERVER, null, { token: 'old' })).rejects.toThrow();
  expect(auth.refreshed).toHaveLength(1);
});
test('another failure is not a reason to refresh', async () => {
  const auth = fakeAuth({ tokens: ['good'] });
  const sdk = { ...identity(), generateToken: (..._: unknown[]) => Promise.reject(refusal(500)) };
  guard(sdk, { ...SETUP, auth });
  await expect(sdk.generateToken(LAYER_SERVER, null)).rejects.toThrow('500');
  expect(auth.refreshed).toEqual([]);
});
test.each(['generateToken', 'signIn'] as const)('%s gives nothing to a foreign server', async (method) => {
  const auth = fakeAuth({ tokens: ['good'] });
  const sdk = identity();
  guard(sdk, { ...SETUP, auth });
  await expect(sdk[method]({ server: 'https://foreign.example' } as never, null as never)).rejects.toThrow(
    'foreign',
  );
  expect(auth.given).toEqual([]);
});
test('a token is not made for a foreign service that a known server names', async () => {
  const sdk = identity();
  guard(sdk, { ...SETUP, auth: fakeAuth({ tokens: ['good'] }) });
  const options = { token: 'good', serverUrl: 'https://foreign.example/server' };
  await expect(sdk.generateToken(LAYER_SERVER, null, options)).rejects.toThrow('foreign');
});
test('signs in to a known server with the current token, without a window', async () => {
  const sdk = identity();
  guard(sdk, { ...SETUP, auth: fakeAuth({ tokens: ['good'] }) });
  await expect(sdk.signIn(LAYER, LAYER_SERVER)).resolves.toMatchObject({
    token: 'good',
  });
});

// The request of the SDK: refuses the token `old`, and answers with the one it got.
function sending(tokens: string[], status = 498) {
  const auth = fakeAuth({ tokens });
  const sdk = identity();
  const problems: MapError[] = [];
  const setup = { ...SETUP, auth, onProblem: (error: MapError) => problems.push(error) };
  const request = vi.fn<Request>(async (_url, options) => {
    if (options.headers?.['X-Esri-Authorization'] === 'Bearer old') throw refusal(status);
    return { data: 'answer' };
  });
  const { before, error } = signing(sdk, setup, request);
  const send = (url: string, options: Parameters<Request>[1] = {}) => {
    const params = { url, requestOptions: options };
    return before(params).then((data) => ({ data, ...params }));
  };
  return { auth, sdk, problems, request, send, error };
}

test.each([`${PORTAL}/sharing/rest/content/items/a1`, LAYER])(
  'the token of %s goes in a header, and in no address',
  async (url) => {
    const { request, send } = sending(['good']);
    await expect(
      send(`${url}?token=other&f=json`, { query: { token: 'other', x: 1 } }),
    ).resolves.toMatchObject({
      data: 'answer',
    });
    expect(request).toHaveBeenCalledTimes(1);
    const [address, options] = request.mock.calls[0] ?? [];
    expect(address).toBe(`${url}?f=json`);
    expect(options).toMatchObject({
      authMode: 'anonymous',
      withCredentials: false,
      headers: { 'X-Esri-Authorization': 'Bearer good' },
    });
    expect(options?.query).toEqual({ x: 1 });
  },
);
test('a token refused by a layer is renewed once, and the request goes on', async () => {
  const { auth, request, send } = sending(['old', 'new']);
  await expect(send(LAYER)).resolves.toMatchObject({ data: 'answer' });
  expect(auth.refreshed).toEqual(['old']);
  expect(request).toHaveBeenCalledTimes(2);
});
test('a request refused twice fails', async () => {
  const { auth, request, send } = sending(['old', 'old', 'new']);
  await expect(send(LAYER)).rejects.toThrow('498');
  expect(auth.refreshed).toEqual(['old']);
  expect(request).toHaveBeenCalledTimes(2);
});
test('a server that always refuses costs one renewal, and another one is not held back by it', async () => {
  const { auth, request, send } = sending(['1', '2', '3', '4']);
  const other = LAYER.replace('Atlas', 'Other');
  let dead = ['1'];
  request.mockImplementation(async (url, { headers }) => {
    if (url === LAYER || dead.some((token) => headers?.['X-Esri-Authorization'] === `Bearer ${token}`))
      throw refusal(498);
    return { data: 'answer' };
  });
  for (let i = 0; i < 5; i++) await expect(send(LAYER)).rejects.toThrow('498');
  expect(auth.refreshed).toEqual(['1']);
  expect(request).toHaveBeenCalledTimes(6);
  dead = ['1', '2'];
  await expect(send(other)).resolves.toMatchObject({ data: 'answer' });
  expect(auth.refreshed).toEqual(['1', '2']);
  // Two servers that refuse do not take turns.
  await expect(send(LAYER)).rejects.toThrow('498');
  expect(auth.refreshed).toHaveLength(2);
});
test('a layer that refuses alone costs one renewal, whatever its neighbours accept', async () => {
  const { auth, request, send } = sending(['1', '2', '3', '4', '5', '6', '7']);
  const near = LAYER.replace(/0$/, '1');
  let dead: string[] = [];
  request.mockImplementation(async (url, { headers }) => {
    if (url === LAYER || dead.some((token) => headers?.['X-Esri-Authorization'] === `Bearer ${token}`))
      throw refusal(498);
    return { data: 'answer' };
  });
  for (let i = 0; i < 5; i++) {
    await expect(send(LAYER)).rejects.toThrow('498');
    await expect(send(near)).resolves.toMatchObject({ data: 'answer' });
  }
  expect(auth.refreshed).toEqual(['1']);
  // The token really dies: its neighbour has it renewed.
  dead = ['1', '2'];
  await expect(send(near)).resolves.toMatchObject({ data: 'answer' });
  expect(auth.refreshed).toEqual(['1', '2']);
});
test('a server that accepts a token again may have the next one renewed', async () => {
  const { auth, request, send } = sending(['1', '2', '3', '4']);
  let accepted = '';
  request.mockImplementation(async (_url, { headers }) => {
    if (headers?.['X-Esri-Authorization'] !== `Bearer ${accepted}`) throw refusal(498);
    return { data: 'answer' };
  });
  await expect(send(LAYER)).rejects.toThrow('498');
  // The token came to its end, and the session took another one by itself.
  await auth.refresh();
  accepted = '3';
  await expect(send(LAYER)).resolves.toMatchObject({ data: 'answer' });
  accepted = '4';
  await expect(send(LAYER)).resolves.toMatchObject({ data: 'answer' });
  expect(auth.refreshed).toEqual(['1', undefined, '3']);
});
test('a portal that always refuses is asked for one token of a server, not for one each time', async () => {
  const auth = fakeAuth({ tokens: ['old', 'old', 'old'] });
  const sdk = identity();
  guard(sdk, { ...SETUP, auth });
  for (let i = 0; i < 3; i++)
    await expect(sdk.generateToken(LAYER_SERVER, null, { token: 'old' })).rejects.toThrow('498');
  expect(auth.refreshed).toHaveLength(1);
});
test('a request that a Worker sends itself follows no redirection', async () => {
  const { request, send } = sending(['good']);
  request.mockResolvedValue({ data: { url: LAYER, redirect: 'follow' } });
  await expect(send(LAYER, { responseType: 'native-request-init' })).resolves.toMatchObject({
    data: { url: LAYER, redirect: 'error' },
  });
});
test('a request that a Worker would send to another address is refused', async () => {
  const { request, send } = sending(['good']);
  request.mockResolvedValue({ data: { url: 'https://portal.example/other/FeatureServer/0' } });
  await expect(send(LAYER, { responseType: 'native-request-init' })).rejects.toThrow('foreign');
});
test.each([
  [LAYER, LAYER, true],
  [LAYER, LAYER.replace('/server/', '/other/'), false],
  [LAYER, LAYER.replace('portal.', 'evil.'), false],
  ['https://proxy.example/?https://portal.example/server', 'https://proxy.example/', false],
  ['https://app.example/glyphs/a.pbf', 'https://app.example/glyphs/a.pbf', true],
  ['data:,a', 'data:,a', true],
])('the last check of %s, sent to %s: %s', (url, final, passes) => {
  const setup = { ...SETUP, auth: fakeAuth({ tokens: ['good'] }) };
  const check = () => lastCheck(setup, () => final).beforeFetch(url, {});
  if (passes) expect(check).not.toThrow();
  else expect(check).toThrow('foreign');
});
// Public servers: read by anyone, and never told who asks.
const OPEN = 'https://open.example/arcgis/rest/services/Trees/MapServer/0';
test('a public server is asked without a token, a cookie or a header that needs a preflight', async () => {
  const { auth, sdk, request, send } = sending(['good']);
  const options = { query: { token: 'other', x: 1 }, headers: { 'x-esri-authorization': 'Bearer good' } };
  await expect(send(`${OPEN}?token=other`, options)).resolves.toMatchObject({ data: 'answer' });
  expect(request.mock.calls).toEqual([
    [
      OPEN,
      expect.objectContaining({ authMode: 'anonymous', withCredentials: false, headers: { Accept: '*/*' } }),
    ],
  ]);
  expect(JSON.stringify(request.mock.calls)).not.toMatch(/good|other/);
  expect([auth.given, sdk.calls]).toEqual([[], []]);
});
test.each([401, 498, 499])('a public server that answers %i needs a sign-in: no renewal', async (status) => {
  const { auth, request, send } = sending(['good']);
  request.mockRejectedValue(refusal(status));
  const error = await send(OPEN).catch((thrown: unknown) => thrown);
  expect(mapError(error)).toMatchObject({ code: 'sign-in-needed' });
  expect(request).toHaveBeenCalledTimes(1);
  expect([auth.given, auth.refreshed]).toEqual([[], []]);
});
test.each(['generateToken', 'signIn'] as const)('%s gives nothing to a public server', async (method) => {
  const auth = fakeAuth({ tokens: ['good'] });
  const sdk = identity();
  guard(sdk, { ...SETUP, auth });
  const asked = method === 'signIn' ? sdk.signIn(OPEN) : sdk.generateToken({ server: OPEN }, null);
  await expect(asked).rejects.toThrow('sign-in-needed');
  expect([auth.given, sdk.calls]).toEqual([[], []]);
});
test('a print finds no token for a public layer, and does not go to a public server', async () => {
  const { auth, sdk, request, send } = sending(['good']);
  guard(sdk, { ...SETUP, auth });
  // As the SDK would, if one of its own paths did it.
  sdk.registerToken({ server: OPEN, token: 'good', userId: 'demo' });
  expect(sdk.findCredential(OPEN)).toBeUndefined();
  await expect(send(OPEN, { query: { Web_Map_as_JSON: '{}' } })).rejects.toThrow('foreign');
  expect(request).not.toHaveBeenCalled();
});
test.each([
  ['a public server', OPEN, OPEN, {}, true],
  ['a public server, with a token', OPEN, OPEN, { 'x-esri-authorization': 'a' }, false],
  ['a trusted server that names a public one', LAYER, OPEN, { 'X-Esri-Authorization': 'a' }, false],
  ['a public server that names a trusted one', OPEN, LAYER, {}, true],
  ['a public server that names a foreign one', OPEN, 'https://foreign.example/a', {}, false],
])('the last check before %s', (_, url, final, headers, passes) => {
  const setup = { ...SETUP, auth: fakeAuth({ tokens: ['good'] }) };
  const options: RequestInit = { headers, credentials: 'same-origin' };
  const check = () => lastCheck(setup, () => final).beforeFetch(url, options);
  if (!passes) return expect(check).toThrow('foreign');
  check();
  expect(options).toMatchObject({
    redirect: 'manual',
    credentials: final === OPEN ? 'omit' : 'same-origin',
  });
});
test.each([
  [LAYER, OPEN, { 'X-Esri-Authorization': 'Bearer good' }, false],
  [OPEN, 'https://foreign.example/a', {}, false],
  [OPEN, OPEN, { Accept: '*/*' }, true],
])('what a Worker sends itself, from %s to %s', async (url, final, headers, passes) => {
  const { request, send } = sending(['good']);
  request.mockResolvedValue({ data: { url: final, headers, credentials: 'include' } });
  const sent = send(url, { responseType: 'native-request-init' });
  if (passes) await expect(sent).resolves.toMatchObject({ data: { redirect: 'error', credentials: 'omit' } });
  else await expect(sent).rejects.toThrow('foreign');
});
test('a failure keeps the token out of what the SDK then writes in its log', async () => {
  const params = { url: `${LAYER}?token=other`, requestOptions: { headers: { Accept: '*/*' } } };
  const { sdk, auth } = sending(['good']);
  const { before } = signing(sdk, { ...SETUP, auth }, () => Promise.reject(refusal(500)));
  await expect(before(params)).rejects.toThrow('500');
  expect(params).toEqual({ url: LAYER, requestOptions: { headers: { Accept: '*/*' } } });
});
// kmlUtils.js of the SDK writes the token in the address that it gives to the KML service of Esri.
test.each([
  ['https://kml.example/sharing/kml', 'foreign'],
  [`${PORTAL}/sharing/kml`, '500'],
])('an address given to %s holds no token, sent or refused', async (url, reason) => {
  const item = `${PORTAL}/sharing/rest/content/items/a1/data`;
  const { sdk, auth } = sending(['good']);
  const request = vi.fn<Request>(() => Promise.reject(refusal(500)));
  const params = {
    url: `${url}?token=other`,
    requestOptions: { query: { url: `${item}?a=1&token=good`, token: 'good', model: 'simple' } },
  };
  await expect(signing(sdk, { ...SETUP, auth }, request).before(params)).rejects.toThrow(reason);
  expect(params).toEqual({ url, requestOptions: { query: { url: `${item}?a=1`, model: 'simple' } } });
  expect(JSON.stringify(request.mock.calls.map(([url, { query }]) => [url, query]))).not.toMatch(
    /good|other/,
  );
});
test('each answer is told with its request, except what is sent again with its token', async () => {
  const { sdk, auth } = sending(['good']);
  const answers: [string, unknown, string | null][] = [];
  const told = (url: string, query: unknown, error: unknown) =>
    answers.push([url, query, error === null ? null : `${error}`]);
  let failing = true;
  const { before } = signing(
    sdk,
    { ...SETUP, auth },
    async () => {
      if (failing) throw refusal(500);
      return { data: 'answer' };
    },
    told,
  );
  const query = { where: '1=1' };
  const ask = (url: string) => before({ url, requestOptions: { query } });
  await expect(ask(`${LAYER}/query`)).rejects.toThrow('500');
  failing = false;
  await ask(`${LAYER}/query`);
  await expect(ask('https://foreign.example/a')).rejects.toThrow('foreign');
  expect(answers).toEqual([
    [`${LAYER}/query`, query, 'Error: 500'],
    [`${LAYER}/query`, query, null],
    ['https://foreign.example/a', query, 'MapError: map: forbidden, foreign server'],
  ]);
});
// A page of sign-in, or a proxy, answers 200 with something else: the SDK draws nothing, and says nothing.
const HTML = '<!doctype html><title>Sign in</title>';
const PBF = '\x1a\x05tile';
const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const TILE = `${SERVICE_OF_TILES}/tile/9/1/2`;
test.each<[string, string, unknown, object, boolean]>([
  ['rows', `${LAYER}/query`, bytes('{"features":[]}'), { query: { f: 'json' } }, true],
  ['rows whose format is in the address', `${LAYER}/query?f=json`, bytes('{"features":[]}'), {}, true],
  ['a page for rows', `${LAYER}/query`, bytes(` \n${HTML}`), { query: { f: 'json' } }, false],
  ['nothing for rows', `${LAYER}/query`, bytes(''), { query: { f: 'json' } }, false],
  ['nothing for rows read by the SDK', `${LAYER}/query`, null, { query: { f: 'json' } }, false],
  ['a long error for rows', `${LAYER}/query`, bytes('{ "error": {} }'), { query: { f: 'json' } }, false],
  ['binary rows', `${LAYER}/query`, bytes(PBF), { query: { f: 'pbf' } }, true],
  ['a page for binary rows', `${LAYER}/query`, bytes(HTML), { query: { f: 'pbf' } }, false],
  ['nothing for binary rows', `${LAYER}/query`, bytes(''), { query: { f: 'pbf' } }, false],
  ['a tile', TILE, new Blob(['\x89PNG']), {}, true],
  ['an empty tile', TILE, new Blob([]), {}, true],
  ['a page for a tile', TILE, new Blob([HTML]), {}, false],
  [
    'a WMTS',
    `${SERVICE_OF_TILES}/WMTS/1.0.0/WMTSCapabilities.xml`,
    '<?xml version="1.0"?><Capabilities/>',
    {},
    true,
  ],
  ['a WMTS on a line of its own', `${SERVICE_OF_TILES}/WMTS`, '\n<Capabilities>', {}, true],
  ['a KML', `${SERVICE_OF_TILES}/generateKml`, '<kml xmlns="x"/>', {}, true],
  ['a style read as text', `${SERVICE_OF_TILES}/resources/styles/root.json`, '{"version":8}', {}, true],
  ['places of a sprite', `${SERVICE_OF_TILES}/resources/sprites/sprite.json`, bytes('{}'), {}, true],
  ['a drawn picture', `${SERVICE_OF_TILES}/images/a`, new Blob(['<svg xmlns="x"/>']), {}, true],
  ['glyphs without a sign', `${SERVICE_OF_TILES}/resources/fonts/A/0-255.pbf`, bytes(''), {}, true],
  ['a page for a WMTS', `${SERVICE_OF_TILES}/WMTS`, HTML, {}, false],
  [
    'a page in XML',
    `${SERVICE_OF_TILES}/WMTS`,
    '<?xml version="1.0"?>\n<!-- a -->\n<html xmlns="x">',
    {},
    false,
  ],
  ['an error for a tile', TILE, new Blob(['{"error":{"code":500}}']), {}, false],
  ['a page for vector tiles', `${TILE}.pbf`, bytes(HTML), {}, false],
  ['an empty vector tile', `${TILE}.pbf`, bytes(''), {}, true],
  ['a page for an image', `${SERVICE_OF_TILES}/export`, new Blob([HTML]), { query: { f: 'image' } }, false],
  ['an item without data', `${PORTAL}/sharing/rest/content/items/a1/data`, null, {}, true],
])('%s: %#', async (_, url, data, options, good) => {
  const { sdk, auth } = sending(['good']);
  const told: (string | null)[] = [];
  const answers = (_url: string, _query: unknown, error: unknown) =>
    told.push(error === null ? null : mapError(error).code);
  const { before } = signing(sdk, { ...SETUP, auth }, async () => ({ data }), answers);
  const kind = typeof data === 'string' ? 'text' : 'array-buffer';
  const responseType = data instanceof Blob ? 'blob' : data === null ? undefined : kind;
  const asked = before({ url, requestOptions: { ...options, ...(responseType && { responseType }) } });
  if (good) await expect(asked).resolves.toBe(data);
  else await expect(asked).rejects.toThrow('unreachable');
  expect(told).toEqual([good ? null : 'unreachable']);
});
// 499: the server saw no token at all, another one would not help.
test.each([403, 499])('a refusal %i does not renew the token', async (status) => {
  const { auth, send } = sending(['old', 'new'], status);
  await expect(send(LAYER)).rejects.toThrow(`${status}`);
  expect(auth.refreshed).toEqual([]);
});
test.each([
  'https://foreign.example/server/rest/services/A/FeatureServer/0',
  'https://portal.example/other/rest/services/A/FeatureServer/0',
  'https://portal.example/server2/rest/info',
  'https://portal.example/server/../other/rest/info',
  'https://portal.example.foreign.example/server/rest/info',
  'https://portal.example@foreign.example/server/rest/info',
  'http://portal.example/server/rest/info',
  'https://portal.example:8443/server/rest/info',
  'https://portal.example/server/..%2fother/rest/info',
  '//foreign.example/server',
  'not an address',
])('nothing is sent to %s', async (url) => {
  const { auth, request, send } = sending(['good']);
  await expect(send(url)).rejects.toThrow('foreign');
  expect(auth.given).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});
test.each(['data:text/plain,a', 'blob:https://app.example/1', 'https://app.example/sdk/esri/a.json'])(
  'the own file %s goes without a token',
  async (url) => {
    const { auth, request, send } = sending(['good']);
    await expect(send(url)).resolves.toEqual({ data: undefined, url, requestOptions: {} });
    expect(auth.given).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  },
);
test('its own request passes a second time through the guard, untouched', async () => {
  const { auth, request, send } = sending(['good']);
  request.mockImplementation(async (url, options) => ({ data: (await send(url, options)).data ?? 'answer' }));
  await expect(send(LAYER)).resolves.toMatchObject({ data: 'answer' });
  expect(auth.given).toEqual(['good']);
});
test('a print goes in a body: its map holds the tokens of the layers', async () => {
  const { request, send } = sending(['good']);
  await send('https://portal.example/server/rest/services/Print/GPServer/Export/execute', {
    query: { Web_Map_as_JSON: '{}' },
  });
  expect(request.mock.calls[0]?.[1]).toMatchObject({ method: 'post' });
});
test('only the servers of the settings get a token in a printed map, that of now', async () => {
  const foreign = 'https://foreign.example/server/rest/services/B/FeatureServer/0';
  const map = {
    operationalLayers: [
      { url: LAYER, token: 'before' },
      { url: `${foreign}?token=before&a=1`, token: 'before' },
      {
        styleUrl: `${foreign}/root.json`,
        additionalTokens: [{ url: LAYER, token: 'before' }, { token: 'before' }],
      },
      { url: LAYER, title: 'without' },
      { url: OPEN, token: 'before' },
      { url: `${LAYER}?Token=before&a=1#token=before`, Token: 'before' },
      { url: foreign, styleUrl: LAYER, token: 'before' },
      { url: LAYER, styleUrl: foreign, token: 'before' },
    ],
  };
  const { sdk, auth, request } = sending(['good']);
  request.mockRejectedValue({ details: { httpStatus: 500 } });
  const query = { Web_Map_as_JSON: JSON.stringify(map) };
  const params = {
    url: 'https://portal.example/server/rest/services/P/GPServer/E/execute',
    requestOptions: { query },
  };
  await expect(signing(sdk, { ...SETUP, auth }, request).before(params)).rejects.toBeDefined();
  const sent = request.mock.calls[0]?.[1] as { query: typeof query };
  expect(JSON.parse(sent.query.Web_Map_as_JSON).operationalLayers).toEqual([
    { url: LAYER, token: 'good' },
    { url: `${foreign}?a=1` },
    { styleUrl: `${foreign}/root.json`, additionalTokens: [{ url: LAYER, token: 'good' }, {}] },
    { url: LAYER, title: 'without' },
    // A public one is read by the print service without any.
    { url: OPEN },
    { url: `${LAYER}?a=1`, Token: 'good' },
    { url: foreign, styleUrl: LAYER },
    { url: LAYER, styleUrl: foreign },
  ]);
  // What an error of the SDK keeps.
  expect(JSON.stringify(params)).not.toMatch(/before|good/);
});
test('the credential of a service follows the token, for the print', async () => {
  const { auth, sdk, send } = sending(['good', 'next']);
  const service = LAYER.replace('/0', '');
  await send(LAYER);
  expect(sdk.findCredential(service)).toMatchObject({ token: 'good', userId: 'demo' });
  await send(LAYER);
  expect(sdk.calls.filter((call) => call === 'register good')).toHaveLength(2);
  await auth.refresh('good');
  await send(`${PORTAL}/sharing/rest/portals/self`);
  expect(sdk.findCredential(service)).toMatchObject({ token: 'next' });
});
test('the credentials of a person go before the first token of the next one', async () => {
  const { sdk, send } = sending(['good']);
  sdk.registerToken({ server: `${PORTAL}/sharing/rest`, token: 'other', userId: 'someone' });
  sdk.calls.length = 0;
  await send(LAYER);
  expect(sdk.calls[0]).toBe('destroy');
});
test('a lost session sends nothing', async () => {
  const { auth, request, send } = sending(['good']);
  auth.lost = true;
  const error = await send(LAYER).catch((thrown: unknown) => thrown);
  expect(mapError(error)).toMatchObject({ code: 'session-lost' });
  expect(request).not.toHaveBeenCalled();
});
test('a missing font is reported once', () => {
  const { problems, error } = sending(['good']);
  const fail = (url: string, httpStatus = 404) => error({ details: { url, httpStatus } });
  for (const range of ['0-255', '256-511']) fail(`${SETUP.fontsUrl}Some%20Font/${range}.pbf`);
  fail(`${SETUP.fontsUrl}woff2/Other.woff2`);
  fail(`${SETUP.fontsUrl}Third/0-255.pbf`, 500);
  fail(LAYER);
  expect(problems.map(({ code, message }) => [code, message])).toEqual([
    ['not-found', 'map: not-found, font Some Font'],
    ['not-found', 'map: not-found, font Other'],
  ]);
});

const item = `${PORTAL}/sharing/rest/content/items/a1`;
test.each([
  [{ details: { httpStatus: 403 } }, 'forbidden'],
  [{ details: { httpStatus: 499 } }, 'forbidden'],
  [{ name: 'identity-manager:not-authorized' }, 'forbidden'],
  [{ details: { httpStatus: 404 } }, 'not-found'],
  [{ details: { httpStatus: 400, url: item } }, 'not-found'],
  [{ details: { httpStatus: 400, url: LAYER } }, 'unreachable'],
  [{ details: { httpStatus: 500 } }, 'unreachable'],
  [{ details: { httpStatus: 0, raw: { ...new MapError('forbidden') } } }, 'forbidden'],
  [{ details: { httpStatus: 0, raw: { ...new MapError('redirected') } } }, 'redirected'],
  [{ details: { raw: { code: 'session-lost' } } }, 'session-lost'],
  [{ details: { httpStatus: 0, raw: { ...new MapError('sign-in-needed') } } }, 'sign-in-needed'],
  [{ name: 'webmap:invalid-portal-item' }, 'unsupported'],
  [{ name: 'layer:unsupported-layer-type' }, 'unsupported'],
  [{ name: 'layer:unknown-layer-type' }, 'unsupported'],
  [{ details: { raw: { details: { error: { details: { httpStatus: 403 } } } } } }, 'forbidden'],
  [{ name: 'webmap:unsupported-version' }, 'unsupported'],
  [{ name: 'webmap:invalid-version' }, 'unsupported'],
  [new WebAssembly.RuntimeError('Aborted'), 'sdk-missing'],
  [{ name: 'RuntimeError', message: 'Aborted' }, 'sdk-missing'],
  [new TypeError('Failed to fetch dynamically imported module: a.js'), 'sdk-missing'],
  [new TypeError('Failed to fetch'), 'unreachable'],
  [undefined, 'unreachable'],
])('says of %j: %s', (error, code) => {
  expect(mapError(error, 'Zones')).toMatchObject({ code, layer: 'Zones' });
});
test('an error does not repeat the one of the SDK, which holds addresses', () => {
  const error = mapError(Object.assign(new Error(`${LAYER}?token=good`), { details: { httpStatus: 403 } }));
  expect(JSON.stringify([error, error.message, error.stack])).not.toContain('good');
});

// When a map takes too long.
const trafficAt = () => {
  let time = 0;
  const watched = watchTraffic(() => time);
  const answers: (() => void)[] = [];
  const ask = () =>
    watched.during(() => new Promise<void>((resolve) => answers.push(resolve))).catch(() => {});
  return { traffic: watched, ask, answers, at: (seconds: number) => (time = seconds * 1000) };
};
test('a server that has not answered for a while is the one to blame', async () => {
  const { traffic, ask, answers, at } = trafficAt();
  const first = ask();
  void ask();
  at(1);
  answers[0]?.();
  await first;
  at(20);
  expect(traffic.state()).toBe('silent');
});
test('requests that are still answered are those of a slow server, or of a map with much to ask', async () => {
  const { traffic, ask, answers, at } = trafficAt();
  const first = ask();
  void ask();
  at(18);
  answers[0]?.();
  await first;
  at(20);
  expect(traffic.state()).toBe('slow');
});
test('the last answer has just come: the servers took the time, not the drawing', async () => {
  const { traffic, ask, answers, at } = trafficAt();
  const only = ask();
  at(19);
  answers[0]?.();
  await only;
  at(20);
  expect(traffic.state()).toBe('slow');
});
test('nothing is awaited: the drawing itself is slow', async () => {
  const { traffic, at } = trafficAt();
  await expect(traffic.during(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
  at(20);
  expect(traffic.state()).toBe('idle');
});
