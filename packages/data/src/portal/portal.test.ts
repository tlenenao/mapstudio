import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import type { TokenSource } from '../runtime/token.ts';
import {
  createPortalClient,
  createPortalContents,
  type PortalContentsDeps,
  type PortalItem,
} from './index.ts';

const PORTAL = 'https://portal.example/portal';
const REST = `${PORTAL}/sharing/rest`;
const PRINT = 'https://portal.example/server/rest/services/Print/GPServer/Export%20Web%20Map';
const TOKEN = 'secret-token-1';
const RENEWED = 'secret-token-2';
const idOf = (n: number) => n.toString(16).padStart(32, '0');
const [MAP, GROUND, PLAIN, VECTOR_GROUP, IMAGE_GROUP] = [1, 2, 3, 4, 5].map(idOf) as [
  string,
  string,
  string,
  string,
  string,
];

type Call = { path: string; params: Record<string, string>; url: string; init: RequestInit };
type Answer = (call: Call) => unknown;
let calls: Call[];
/** Each path of the portal gives an object, or a whole response. An unknown one fails. */
function serve(answers: Record<string, Answer>) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = `${url.origin}${url.pathname}`.replace(REST, '');
    const call = { path, params: Object.fromEntries(url.searchParams), url: String(input), init };
    calls.push(call);
    const answer = answers[path];
    if (!answer) throw new Error(`No answer for ${path}`);
    const given = await answer(call);
    return given instanceof Response ? given : Response.json(given);
  });
}
const failure = (code: number) => ({ error: { code, message: `refused ${TOKEN}`, details: [TOKEN] } });
const page = (...results: unknown[]) => ({ total: results.length, start: 1, nextStart: -1, results });
const raw = (id: string, changes: object = {}) => ({
  id,
  title: `Item ${id.at(-1)}`,
  owner: 'cartographer',
  type: 'Web Map',
  thumbnail: 'thumbnail/preview.png',
  url: null,
  ...changes,
});
const itemOf = (id: string, changes: Partial<PortalItem> = {}): PortalItem => ({
  id,
  title: `Item ${id.at(-1)}`,
  owner: 'cartographer',
  thumbnail: 'thumbnail/preview.png',
  url: null,
  ...changes,
});
const picture = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });

const setup = (changes: Partial<PortalContentsDeps> = {}) => {
  const tokens = {
    freshToken: vi.fn(async () => ({ token: TOKEN })),
    refresh: vi.fn(async () => ({ token: RENEWED })),
  } satisfies TokenSource;
  const deps = {
    ...{ tokens, portalUrl: PORTAL, basemap: null, printUrl: null },
    trustedUrls: [PORTAL, 'https://portal.example/server'],
    ...changes,
  };
  return { tokens, client: createPortalClient(deps), ...createPortalContents(deps) };
};
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => {
      expect(JSON.stringify([error, error.message, error.cause, error.stack])).not.toMatch(/secret|refused /);
      return error.code;
    },
  );
const never = new AbortController().signal;
const paths = () => calls.map(({ path }) => path);
const headerOf = ({ init }: Call) => new Headers(init.headers).get('x-esri-authorization');

