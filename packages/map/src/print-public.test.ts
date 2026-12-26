import { expect, test, vi } from 'vitest';
import { guard, type MapSetup, type Request, signing } from './guards.ts';

const OPEN = 'https://open.example/arcgis/rest/services/Base/MapServer';
const SERVER = 'https://portal.example/server/rest/services';
const LAYER = `${SERVER}/Atlas/FeatureServer/0`;
const TASK = `${SERVER}/Print/GPServer/Export/execute`;
const FOREIGN = 'https://foreign.example/rest/services/B/MapServer';

function printing(request: Request, tokens = ['good']) {
  const left = [...tokens];
  const now = () => ({ token: left[0] ?? '', expiresAt: 2_000_000_000_000, username: 'demo' });
  const setup: MapSetup = {
    portalUrl: 'https://portal.example/portal',
    trustedUrls: ['https://portal.example/server'],
    publicUrls: ['https://open.example/arcgis'],
    assetsUrl: 'https://app.example/sdk/',
    fontsUrl: 'https://app.example/glyphs/',
    auth: {
      freshToken: async () => now(),
      refresh: async () => {
        left.shift();
        return now();
      },
      subscribe: () => () => {},
      getState: () => ({ status: 'signed-in', username: 'demo' }),
    },
  };
  const held = new Map<string, { token: string; userId: string }>();
  const sdk = {
    registerToken: ({ server, ...one }: { server: string; token: string; userId: string }) =>
      void held.set(server, one),
    findCredential: (url: string) => held.get(url),
    destroyCredentials: () => held.clear(),
    generateToken: async () => ({ token: 'made', expires: 0 }),
    signIn: async () => undefined,
  };
  guard(sdk, setup);
  const told: unknown[] = [];
  const { before } = signing(sdk, setup, request, (...one) => told.push(one));
  return { before, told };
}
// As the SDK writes it, had it found a token for every layer.
const map = JSON.stringify({
  baseMap: { baseMapLayers: [{ url: `${OPEN}?token=before`, token: 'before' }] },
  operationalLayers: [
    { url: LAYER, token: 'before' },
    { url: OPEN, token: 'before', layers: [{ id: 0, token: 'before' }] },
    {
      styleUrl: `${OPEN}/root.json`,
      additionalTokens: [{ url: LAYER, token: 'before' }, { token: 'before' }],
    },
    { url: LAYER, styleUrl: OPEN, token: 'before' },
    { url: FOREIGN, token: 'before' },
  ],
});
const wanted = (token: string) => ({
  baseMap: { baseMapLayers: [{ url: OPEN }] },
  operationalLayers: [
    { url: LAYER, token },
    { url: OPEN, layers: [{ id: 0 }] },
    { styleUrl: `${OPEN}/root.json`, additionalTokens: [{ url: LAYER, token }, {}] },
    { url: LAYER, styleUrl: OPEN },
    { url: FOREIGN },
  ],
});
const paramsFor = (url: string) => ({
  url: `${url}?token=before`,
  requestOptions: { query: { Web_Map_as_JSON: map, token: 'before', f: 'json' } },
});
const printed = ([, options]: unknown[] = []) =>
  JSON.parse((options as { query: { Web_Map_as_JSON: string } }).query.Web_Map_as_JSON);

test('a public layer in a printed map has no token, the first time and after a renewal', async () => {
  const request = vi.fn<Request>(async (_, { headers }) => {
    if (headers?.['X-Esri-Authorization'] === 'Bearer old')
      throw Object.assign(new Error('498'), { details: { httpStatus: 498 } });
    return { data: { results: [] } };
  });
  const { before, told } = printing(request, ['old', 'good']);
  await before(paramsFor(TASK));
  expect(request).toHaveBeenCalledTimes(2);
  expect(printed(request.mock.calls[0])).toEqual(wanted('old'));
  expect(printed(request.mock.calls[1])).toEqual(wanted('good'));
  for (const [url, { method }] of request.mock.calls) expect([url, method]).toEqual([TASK, 'post']);
  expect(JSON.stringify(told)).not.toMatch(/before|good|old/);
});
test.each([
  ['a public server', OPEN],
  ['a foreign server', FOREIGN],
])('a map to print never goes to %s, and what is kept of it holds no token', async (_, url) => {
  const request = vi.fn<Request>();
  const { before, told } = printing(request);
  const params = paramsFor(url);
  const error = await before(params).catch((thrown: unknown) => thrown);
  expect(String(error)).toContain('foreign');
  expect(request).not.toHaveBeenCalled();
  expect(JSON.stringify([params, told, error, String(error)])).not.toMatch(/before|good/);
});
test('a print that fails keeps no token of any layer', async () => {
  const { before, told } = printing(() =>
    Promise.reject(Object.assign(new Error('500'), { details: { httpStatus: 500 } })),
  );
  const params = paramsFor(TASK);
  await expect(before(params)).rejects.toThrow('500');
  expect(JSON.stringify([params, told])).not.toMatch(/before|good/);
});
