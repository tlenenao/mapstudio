import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import { createPortalThemes } from './index.ts';

const PORTAL = 'https://portal.example/portal';
const REST = `${PORTAL}/sharing/rest`;
const APPS = `${PORTAL}/apps/experiencebuilder/`;
const APP = '1'.repeat(32);
const DATA = `${REST}/content/items/${APP}/data`;
const VARIABLES = `${APPS}cdn/1234/themes/workshop/variables.json`;
const item = { theme: 'themes/workshop/', customTheme: { colors: { primary: '#8a2f4d' } } };
const base = { colors: { primary: '#2e6f57' } };
const raw = (changes: object = {}) => ({
  ...{ id: APP, type: 'Web Experience', title: ' Repairs ', modified: 5, owner: 'cartographer' },
  ...changes,
});
const failure = (code: number) => ({ error: { code, message: 'refused' } });
const html = () => new Response('<script src="../cdn/1234/jimu-core/init.js"></script>');

let calls: { url: URL; init: RequestInit }[];
function serve(answers: Record<string, () => unknown>) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    const given = await answers[url.origin + url.pathname]?.();
    if (given === undefined) return new Response('', { status: 404 });
    return given instanceof Response ? given : Response.json(given);
  });
}
const themes = () =>
  createPortalThemes({
    tokens: { freshToken: async () => ({ token: 'secret' }), refresh: async () => ({ token: 'secret' }) },
    ...{ portalUrl: `${PORTAL}/`, trustedUrls: [PORTAL] },
  });
const never = new AbortController().signal;
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    ({ code }: DataError) => code,
  );

beforeEach(() => {
  calls = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  expect(console.warn).not.toHaveBeenCalled();
  for (const { url, init } of calls) {
    expect(url.href).not.toContain('secret');
    expect(url.origin).toBe('https://portal.example');
    // The drafts are never read.
    expect(url.pathname).not.toContain('resources');
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    // Only the portal itself gets the token, not its public files.
    expect(new Headers(init.headers).has('x-esri-authorization')).toBe(url.href.startsWith(REST));
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the applications: their type only, without their owners', async () => {
  serve({
    [`${REST}/search`]: () => ({
      results: [raw(), raw({ type: 'Web Experience Template' }), raw({ id: '../x' }), { type: 5 }],
    }),
  });
  expect(await themes().listApps('repairs', never)).toEqual([{ id: APP, title: 'Repairs', modified: 5 }]);
  expect(calls[0]?.url.searchParams.get('q')).toBe('type:"Web Experience" AND ("repairs" OR repairs*)');
});
test('an identifier finds one application, or tells that it is out of reach', async () => {
  const address = `${REST}/content/items/${APP}`;
  serve({ [address]: () => raw({ title: null, modified: 'x' }) });
  expect(await themes().listApps(` ${APP} `, never)).toEqual([{ id: APP, title: '', modified: null }]);
  serve({ [address]: () => raw({ type: 'Web Map' }) });
  expect(await themes().listApps(APP, never)).toEqual([]);
  for (const code of [400, 403]) {
    serve({ [address]: () => failure(code) });
    expect(await codeOf(themes().listApps(APP, never))).toBe('denied');
  }
});
test('the theme: what is published, and the variables of its base', async () => {
  serve({ [DATA]: () => item, [`${APPS}experience/`]: html, [VARIABLES]: () => base });
  expect(await themes().readTheme(APP, never)).toEqual({ item, base });
  expect(calls).toHaveLength(3);
});
test.each<[string, Record<string, () => unknown>]>([
  ['no page', {}],
  ['a page without a number', { [`${APPS}experience/`]: () => new Response('<html>') }],
  ['no variables', { [`${APPS}experience/`]: html }],
  ['an empty file', { [`${APPS}experience/`]: html, [VARIABLES]: () => new Response('') }],
  ['no JSON', { [`${APPS}experience/`]: html, [VARIABLES]: () => new Response('<html>') }],
  [
    'too large',
    { [`${APPS}experience/`]: html, [VARIABLES]: () => new Response(`"${'a'.repeat(2 ** 20)}"`) },
  ],
  [
    'no network',
    {
      [`${APPS}experience/`]: () => {
        throw new TypeError('Failed to fetch');
      },
    },
  ],
])('the import goes on without the base: %s', async (_, answers) => {
  serve({ [DATA]: () => item, ...answers });
  expect(await themes().readTheme(APP, never)).toEqual({ item, base: null });
});
test.each(['themes/../../x/', 'https://elsewhere.example/', 5, undefined])(
  'a theme named %j is never asked for',
  async (theme) => {
    serve({ [DATA]: () => ({ ...item, theme }) });
    expect((await themes().readTheme(APP, never)).base).toBeNull();
    expect(calls).toHaveLength(1);
  },
);
test('an application out of reach, and an import that is left', async () => {
  serve({ [DATA]: () => failure(400) });
  expect(await codeOf(themes().readTheme(APP, never))).toBe('denied');
  const left = new AbortController();
  serve({
    [DATA]: () => item,
    [`${APPS}experience/`]: () => {
      left.abort();
      throw new DOMException('left', 'AbortError');
    },
  });
  expect(await codeOf(themes().readTheme(APP, left.signal))).toBe('aborted');
});