beforeEach(() => {
  calls = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  expect(console.warn).not.toHaveBeenCalled();
  // Whatever the test: a token is never in an address, and nothing follows a redirection or sends a cookie.
  for (const { url, init } of calls) {
    expect(url).not.toContain('secret');
    expect(String(init.body ?? '')).not.toContain('secret');
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' });
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a search: the type asked for, thirty results, the token in a header', async () => {
  serve({ '/search': () => page(raw(MAP)) });
  const { findItems } = setup({ portalUrl: `${PORTAL}/` });
  expect(await findItems({ kind: 'web-map', text: ' bicycle  repairs ', mine: false }, never)).toEqual([
    itemOf(MAP),
  ]);
  expect(calls[0]?.params).toEqual({
    f: 'json',
    q: 'type:"Web Map" AND ("bicycle" OR bicycle*) AND ("repairs" OR repairs*)',
    num: '30',
  });
  expect(calls.map(headerOf)).toEqual([`Bearer ${TOKEN}`]);
});
test('without a text: the latest first', async () => {
  serve({ '/search': () => page() });
  expect(await setup().findItems({ kind: 'feature-layer', text: '  ', mine: false }, never)).toEqual([]);
  expect(calls[0]?.params).toMatchObject({
    ...{ q: 'type:"Feature Service"', sortField: 'modified', sortOrder: 'desc' },
  });
});
test('my items: those of the name that the portal gives', async () => {
  serve({
    '/community/self': () => ({ username: 'DOMAIN\\a" OR owner:"b' }),
    '/search': () => page(),
  });
  await setup().findItems({ kind: 'web-map', text: '', mine: true }, never);
  expect(calls[1]?.params.q).toBe('type:"Web Map" AND owner:"DOMAIN\\\\a\\" OR owner:\\"b"');
});
test('my items without a name: never those of everyone', async () => {
  serve({ '/community/self': () => ({}), '/search': () => page(raw(MAP)) });
  expect(await codeOf(setup().findItems({ kind: 'web-map', text: '', mine: true }, never))).toBe(
    'unexpected',
  );
  expect(paths()).toEqual(['/community/self']);
});

const words = (...all: string[]) => all.map((word) => `("${word}" OR ${word}*)`).join(' AND ');
test.each([
  // What people type.
  ['repa', words('repa')],
  ['Repairs BICYCLE', words('repairs', 'bicycle')],
  ['Été 2024', words('été', '2024')],
  ['e\u0301te\u0301', words('été')],
  ["l'atelier zone-3", `"l'atelier" AND "zone-3"`],
  ['repairs - zones', words('repairs', 'zones')],
  // Hostile: no operator leaves the quotes.
  ['") OR type:"', `${words('or')} AND "type:\\""`],
  ['a OR b AND NOT c TO d', words('a', 'or', 'b', 'and', 'not', 'c', 'to', 'd')],
  ['\\" OR owner:x', `${words('or')} AND "owner:x"`],
  ['x\\', '"x\\\\"'],
  ['x\\" y', `"x\\\\\\"" AND ${words('y')}`],
  ['a\n" -type:"Web Map', `${words('a')} AND "-type:\\"Web" AND ${words('map')}`],
  ['a* b~2 ?c x&&y {a TO b]', `"a*" AND "b~2" AND "?c" AND "x&&y" AND "{a" AND ${words('to')} AND "b]"`],
  ['(a) -b +c !d', '"(a)" AND "-b" AND "+c" AND "!d"'],
  ['a&token=x#y', '"a&token=x#y"'],
  ['half \ud83d', words('half')],
  ['x\ud83d', '"x\ufffd"'],
  ['a\u0000b\u0007', words('a', 'b')],
])('the text %j', async (text, conditions) => {
  serve({ '/search': () => page() });
  await setup().findItems({ kind: 'web-map', text, mine: false }, never);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.params).toEqual({ f: 'json', num: '30', q: `type:"Web Map" AND ${conditions}` });
});
test('a text of signs only is no text', async () => {
  serve({ '/search': () => page() });
  await setup().findItems({ kind: 'web-map', text: '") * \\ ||', mine: false }, never);
  expect(calls[0]?.params).toMatchObject({ q: 'type:"Web Map"', sortField: 'modified' });
});
test.each([
  // The hundredth sign is in the last word, at its end, or before it.
  [`${'a'.repeat(95)} repairs`, words('a'.repeat(95))],
  [`${'a'.repeat(92)} repairs zones`, words('a'.repeat(92), 'repairs')],
  [`${'a'.repeat(99)} repairs`, words('a'.repeat(99))],
  // Alone, its beginning is better than a search for everything.
  ['a'.repeat(200), words('a'.repeat(100))],
])('a long text is cut between two words: %#', async (text, conditions) => {
  serve({ '/search': () => page() });
  await setup().findItems({ kind: 'web-map', text, mine: false }, never);
  expect(calls[0]?.params.q).toBe(`type:"Web Map" AND ${conditions}`);
});

