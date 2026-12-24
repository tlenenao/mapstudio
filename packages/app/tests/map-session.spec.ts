// The real SDK of the maps against the fake services: its session, and what its pages are allowed. To run again at
// each update of the SDK.
import { PORTAL } from '@mapstudio/auth/testing';
import type { Page } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { MapSession } from './pages/map-session.ts';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';

type Fixtures = { portal: Portal; maps: Maps; renewals: string[] };
const test = base.extend<Fixtures>({
  portal: [
    async ({ context }, use) => {
      const portal = await simulatePortal(context);
      await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
      await use(portal);
    },
    { auto: true },
  ],
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
  // The addresses of the tokens asked by a refresh.
  renewals: async ({ context }, use) => {
    const renewals: string[] = [];
    context.on('request', (request) => {
      if (new URLSearchParams(request.postData() ?? '').get('grant_type') === 'refresh_token')
        renewals.push(request.url());
    });
    await use(renewals);
  },
});
test.use({
  fixedClock: false,
  // The first one as in the common configuration. No graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 90_000 });

const { zones } = ADDRESSES;
const ZONES = { title: 'Zones', features: 60, problem: null };
type Harness = { session: MapSession };
const show = (page: Page, id: string) =>
  page.evaluate((id) => (window as unknown as Harness).session.show(id), id);
const ask = (page: Page, url: string) =>
  page.evaluate((url) => (window as unknown as Harness).session.ask(url), url);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).session.state());
const signIn = (page: Page) => page.evaluate(() => (window as unknown as Harness).session.signIn());
const picture = (page: Page) => page.locator('#map').screenshot();

async function start(page: Page): Promise<void> {
  await page.goto('/tests/pages/map-session.html');
  await page.waitForFunction(() => 'session' in window);
  await signIn(page);
  await page.evaluate(() => (window as unknown as Harness).session.start());
}

test.afterEach(async ({ page, context, baseURL, portal, maps }) => {
  await expectNoLeak(page, portal);
  // The tokens that the portal gives for one server.
  expect([...portal.addresses, ...portal.logs].filter((text) => /server-\d/.test(text))).toEqual([]);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
  const own = new URL(baseURL ?? '').origin;
  const hosts = portal.addresses
    .map((address) => new URL(address))
    .filter(({ protocol }) => protocol !== 'data:');
  expect([...new Set(hosts.map(({ origin }) => origin))].filter((host) => host !== own)).toEqual([
    new URL(PORTAL).origin,
  ]);
  // The SDK opened no window, in the page or beside it.
  expect(context.pages()).toHaveLength(1);
  await expect(page.locator('[class*="identity"], dialog, [role="dialog"]')).toHaveCount(0);
});

