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
const ask = (page: Page, url: string, options: Parameters<MapSession['ask']>[1] = {}) =>
  page.evaluate(([url, options]) => (window as unknown as Harness).session.ask(url, options), [
    url,
    options,
  ] as const);
const state = (page: Page) => page.evaluate(() => (window as unknown as Harness).session.state());
const signIn = (page: Page) => page.evaluate(() => (window as unknown as Harness).session.signIn());
const picture = (page: Page) => page.locator('#map').screenshot();

async function start(page: Page, trustedUrls?: string[]): Promise<void> {
  await page.goto('/tests/pages/map-session.html');
  await page.waitForFunction(() => 'session' in window);
  await signIn(page);
  await page.evaluate((urls) => (window as unknown as Harness).session.start(urls), trustedUrls);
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
  portal,
  maps,
  renewals,
}) => {
  await start(page);
  maps.tokens.layerDies();
  portal.oauth.options.failure = 'http-500';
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
test('a server that refuses every token costs one renewal', async ({ page, maps, renewals }) => {
  await start(page);
  maps.before = async ({ pathname }) => {
    if (pathname.startsWith('/server/')) maps.tokens.layerDies();
  };
  expect(await show(page, WEBMAPS.cluster)).toMatchObject([
    { problem: 'forbidden' },
    { problem: 'forbidden' },
  ]);
  for (let i = 0; i < 5; i++) expect(await ask(page, zones)).toBe('forbidden');
  expect(renewals).toHaveLength(1);
  // The portal has not refused anything.
  expect(await ask(page, `${PORTAL}/sharing/rest/portals/self`)).toBe('ok');
});
test('two tabs hold their maps on their own', async ({ page, context, maps, renewals }) => {
  await start(page);
  expect(await show(page, WEBMAPS.simple)).toEqual([ZONES]);
  const other = await context.newPage();
  await start(other);
  expect(await show(other, WEBMAPS.simple)).toEqual([ZONES]);
  maps.tokens.layerDies();
  expect(await Promise.all([ask(page, zones), ask(other, zones)])).toEqual(['ok', 'ok']);
  // One for each: their sessions are not the same.
  expect(renewals).toHaveLength(2);
  await page.evaluate(() => (window as unknown as Harness).session.signOut());
  expect(await ask(page, zones)).toBe('session-lost');
  expect(await show(other, WEBMAPS.simple)).toEqual([ZONES]);
  await other.close();
});
// To a path that may not receive a token, on a host that the security policy allows.
const STOLEN = `${new URL(PORTAL).origin}/other/steal`;
const redirecting = async (page: Page, address: RegExp) => {
  const followed: string[] = [];
  page.context().on('request', (request) => {
    if (request.url().startsWith(STOLEN))
      followed.push(`${request.url()} ${request.headers()['x-esri-authorization']}`);
  });
  await page
    .context()
    .route(address, (route) =>
      route.fulfill({ status: 302, headers: { location: STOLEN, 'access-control-allow-origin': '*' } }),
    );
  return followed;
};
test('no redirection is followed, whatever is asked, and the failure says so', async ({ page, baseURL }) => {
  await start(page);
  const followed = await redirecting(page, /\/server\/rest\/moved\/|\/sdk\/moved|\/glyphs\/moved/);
  const moved = `${new URL(PORTAL).origin}/server/rest/moved`;
  const answers = {
    description: await ask(page, `${moved}/FeatureServer/0`),
    query: await ask(page, `${moved}/FeatureServer/0/query`, { method: 'post' }),
    features: await ask(page, `${moved}/FeatureServer/0/query`, { responseType: 'array-buffer' }),
    tile: await ask(page, `${moved}/MapServer/tile/1/2/3`, { responseType: 'image' }),
    symbol: await ask(page, `${moved}/images/a.png`, { responseType: 'blob' }),
    native: await ask(page, `${moved}/images/a.png`, { responseType: 'native' }),
    font: await ask(page, `${baseURL}/glyphs/moved/0-255.pbf`, { responseType: 'array-buffer' }),
    asset: await ask(page, `${baseURL}/sdk/moved.json`),
  };
  expect(followed).toEqual([]);
  expect(new Set(Object.values(answers)), JSON.stringify(answers)).toEqual(new Set(['redirected']));
});
test('a layer that is redirected fails alone, and its token goes nowhere', async ({ page }) => {
  await start(page);
  const followed = await redirecting(page, /\/FeatureServer\/0(\?|$)/);
  const shown = await show(page, WEBMAPS.cluster);
  expect(followed).toEqual([]);
  expect(shown).toEqual([
    { ...ZONES, features: 0, problem: 'redirected' },
    { ...ZONES, title: 'Repairs', features: 800 },
  ]);
});
test('the queries of a Worker are not redirected either', async ({ page }) => {
  await start(page);
  const followed = await redirecting(page, /\/FeatureServer\/0\/query/);
  expect(await show(page, WEBMAPS.simple).catch(() => [])).not.toEqual([ZONES]);
  expect(followed).toEqual([]);
});
test('a server that names another host for its answers does not send the token out of what is allowed', async ({
  page,
  context,
  portal,
}) => {
  const { origin, host } = new URL(PORTAL);
  const data = 'https://data.example';
  const service = `${data}/gis/rest/services/A/FeatureServer/0`;
  // As if the settings named this server too.
  await page.route('**/map-session.html', async (route) => {
    const response = await route.fetch();
    const policy = response.headers()['content-security-policy'] ?? '';
    const more = policy.replace("connect-src 'self'", `connect-src 'self' ${data}`);
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': more } });
  });
  const answer = { json: { preferredHost: host }, headers: { 'access-control-allow-origin': '*' } };
  await context.route(`${data}/**`, (route) => route.fulfill(answer));
  const received: string[] = [];
  await context.route(`${origin}/gis/**`, (route) => {
    received.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill(answer);
  });
  const askAll = async () => [
    await ask(page, service),
    await ask(page, `${service}/query`, { method: 'post' }),
    await ask(page, `${service}/images/a`, { responseType: 'image' }),
    await ask(page, `${service}/query`, { responseType: 'native' }),
    // What a Worker asks for, to send it by itself.
    await ask(page, `${service}/query`, { responseType: 'native-request-init' }),
  ];
  await start(page, [`${data}/gis`]);
  expect(await ask(page, service)).toBe('ok');
  const refused = await askAll();
  expect(received).toEqual([]);
  expect(refused).toEqual(Array(5).fill('forbidden'));

  // The same host, once its path is allowed.
  await page.evaluate(
    (urls) => (window as unknown as Harness).session.start(urls),
    [`${data}/gis`, `${origin}/gis`],
  );
  expect(await ask(page, service)).toBe('ok');
  expect(await ask(page, `${service}/query`, { method: 'post' })).toBe('ok');
  expect(received).toHaveLength(2);
  // The other tests reach the portal only.
  portal.addresses.splice(0, Infinity, ...portal.addresses.filter((address) => !address.startsWith(data)));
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
  // One that a map does without, and without a word, must leave packages/core/src/security.ts.
  for (const { without, removed, sign, opens } of [
    { without: 'WebAssembly', removed: " 'wasm-unsafe-eval'", sign: 'script-src wasm-eval', opens: false },
    // The SDK then does the work of its Workers in the page.
    {
      without: 'Workers from a blob',
      removed: / blob:(?=; connect-src)/,
      sign: 'worker-src blob',
      opens: true,
    },
    // Nothing is seen, but every map breaks the policy.
    ...[/(?<='unsafe-hashes') 'sha256-[^']+'/, / 'sha256-[^']+'(?=; font-src)/].map((removed, i) => ({
      ...{ without: `style ${i + 1}`, removed, sign: 'style-src-attr inline', opens: true },
    })),
  ])
    test(`a map breaks it without ${without}`, async ({ page, problems }) => {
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
      const shown = show(page, WEBMAPS.simple);
      await (opens ? expect(shown).resolves.toEqual([ZONES]) : expect(shown).rejects.toThrow('unreachable'));
      await expect.poll(() => problems.join()).toContain(sign);
      // Those of this test, that the guard must not see.
      expect(problems.splice(0).filter((problem) => !problem.includes(sign))).toEqual([]);
    });
});