test('an item without a title, or that is not one, does not break the list', async () => {
  serve({
    '/search': () =>
      page(
        raw(MAP, { title: null, thumbnail: null, owner: undefined }),
        ...[null, 'text', {}, raw('../../x'), raw(PLAIN, { type: 'Web Mapping Application' })],
        raw(GROUND, { title: '  ', name: 'ground', url: 'javascript:alert(1)', thumbnail: '../../self' }),
        raw(PLAIN, { url: 'https://portal.example/server/rest/services/A/MapServer' }),
      ),
  });
  expect(await setup().findItems({ kind: 'web-map', text: '', mine: false }, never)).toEqual([
    itemOf(MAP, { title: '', thumbnail: null, owner: '' }),
    itemOf(GROUND, { title: 'ground', thumbnail: null }),
    itemOf(PLAIN, { url: 'https://portal.example/server/rest/services/A/MapServer' }),
  ]);
});
test.each([
  [{ '/search': () => failure(400) }, 'query'],
  [{ '/search': () => failure(403) }, 'denied'],
  [{ '/search': () => ({ results: 'none' }) }, 'unexpected'],
  [{ '/search': () => new Response('<html>') }, 'unexpected'],
  [{ '/search': () => new Response('', { status: 503 }) }, 'unreachable'],
])('a search that fails says why: %#', async (answers, code) => {
  serve(answers);
  expect(await codeOf(setup().findItems({ kind: 'web-map', text: '', mine: false }, never))).toBe(code);
});
test('a refused token is renewed once', async () => {
  serve({ '/search': (call) => (headerOf(call)?.endsWith(RENEWED) ? page(raw(MAP)) : failure(498)) });
  const { findItems, tokens } = setup();
  expect(await findItems({ kind: 'web-map', text: '', mine: false }, never)).toHaveLength(1);
  expect(tokens.refresh.mock.calls).toEqual([[TOKEN]]);
  expect(calls).toHaveLength(2);
});
test('a portal that is not trusted gets no token', async () => {
  serve({ '/search': () => failure(499) });
  const { findItems, tokens } = setup({ trustedUrls: ['https://portal.example/server'] });
  expect(await codeOf(findItems({ kind: 'web-map', text: '', mine: false }, never))).toBe('sign-in-needed');
  expect(calls.map(headerOf)).toEqual([null]);
  expect(tokens.freshToken).not.toHaveBeenCalled();
});

test('one item and its data', async () => {
  serve({
    [`/content/items/${MAP}`]: () => raw(MAP, { modified: 5 }),
    [`/content/items/${MAP}/data`]: () => ({ version: '2.35' }),
    [`/content/items/${PLAIN}/data`]: () => failure(400),
  });
  const { client } = setup();
  expect(await client.item(MAP, never)).toMatchObject({ id: MAP, modified: 5 });
  expect(await client.itemData(MAP, never)).toEqual({ version: '2.35' });
  expect(await codeOf(client.itemData(PLAIN, never))).toBe('query');
});
test.each(['', '../self', `${MAP}/data`, `${MAP}?x`, MAP.toUpperCase().replace('0', 'G')])(
  'what is not an identifier is never sent: %j',
  async (id) => {
    serve({});
    const { client } = setup();
    expect(await codeOf(client.item(id, never))).toBe('unexpected');
    expect(await codeOf(client.itemData(id, never))).toBe('unexpected');
    expect(calls).toEqual([]);
  },
);

test('the groups of the person', async () => {
  serve({
    '/community/self': () => ({
      username: 'a',
      groups: [{ id: MAP, title: 'Maps', owner: 'b' }, { id: PLAIN, title: null }, null, { title: 'none' }],
    }),
  });
  expect(await setup().readGroups(never)).toEqual([
    { id: MAP, title: 'Maps' },
    { id: PLAIN, title: '' },
  ]);
  serve({ '/community/self': () => ({ username: 'a' }) });
  expect(await setup().readGroups(never)).toEqual([]);
  serve({ '/community/self': () => failure(500) });
  expect(await codeOf(setup().readGroups(never))).toBe('query');
});

const self = (changes: object = {}) => ({
  useVectorBasemaps: true,
  basemapGalleryGroupQuery: 'title:"Images" AND owner:admin',
  vectorBasemapGalleryGroupQuery: 'title:"Vectors" AND owner:admin',
  defaultBasemap: { id: PLAIN, title: 'Item 3', baseMapLayers: [] },
  defaultVectorBasemap: { title: 'Item 2', baseMapLayers: [] },
  helperServices: { printTask: { url: PRINT } },
  ...changes,
});
const gallery = (own: object = self(), more: Record<string, Answer> = {}) =>
  serve({
    '/portals/self': () => own,
    '/community/groups': ({ params }) =>
      page({ id: params.q?.includes('Vectors') ? VECTOR_GROUP : IMAGE_GROUP }),
    '/search': ({ params }) => page(raw(params.q?.includes(VECTOR_GROUP) ? GROUND : PLAIN)),
    [`/content/items/${MAP}`]: () => raw(MAP),
    [`/content/items/${PLAIN}`]: () => raw(PLAIN),
    ...more,
  });

