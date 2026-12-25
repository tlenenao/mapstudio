// `openMap` against the fake services: what is shown, what changes, and what is asked for it.

import { PORTAL } from '@mapstudio/auth/testing';
import { type LayerSetting, neutralLayer, neutralSpec, type Renderer } from '@mapstudio/core';
import type { MapState } from '@mapstudio/map';
import type { CDPSession, Page } from '@playwright/test';
import { STYLE, VECTOR_TILES } from './arcgis/basemaps.ts';
import { ADDRESSES, BASEMAPS, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { MapViewPage } from './pages/map-view.ts';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';

const test = base.extend<{ portal: Portal; maps: Maps }>({
  portal: [
    async ({ context }, use) => {
      const portal = await simulatePortal(context);
      await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
      await use(portal);
    },
    { auto: true },
  ],
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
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
const SECRET = /access-\d|refresh-\d|server-\d/;
test.afterEach(async ({ page, context, portal, maps }) => {
  await expectNoLeak(page, portal);
  // Inside the objects too, which a log keeps whole.
  expect((await remote(page).logged()).filter((text) => SECRET.test(text))).toEqual([]);
  // The SDK asked nobody to sign in.
  expect(context.pages()).toHaveLength(1);
  await expect(page.locator('[class*="identity"], dialog, [role="dialog"]')).toHaveCount(0);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

type Colour = [number, number, number];
const RED: Colour = [214, 40, 40];
const GREEN: Colour = [30, 140, 60];
const area = (color: Colour): Renderer => ({
  type: 'simple',
  symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [...color, 255] },
});
const { zones } = ADDRESSES;
const NO_BASEMAP: MapState['basemap'] = { source: { from: 'none' }, opacity: 1, grey: false };
const STATE: MapState = {
  ...{ webmap: WEBMAPS.simple, rotation: 0, extent: null, wkid: null, widthMm: 180, where: {}, layers: [] },
  basemap: { source: { from: 'web-map' }, opacity: 1, grey: false },
};
const drawn = (color: Colour, changes: Partial<LayerSetting> = {}): LayerSetting => ({
  ...neutralLayer('zones', zones),
  style: { from: null, spec: neutralSpec('single'), renderer: area(color) },
  ...changes,
});
const CLOSE = { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 };

type Remote = {
  [Name in keyof MapViewPage]: MapViewPage[Name] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never;
};
/** The functions of the page, called from here. */
const remote = (page: Page) =>
  new Proxy({} as Remote, {
    // Not a promise, for `await`.
    get: (_, name: string) =>
      name === 'then'
        ? undefined
        : (...args: unknown[]) =>
            page.evaluate(
              ([name, args]) => {
                const { view } = window as unknown as {
                  view: Record<string, (...args: unknown[]) => unknown>;
                };
                return view[name]?.(...args);
              },
              [name, args] as const,
            ),
  });
async function begin(page: Page, frame: [number, number] = [180, 120]): Promise<Remote> {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/tests/pages/map-view.html');
  await page.waitForFunction(() => 'view' in window);
  const view = remote(page);
  await view.frame(...frame);
  await view.signIn();
  await view.start();
  return view;
}
const facts = async (view: Remote, key: string) => (await view.layers()).find((layer) => layer.key === key);

/** The share of the pixels of this colour, from 0 to 1, in each image. */
async function shares(page: Page, images: readonly string[], colour: Colour): Promise<number[]> {
  const reader = await page.context().newPage();
  const found = await reader.evaluate(
    async ([images, colour]) => {
      const shares: number[] = [];
      for (const data of images) {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const pen = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
        pen.drawImage(image, 0, 0);
        const { data: pixels } = pen.getImageData(0, 0, image.width, image.height);
        let same = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if (colour.every((value, c) => Math.abs(value - (pixels[i + c] as number)) < 6)) same++;
        shares.push(same / (pixels.length / 4));
      }
      return shares;
    },
    [images, colour] as const,
  );
  await reader.close();
  return found;
}
const shot = async (page: Page) => (await page.locator('#map').screenshot()).toString('base64');
const shareOf = async (page: Page, colour: Colour) => {
  return (await shares(page, [await shot(page)], colour))[0] as number;
};
/** Every image that the browser shows during this work. */
async function film(page: Page, work: () => Promise<unknown>): Promise<string[]> {
  const session: CDPSession = await page.context().newCDPSession(page);
  const images: string[] = [];
  session.on('Page.screencastFrame', ({ data, sessionId }) => {
    images.push(data);
    session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await session.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await work();
  await page.waitForTimeout(500);
  await session.send('Page.stopScreencast');
  await session.detach();
  return images;
}

for (const [name, webmap] of Object.entries(WEBMAPS))
  test(`the web map « ${name} » is shown`, async ({ page, maps }, info) => {
    const view = await begin(page);
    expect(await view.open({ ...STATE, webmap })).toBe('done');
    await info.attach(name, { body: await page.locator('#map').screenshot(), contentType: 'image/png' });
    await info.attach(`${name}, requests`, {
      body: maps.requests
        .map(({ method, url, params }) => `${method} ${url} ${JSON.stringify(params).slice(0, 160)}`)
        .join('\n'),
    });
    const problems = (await view.layers())
      .filter(({ problem }) => problem)
      .map(({ key, problem }) => [key, problem]);
    expect(problems).toEqual(
      {
        forbidden: [['forbidden', 'forbidden']],
        foreign: [['other', 'forbidden']],
        changed: [['changed', 'missing']],
      }[name] ?? [],
    );
    expect(await view.attributions()).not.toEqual([]);
  });

test('the frame shows the same place at any zoom', async ({ page }) => {
  const view = await begin(page, [90, 60]);
  const state = { ...STATE, widthMm: 90, extent: { ...CLOSE, scale: 900_000 }, layers: [drawn(RED)] };
  expect(await view.open(state)).toBe('done');
  const [first, box] = [await view.extent(), await page.locator('#map').boundingBox()];
  expect(first).toEqual(state.extent);
  const share = await shareOf(page, RED);
  expect(share).toBeGreaterThan(0.2);
  for (const zoom of [{ page: 1.5 }, { element: 1.5 }]) {
    await view.frame(90, 60, zoom);
    expect(await view.open(state)).toBe('done');
    expect((await page.locator('#map').boundingBox())?.width).toBeCloseTo((box?.width ?? 0) * 1.5, 0);
    expect(await view.extent()).toEqual(first);
    // The zones take the same part of the frame: the extent is the same.
    expect(Math.abs((await shareOf(page, RED)) - share)).toBeLessThan(0.01);
  }
});
test('a new colour asks for nothing, and never empties the map', async ({ page, maps }) => {
  const view = await begin(page);
  const state = { ...STATE, extent: CLOSE, layers: [drawn(RED)] };
  expect(await view.open(state)).toBe('done');
  expect(await shareOf(page, RED)).toBeGreaterThan(0.3);
  const asked = maps.requests.length;
  const images = await film(page, () => view.update({ ...state, layers: [drawn(GREEN)] }));
  expect(maps.requests.slice(asked)).toEqual([]);
  const [red, green] = [await shares(page, images, RED), await shares(page, images, GREEN)];
  expect(images.length).toBeGreaterThan(0);
  expect(Math.min(...red.map((share, i) => share + (green[i] as number)))).toBeGreaterThan(0.05);
  expect(await shareOf(page, GREEN)).toBeGreaterThan(0.3);
});
test('of three states at once, only the last one is drawn', async ({ page, maps }) => {
  const view = await begin(page);
  const state = { ...STATE, extent: CLOSE, layers: [drawn(RED)] };
  await view.open(state);
  const asked = maps.requests.length;
  const next = [
    { ...state, layers: [drawn(RED, { visible: false })] },
    { ...state, webmap: WEBMAPS.groups },
    { ...state, layers: [drawn(GREEN)] },
  ];
  expect(await view.update(...next)).toEqual(['AbortError', 'AbortError', 'done']);
  expect(maps.requests.slice(asked)).toEqual([]);
  expect(await shareOf(page, GREEN)).toBeGreaterThan(0.3);
  expect((await view.layers()).map(({ key }) => key)).toEqual(['repairs', 'zones']);
});

const ITEM = `${PORTAL}/sharing/rest/content/items/${'c'.repeat(32)}/data`;
const ZONES_LAYER = { id: 'zones', title: 'Zones', url: zones, layerType: 'ArcGISFeatureLayer' };
test('a KML file is refused with its reason, and no token goes in what is kept of it', async ({
  page,
  maps,
}) => {
  const view = await begin(page);
  const kml = { id: 'kml', title: 'Drawing', layerType: 'KML', url: ITEM, visibility: true, opacity: 1 };
  const webmap = maps.addWebMap('With a KML file', { operationalLayers: [ZONES_LAYER, kml] });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  expect((await view.layers()).map(({ key, problem }) => [key, problem])).toEqual([
    ['zones', null],
    ['kml', 'unsupported'],
  ]);
  const errors = await view.errors();
  // Its address is there: the failure is the one that is looked for.
  expect(errors).toContain(ITEM);
  expect(errors).not.toMatch(/access-\d|token/);
});

const moved = (page: Page, address: RegExp) =>
  page.context().route(address, (route) =>
    route.fulfill({
      status: 302,
      headers: { location: `${new URL(PORTAL).origin}/other/steal`, 'access-control-allow-origin': '*' },
    }),
  );
for (const [name, problem, refuse] of [
  ['redirected', 'redirected', (page: Page) => moved(page, /\/FeatureServer\/0\/query/)],
  [
    'refused',
    'forbidden',
    (page: Page) =>
      page
        .context()
        .route(/\/FeatureServer\/0\/query/, (route) =>
          route.fulfill({ json: { error: { code: 403 } }, headers: { 'access-control-allow-origin': '*' } }),
        ),
  ],
] as const)
  test(`a layer whose rows are ${name} is not left empty without a word`, async ({ page }) => {
    const view = await begin(page);
    await refuse(page);
    expect(await view.open({ ...STATE, webmap: WEBMAPS.cluster })).toBe('done');
    expect((await view.layers()).map(({ key, problem }) => [key, problem])).toEqual([
      ['zones', problem],
      ['repairs', null],
    ]);
    // Once, whatever the number of requests.
    expect((await view.told()).filter(([, layer]) => layer === 'zones')).toEqual([[problem, 'zones']]);
  });
test('tiles that are redirected are said to be those of the background', async ({ page }) => {
  const view = await begin(page);
  await moved(page, /\/VectorTileServer\/tile\//);
  expect(await view.open(STATE)).toBe('done');
  expect(await view.told()).toEqual([['redirected', null]]);
});
test('vector tiles among the layers have the address of their service', async ({ page, maps }) => {
  const view = await begin(page);
  const tiles = { id: 'tiles', title: 'Tiles', layerType: 'VectorTileLayer', styleUrl: STYLE };
  const webmap = maps.addWebMap('With vector tiles', { operationalLayers: [tiles] });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  expect(await facts(view, 'tiles')).toMatchObject({ url: VECTOR_TILES, sublayers: [], problem: null });
});
test('a web map that cannot be read fails at once, and leaves nothing', async ({ page, maps }) => {
  const view = await begin(page);
  const start = Date.now();
  expect(await view.open({ ...STATE, webmap: 'e'.repeat(32) })).toEqual({ code: 'not-found', layer: null });
  maps.fail.add('webmap');
  expect(await view.open(STATE)).toEqual({ code: 'unreachable', layer: null });
  maps.fail.clear();
  await moved(page, /\/content\/items\/\w+\/data/);
  expect(await view.open(STATE)).toEqual({ code: 'redirected', layer: null });
  expect(Date.now() - start).toBeLessThan(15_000);
  expect(await view.left()).toBe(0);
});
test('a background that cannot be read leaves the layers', async ({ page }) => {
  const view = await begin(page);
  await moved(page, /\/VectorTileServer(\?|$|\/resources)/);
  expect(await view.open({ ...STATE, extent: CLOSE, layers: [drawn(RED)] })).toBe('done');
  expect(await shareOf(page, RED)).toBeGreaterThan(0.3);
  expect((await view.told()).map(([, layer]) => layer)).toContain(null);
});
test('a map without a true scale is refused', async ({ page }) => {
  const view = await begin(page);
  const refused = { code: 'unsupported', layer: null };
  for (const wkid of [4326, 3395, 54004]) {
    expect(await view.open({ ...STATE, webmap: null, wkid })).toEqual(refused);
    expect(await view.open({ ...STATE, extent: { x: 0, y: 0, wkid, scale: 1e6 } })).toEqual(refused);
  }
  expect(await view.left()).toBe(0);
});
test('a range of scales is that of the paper, at any zoom', async ({ page, maps }) => {
  const view = await begin(page, [90, 60]);
  const ranged = { layerDefinition: { minScale: 1_000_000, maxScale: 900_000 } };
  const webmap = maps.addWebMap('With a range', { operationalLayers: [{ ...ZONES_LAYER, ...ranged }] });
  const at = (scale: number, layers: LayerSetting[] = []): MapState => ({
    ...{ ...STATE, webmap, widthMm: 90, extent: { ...CLOSE, scale }, layers, basemap: NO_BASEMAP },
  });
  await view.open(at(900_000));
  expect((await facts(view, 'zones'))?.scales).toEqual({ min: 900_000, max: 1_000_000 });
  const empty = async () => (await shares(page, [await shot(page)], [255, 255, 255]))[0] as number;
  for (const element of [1, 1.5]) {
    await view.frame(90, 60, { element });
    // The limits are inside.
    for (const [scale, isShown] of [
      [900_000, true],
      [1_000_000, true],
      [899_000, false],
      [1_001_000, false],
    ] as const) {
      expect(await view.update(at(scale))).toEqual(['done']);
      expect((await empty()) < 0.9, `${scale} at ${element}`).toBe(isShown);
    }
    // That of a style replaces it.
    const spec = { ...neutralSpec('single'), scales: { min: null, max: 899_000 } };
    const styled = drawn(RED, { style: { from: null, spec, renderer: area(RED) } });
    await view.update(at(899_000, [styled]));
    expect(await shareOf(page, RED)).toBeGreaterThan(0.1);
  }
});
test('an open map follows the size of its element', async ({ page }) => {
  const view = await begin(page, [90, 60]);
  const state = { ...STATE, widthMm: 90, extent: { ...CLOSE, scale: 900_000 }, layers: [drawn(RED)] };
  await view.open(state);
  const share = await shareOf(page, RED);
  await view.frame(90, 60, { element: 1.5 });
  expect(await view.update(state)).toEqual(['done']);
  expect(await view.extent()).toEqual(state.extent);
  expect(Math.abs((await shareOf(page, RED)) - share)).toBeLessThan(0.01);
});
test('a map moved by the person keeps its rotation, and says where it is', async ({ page }) => {
  const view = await begin(page);
  expect(await view.open({ ...STATE, extent: CLOSE, rotation: 30 })).toBe('done');
  const drag = async () => {
    const box = (await page.locator('#map').boundingBox()) as { x: number; y: number };
    await page.mouse.move(box.x + 200, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 200, { steps: 5 });
    await page.mouse.up();
  };
  await drag();
  expect(await view.extent()).toEqual(CLOSE);
  await view.movable(true);
  await drag();
  await expect.poll(async () => (await view.moved()).length).toBeGreaterThan(0);
  const there = await view.extent();
  // To the right on the screen: along both axes of a map that is turned.
  expect(Math.abs(there.x - CLOSE.x)).toBeGreaterThan(1000);
  expect(Math.abs(there.y - CLOSE.y)).toBeGreaterThan(1000);
  expect(there.scale).toBeCloseTo(CLOSE.scale, 3);
  expect((await view.printFacts()).rotation).toBe(30);
  await view.movable(false);
  await drag();
  expect(await view.extent()).toEqual(there);
});
test('a blank map shows its background and its own layers only', async ({ page, maps }) => {
  const view = await begin(page);
  const added = { ...drawn(RED), key: 'mine', added: true };
  const state: MapState = {
    ...{ ...STATE, webmap: null, extent: CLOSE, layers: [added] },
    basemap: { source: { from: 'item', item: BASEMAPS.image }, opacity: 1, grey: false },
  };
  expect(await view.open(state)).toBe('done');
  expect((await view.layers()).map(({ key, problem }) => [key, problem])).toEqual([['mine', null]]);
  expect(await shareOf(page, RED)).toBeGreaterThan(0.3);
  expect(maps.requests.some(({ url }) => url.includes('/tile/'))).toBe(true);
  // A filter leaves only what it keeps.
  expect(await view.update({ ...state, where: { mine: '1=0' } })).toEqual(['done']);
  expect(await shareOf(page, RED)).toBe(0);
});
test('a map is drawn again when the person is back', async ({ page, portal, maps }) => {
  const view = await begin(page);
  const state = { ...STATE, extent: CLOSE, layers: [drawn(RED)] };
  await view.open(state);
  maps.tokens.layerDies();
  portal.oauth.options.failure = 'refused';
  const far = { ...state, extent: { ...CLOSE, scale: 3_000_000 } };
  await view.update(far);
  await expect.poll(() => view.status()).toBe('lost');
  portal.oauth.options.failure = 'none';
  await view.signIn();
  await expect.poll(() => shareOf(page, RED), { timeout: 20_000 }).toBeGreaterThan(0.02);
  expect((await facts(view, 'zones'))?.problem).toBeNull();
});
test('twenty maps, opened and closed, leave nothing', async ({ page, context }) => {
  const view = await begin(page);
  const session = await context.newCDPSession(page);
  await session.send('HeapProfiler.enable');
  const held = async () => {
    await session.send('HeapProfiler.collectGarbage');
    return ((await session.send('Runtime.getHeapUsage')) as { usedSize: number }).usedSize;
  };
  const cycle = async () => {
    expect(await view.open(STATE)).toBe('done');
    await view.close();
  };
  // The SDK keeps what it loads at first.
  for (let i = 0; i < 5; i++) await cycle();
  const [before, workers] = [await held(), page.workers().length];
  for (let i = 0; i < 15; i++) await cycle();
  expect(page.workers()).toHaveLength(workers);
  expect(await view.left()).toBe(0);
  expect((await held()) / before).toBeLessThan(1.1);
});
test('an opening that is given up leaves nothing', async ({ page }) => {
  const view = await begin(page);
  for (const after of [0, 50, 400]) expect(await view.open(STATE, after)).toBe('AbortError');
  expect(await view.left()).toBe(0);
  expect(await view.open(STATE)).toBe('done');
  expect(await view.picture()).toMatchObject({ width: 680 });
});
