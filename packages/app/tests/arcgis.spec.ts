import type { Page } from '@playwright/test';
import { ADDRESSES, type Maps, PRINT, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import { type Portal, signIn, simulatePortal } from './portal.ts';

const PORTAL = 'https://portal.example/portal/sharing/rest';
const test = base.extend<{ portal: Portal; maps: Maps }>({
  portal: async ({ context }, use) => use(await simulatePortal(context)),
  maps: async ({ context, portal }, use) => use(await simulateMaps(context, portal)),
});

// As the page asks: from its own address, which the security policy limits to the portal.
type Asked = { params?: Record<string, string>; bearer?: string; inAddress?: boolean };
const ask = (page: Page, url: string, asked: Asked = {}) =>
  page.evaluate(
    async ([address, { params = {}, bearer, inAddress }]) => {
      const query = new URLSearchParams({ f: 'json', ...params });
      const headers: HeadersInit = bearer ? { 'X-Esri-Authorization': `Bearer ${bearer}` } : {};
      // As the SDK asks its portal.
      const credentials = 'include';
      const response = await (inAddress
        ? fetch(`${address}?${query}`, { headers, credentials })
        : fetch(address, { method: 'POST', body: query, headers, credentials }));
      return { status: response.status, body: await response.json() };
    },
    [url, asked] as const,
  );
async function open(page: Page, { oauth }: Portal) {
  await page.goto('/');
  await signIn(page);
  await expect.poll(() => oauth.accessTokens.size).toBe(1);
  return [...oauth.accessTokens][0] as string;
}

test('a layer wants a token, wherever it is', async ({ page, portal, maps }) => {
  const token = await open(page, portal);
  // Like the real one, an error has the status 200.
  expect(await ask(page, ADDRESSES.zones)).toMatchObject({ status: 200, body: { error: { code: 499 } } });
  const before = maps.requests.length;
  for (const asked of [{ params: { token } }, { bearer: token }, { params: { token }, inAddress: true }])
    expect((await ask(page, ADDRESSES.zones, asked)).body.name).toBe('Zones');
  expect(maps.requests.slice(before).map((request) => request.token)).toEqual(['body', 'header', 'address']);
  expect(JSON.stringify(maps.requests)).not.toContain(token);
  expect((await ask(page, ADDRESSES.forbidden, { bearer: token })).body.error.code).toBe(403);
});

test('the token of a layer dies while the portal still accepts it', async ({ page, portal, maps }) => {
  const token = await open(page, portal);
  maps.tokens.layerDies();
  expect((await ask(page, ADDRESSES.zones, { bearer: token })).body.error.code).toBe(498);
  const item = await ask(page, `${PORTAL}/content/items/${WEBMAPS.simple}`, { bearer: token });
  expect(item.body.type).toBe('Web Map');
});

test('an answer can wait, and a printed file is read', async ({ page, portal, maps }) => {
  const bearer = await open(page, portal);
  const { promise, resolve } = Promise.withResolvers<void>();
  const waiting: string[] = [];
  maps.before = ({ pathname }) => {
    waiting.push(pathname);
    return promise;
  };
  const map = {
    mapOptions: { extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, scale: 1000 },
    exportOptions: { dpi: 300, outputSize: [1063, 709] },
    operationalLayers: [],
  };
  const params = { Web_Map_as_JSON: JSON.stringify(map), Format: 'PDF', Layout_Template: 'MAP_ONLY' };
  const printing = ask(page, `${PRINT.sync}/execute`, { bearer, params });
  await expect.poll(() => waiting).toHaveLength(1);
  expect(maps.prints).toEqual([]);
  resolve();
  const { body } = await printing;
  expect(maps.prints).toHaveLength(1);
  const start = await page.evaluate(
    async (url) => (await (await fetch(url)).text()).slice(0, 5),
    body.results[0].value.url,
  );
  expect(start).toBe('%PDF-');
});

test('a failing refresh, and missing characters', async ({ page, portal, maps }) => {
  await open(page, portal);
  const status = (url: string, body?: string) =>
    page.evaluate(
      async ([address, sent]) =>
        (await fetch(address, sent ? { method: 'POST', body: new URLSearchParams(sent) } : {})).status,
      [url, body] as const,
    );
  maps.fail.add('refresh');
  expect(await status(`${PORTAL}/oauth2/token`, 'grant_type=refresh_token&refresh_token=x')).toBe(500);
  maps.fail.add('glyphs');
  expect(await status('/glyphs/any/0-255.pbf')).toBe(404);
});

test('an undeclared server fails the test', async ({ page, portal, maps, problems }) => {
  await open(page, portal);
  expect(maps.prints).toEqual([]);
  const url = 'https://maps.elsewhere.example/server/rest/services';
  // From a tab without the policy of the application, which would stop the request before the guard.
  const other = await page.context().newPage();
  await other.evaluate((address) => fetch(address).catch(() => {}), url);
  expect(problems.splice(0)).toEqual([`request to ${url}`]);
});

test('an unknown request fails the test', async ({ page, portal, maps }) => {
  const bearer = await open(page, portal);
  expect(maps.prints).toEqual([]);
  // From here only: a failure of what comes before is a real one.
  test.fail();
  await ask(page, `${ADDRESSES.zones}/addFeatures`, { bearer }).catch(() => {});
});