test('the gallery of the organisation: the vector one if it prefers it, its default by title', async () => {
  gallery();
  expect(await setup().readGallery(never)).toEqual({
    default: itemOf(GROUND),
    items: [itemOf(GROUND)],
    printUrl: PRINT,
    printRefused: false,
    problem: null,
  });
  expect(calls[1]?.params).toMatchObject({ q: 'title:"Vectors" AND owner:admin', num: '1' });
  expect(calls[2]?.params).toMatchObject({ q: `type:"Web Map" AND group:"${VECTOR_GROUP}"`, num: '100' });
});
test('the other gallery otherwise', async () => {
  for (const changes of [{ useVectorBasemaps: false }, { vectorBasemapGalleryGroupQuery: '' }]) {
    gallery(self(changes));
    expect((await setup().readGallery(never)).items).toEqual([itemOf(PLAIN)]);
  }
});
test('the setting of the deployment comes before the default of the organisation', async () => {
  gallery();
  expect((await setup({ basemap: MAP }).readGallery(never)).default).toEqual(itemOf(MAP));
  // Not another one in its place: the maps of the page would not have it.
  gallery(self(), { [`/content/items/${MAP}`]: () => failure(400) });
  const found = await setup({ basemap: MAP }).readGallery(never);
  expect([found.default, found.items.length]).toEqual([null, 1]);
});
test.each<[string, object, Record<string, Answer>, string]>([
  ['an empty gallery', {}, { '/search': () => page() }, 'empty'],
  ['a group that is not seen', {}, { '/community/groups': () => page() }, 'no-group'],
  ['no gallery at all', { basemapGalleryGroupQuery: null }, {}, 'no-group'],
  ['a forbidden group', {}, { '/community/groups': () => failure(403) }, 'denied'],
  ['a search that fails', {}, { '/search': () => failure(500) }, 'query'],
])('%s: an empty list and why, the default stays', async (_, changes, answers, problem) => {
  gallery(self({ useVectorBasemaps: false, ...changes }), answers);
  expect(await setup().readGallery(never)).toEqual({
    ...{ default: itemOf(PLAIN), items: [], printUrl: PRINT, printRefused: false, problem },
  });
});
test('a lost session, or a portal that does not answer, is not an empty gallery', async () => {
  gallery(self(), { '/community/groups': () => failure(498) });
  expect(await codeOf(setup().readGallery(never))).toBe('token');
  gallery(self(), { [`/content/items/${MAP}`]: () => failure(498) });
  expect(await codeOf(setup({ basemap: MAP }).readGallery(never))).toBe('token');
  gallery(failure(500));
  expect(await codeOf(setup().readGallery(never))).toBe('query');
});
test('the print service: that of the deployment first, and only a trusted one', async () => {
  const other = 'https://portal.example/server/rest/services/Other/GPServer/Print';
  gallery();
  expect((await setup({ printUrl: other }).readGallery(never)).printUrl).toBe(other);
  const printOf = async (url: unknown, changes: Partial<PortalContentsDeps> = {}) => {
    gallery(self({ helperServices: { printTask: { url } } }));
    const { printUrl, printRefused } = await setup(changes).readGallery(never);
    return [printUrl, printRefused];
  };
  for (const url of [
    'https://elsewhere.example/print',
    'https://portal.example.evil.example/server',
    PRINT.replace('https://', 'https://someone:secret@'),
    PRINT.replace('https://', 'https://someone@'),
    `${PRINT}?token=x`,
    `${PRINT}#x`,
    5,
  ])
    expect(await printOf(url), String(url)).toEqual([null, true]);
  for (const url of [null, undefined, '']) expect(await printOf(url)).toEqual([null, false]);
  // Refused, that of the deployment is not replaced in silence.
  expect(await printOf(PRINT, { printUrl: 'https://elsewhere.example/print' })).toEqual([null, true]);
  gallery(self({ helperServices: null }));
  expect(await setup().readGallery(never)).toMatchObject({ printUrl: null, printRefused: false });
});
test('a search among the backgrounds stays in their group', async () => {
  gallery();
  const { findItems } = setup();
  expect(await findItems({ kind: 'basemap', text: 'x', mine: false }, never)).toEqual([itemOf(GROUND)]);
  expect(calls.at(-1)?.params.q).toBe(`type:"Web Map" AND group:"${VECTOR_GROUP}" AND ("x" OR x*)`);
  calls = [];
  gallery(self(), { '/community/groups': () => page() });
  expect(await findItems({ kind: 'basemap', text: '', mine: false }, never)).toEqual([]);
  expect(paths()).not.toContain('/search');
});