test('a map is shown with the session of the person, whose token stays in a header', async ({
  page,
  maps,
  renewals,
}) => {
  await start(page);
  expect(await show(page, WEBMAPS.cluster)).toEqual([ZONES, { ...ZONES, title: 'Repairs', features: 800 }]);
  // X-Esri-Authorization is enough: nothing goes in a body, and `maxUrlLength` is as before.
  expect(new Set(maps.requests.map(({ token }) => token))).toEqual(new Set(['header']));
  expect(renewals).toEqual([]);
  // For the print, which writes the tokens of the layers itself.
  expect(await page.evaluate((url) => (window as unknown as Harness).session.holdsToken(url), zones)).toBe(
    true,
  );
});
test('a layer that refuses the token early is shown after one renewal', async ({ page, maps, renewals }) => {
  await start(page);
  maps.tokens.layerDies();
  expect(await show(page, WEBMAPS.simple)).toEqual([ZONES]);
  expect(renewals).toHaveLength(1);
});
test('a portal that refuses the token early opens the map after one renewal', async ({
  page,
  portal,
  renewals,
}) => {
  await start(page);
  portal.oauth.accessTokens.clear();
  expect(await show(page, WEBMAPS.simple)).toEqual([ZONES]);
  expect(renewals).toHaveLength(1);
});
test('a renewal that fails is waited for, then the layer fails, without a loop', async ({
  page,
  maps,
  renewals,
}) => {
  await start(page);
  maps.tokens.layerDies();
  maps.fail.add('refresh');
  expect(await show(page, WEBMAPS.simple)).toEqual([{ ...ZONES, features: 0, problem: 'unreachable' }]);
  expect(await state(page)).toBe('signed-in');
  const tried = renewals.length;
  expect(tried).toBeGreaterThan(1);
  await page.waitForTimeout(2000);
  expect(renewals).toHaveLength(tried);
});
test('a lost session leaves the last image and asks for nothing more, until the person is back', async ({
  page,
  portal,
  maps,
}) => {
  await start(page);
  await show(page, WEBMAPS.simple);
  const before = await picture(page);
  maps.tokens.layerDies();
  portal.oauth.options.failure = 'refused';
  expect(await ask(page, zones)).toBe('session-lost');
  expect(await state(page)).toBe('lost');
  expect((await picture(page)).equals(before)).toBe(true);
  const sent = portal.addresses.length;
  await page.evaluate(() => (window as unknown as Harness).session.move(0.2));
  expect(await ask(page, `${PORTAL}/sharing/rest/portals/self`)).toBe('session-lost');
  await page.waitForTimeout(1000);
  expect(
    portal.addresses.slice(sent).filter((address) => address.startsWith(new URL(PORTAL).origin)),
  ).toEqual([]);

  portal.oauth.options.failure = 'none';
  // In the same page: its unsaved work stays.
  await signIn(page);
  expect(await ask(page, zones)).toBe('ok');
  expect(await show(page, WEBMAPS.simple)).toEqual([ZONES]);
});
test('nothing is sent once the person has signed out', async ({ page }) => {
  await start(page);
  expect(await ask(page, zones)).toBe('ok');
  await page.evaluate(() => (window as unknown as Harness).session.signOut());
  expect(await ask(page, zones)).not.toBe('ok');
  expect(await page.evaluate((url) => (window as unknown as Harness).session.holdsToken(url), zones)).toBe(
    false,
  );
});
// The guard of fixtures.ts sees that nothing was sent to it.
test('a layer of a foreign server fails alone', async ({ page }) => {
  await start(page);
  const shown = await show(page, WEBMAPS.foreign);
  expect(shown).toContainEqual(ZONES);
  expect(shown.filter(({ problem }) => problem)).toMatchObject([{ problem: 'forbidden' }]);
});
test('a missing font is said once', async ({ page, baseURL, maps }) => {
  await start(page);
  maps.fail.add('glyphs');
  for (const range of ['0-255', '256-511'])
    expect(await ask(page, `${baseURL}/glyphs/Some%20Font/${range}.pbf`)).toBe('not-found');
  expect(await page.evaluate(() => (window as unknown as Harness).session.problems)).toEqual([
    'map: not-found, font Some Font',
  ]);
});

test.describe('the security policy', () => {
  // The size of the picture then differs from that of its box.
  test.use({ deviceScaleFactor: 2 });
  const canvasWidth = (page: Page) =>
    page
      .locator('#map canvas')
      .first()
      .evaluate((canvas) => canvas.getBoundingClientRect().width);
  test('is enough for a map', async ({ page }) => {
    await start(page);
    expect(await show(page, WEBMAPS.simple)).toEqual([ZONES]);
    expect(await canvasWidth(page)).toBe(680);
  });
  // Each one that a map can do without must leave packages/core/src/security.ts.
  for (const { removed, sign } of [
    { removed: " 'wasm-unsafe-eval'", sign: /script-src/ },
    { removed: / blob:(?=; connect-src)/, sign: /worker-src/ },
    { removed: / 'sha256-[^']+'(?=; font-src)/, sign: /style-src-attr/ },
    { removed: /(?<='unsafe-hashes') 'sha256-[^']+'/, sign: /style-src-attr/ },
  ])
    test(`allows nothing useless: ${removed}`, async ({ page, problems }) => {
      await page.route('**/map-session.html', async (route) => {
        const response = await route.fetch();
        const policy = response.headers()['content-security-policy'] ?? '';
        const less = policy.replace(removed, '');
        expect(less).not.toBe(policy);
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'content-security-policy': less },
        });
      });
      await start(page);
      // It may never end.
      show(page, WEBMAPS.simple).then(
        (shown) => console.log(`${removed}`, JSON.stringify(shown)),
        (e) => console.log(`${removed}`, e.message.slice(0, 200)),
      );
      await expect.poll(() => problems.length).toBeGreaterThan(0);
      await page.waitForTimeout(8000);
      console.log(`${removed}`, problems, await canvasWidth(page));
      expect(problems.splice(0).join()).toMatch(sign);
    });
});