const THUMBNAIL = `/content/items/${MAP}/info/thumbnail/preview.png`;
test('a thumbnail: read with the token in a header, given as a file', async () => {
  serve({ [THUMBNAIL]: picture });
  const blob = await setup().thumbnailOf(itemOf(MAP), never);
  expect([blob?.type, blob?.size]).toEqual(['image/png', 3]);
  expect(calls.map(headerOf)).toEqual([`Bearer ${TOKEN}`]);
});
test.each(['image/jpg', 'IMAGE/JPEG', 'image/webp; q=1'])('a thumbnail of type %s', async (type) => {
  serve({ [THUMBNAIL]: () => new Response(new Uint8Array(3), { headers: { 'content-type': type } }) });
  expect((await setup().thumbnailOf(itemOf(MAP), never))?.size).toBe(3);
});
test('5 MB at most are read, even of a type that is refused', async () => {
  let sent = 0;
  const pull = (controller: ReadableStreamDefaultController) => {
    if (sent++ < 64) controller.enqueue(new Uint8Array(2 ** 20).fill(32));
    else controller.close();
  };
  serve({
    [THUMBNAIL]: () =>
      new Response(new ReadableStream({ pull }), { headers: { 'content-type': 'text/html' } }),
  });
  expect(await setup().thumbnailOf(itemOf(MAP), never)).toBeNull();
  expect(sent).toBeLessThan(9);
});
test.each<[string, Answer]>([
  ['gone', () => failure(400)],
  ['refused', () => failure(403)],
  ['404', () => new Response('', { status: 404 })],
  ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['a page', () => new Response('<html>', { headers: { 'content-type': 'text/html' } })],
  // It may hold a script.
  ['a drawing', () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })],
  [
    'too large',
    () => new Response(new Uint8Array(6 * 2 ** 20), { headers: { 'content-type': 'image/png' } }),
  ],
])('a thumbnail that cannot be read is null: %s', async (_, answer) => {
  serve({ [THUMBNAIL]: answer });
  expect(await setup().thumbnailOf(itemOf(MAP), never)).toBeNull();
  expect(calls).toHaveLength(1);
});
test('no thumbnail, or a strange name: nothing is sent', async () => {
  serve({});
  const names = [
    null,
    'thumbnail/../../data',
    'thumbnail/a?b',
    'thumbnail/..',
    'https://elsewhere.example/a.png',
  ];
  for (const thumbnail of names)
    expect(await setup().thumbnailOf(itemOf(MAP, { thumbnail }), never)).toBeNull();
  expect(await setup().thumbnailOf(itemOf('../x'), never)).toBeNull();
  expect(calls).toEqual([]);
});
test('a thumbnail whose token is refused is asked once more', async () => {
  serve({ [THUMBNAIL]: (call) => (headerOf(call)?.endsWith(RENEWED) ? picture() : failure(498)) });
  expect((await setup().thumbnailOf(itemOf(MAP), never))?.size).toBe(3);
});
test('four thumbnails at once, and a search does not wait for them', async () => {
  const waiting: (() => void)[] = [];
  serve({
    [THUMBNAIL]: () => new Promise((resolve) => waiting.push(() => resolve(picture()))),
    '/search': () => page(),
  });
  const { thumbnailOf, findItems } = setup();
  const all = Array.from({ length: 9 }, () => thumbnailOf(itemOf(MAP), never));
  await findItems({ kind: 'web-map', text: '', mine: false }, never);
  expect(waiting).toHaveLength(4);
  while (calls.length < 10 || waiting.length > 0) {
    for (const answer of waiting.splice(0)) answer();
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect((await Promise.all(all)).every((blob) => blob?.size === 3)).toBe(true);
});
test('cancelled: always said, even for a thumbnail or a gallery', async () => {
  const controller = new AbortController();
  gallery(self(), {
    [THUMBNAIL]: () => new Promise(() => {}),
    '/community/groups': () => new Promise(() => {}),
  });
  const { thumbnailOf, readGallery, findItems } = setup();
  const running = [thumbnailOf(itemOf(MAP), controller.signal), readGallery(controller.signal)].map(codeOf);
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  expect(await Promise.all(running)).toEqual(['aborted', 'aborted']);
  const sent = calls.length;
  expect(await codeOf(findItems({ kind: 'web-map', text: '', mine: false }, controller.signal))).toBe(
    'aborted',
  );
  expect(calls).toHaveLength(sent);
});
