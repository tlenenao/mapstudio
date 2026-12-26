// `openMap` against the fake services: what is shown, what changes, and what is asked for it.

import { crc32 } from 'node:zlib';
import { PORTAL } from '@mapstudio/auth/testing';
import {
  DEFAULT_THEME,
  groundFactor,
  type LayerSetting,
  legendOf,
  neutralLayer,
  neutralSpec,
  type Renderer,
  ramps,
} from '@mapstudio/core';
import type { MapState } from '@mapstudio/map';
import type { CDPSession, Page } from '@playwright/test';
import { IMAGE_TILES, png, STYLE, VECTOR_TILES } from './arcgis/basemaps.ts';
import { MERCATOR } from './arcgis/layers.ts';
import { ADDRESSES, BASEMAPS, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { MapViewPage } from './pages/map-view.ts';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';

const test = base.extend<{ portal: Portal; maps: Maps; missing: string[] }>({
  // The files of the SDK that are not there. The server of the tests then gives a page.
  missing: [
    async ({ context }, use) => {
      const missing: string[] = [];
      context.on('response', (response) => {
        const { pathname } = new URL(response.url());
        const isPage = response.headers()['content-type']?.includes('html');
        if (pathname.startsWith('/sdk/') && (!response.ok() || isPage)) missing.push(pathname);
      });
      await use(missing);
    },
    { auto: true },
  ],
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
test.afterEach(async ({ page, context, portal, maps, missing }) => {
  expect(missing).toEqual([]);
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
  style: { from: null, spec: neutralSpec('single'), renderer: area(color), edited: false },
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
  // As in the web map: a setting alone does not move its layer over the others.
  expect((await view.layers()).map(({ key }) => key)).toEqual(['zones', 'repairs']);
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
// The page of a proxy or of a sign-in, with the status of a success.
const answering = (page: Page, address: RegExp, body: string) =>
  page
    .context()
    .route(address, (route) =>
      route.fulfill({ body, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' } }),
    );
const PAGE = '<!doctype html><title>Sign in</title>';
for (const [name, body] of [
  ['a page', PAGE],
  ['nothing', ''],
] as const)
  test(`a layer whose rows are ${name} is said to have failed, at once or after a move`, async ({ page }) => {
    const view = await begin(page);
    const rows = /\/FeatureServer\/0\/query/;
    const state = { ...STATE, webmap: WEBMAPS.cluster, extent: CLOSE };
    const problems = async () => (await view.layers()).map(({ key, problem }) => [key, problem]);
    expect(await view.open(state)).toBe('done');
    expect(await problems()).toEqual([
      ['zones', null],
      ['repairs', null],
    ]);
    await answering(page, rows, body);
    expect(await view.update({ ...state, extent: { ...CLOSE, scale: 3_000_000 } })).toEqual(['done']);
    const failed = [
      ['zones', 'unreachable'],
      ['repairs', null],
    ];
    expect(await problems()).toEqual(failed);
    expect(await view.told()).toEqual([['unreachable', 'zones']]);
    expect(await view.open(state)).toBe('done');
    expect(await problems()).toEqual(failed);
  });
for (const [name, address, item] of [
  ['vector', /\/VectorTileServer\/tile\//, BASEMAPS.vector],
  ['image', /\/MapServer\/tile\//, BASEMAPS.image],
] as const)
  test(`${name} tiles that are a page are a failure, not those that are empty`, async ({ page }) => {
    const view = await begin(page);
    const basemap: MapState['basemap'] = { source: { from: 'item', item }, opacity: 1, grey: false };
    const state = { ...STATE, webmap: null, extent: CLOSE, basemap };
    const { headers } = { headers: { 'access-control-allow-origin': '*' } };
    for (const status of [204, 404]) {
      await page.context().route(address, (route) => route.fulfill({ status, headers, body: '' }));
      expect(await view.open(state)).toBe('done');
      expect(await view.told(), `${status}`).toEqual([]);
    }
    await answering(page, address, PAGE);
    expect(await view.open(state)).toBe('done');
    expect(await view.told()).toEqual([['unreachable', null]]);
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
test('the background is asked with the layers, and has its opacity and its grey once loaded', async ({
  page,
  maps,
}) => {
  const view = await begin(page);
  const held = Promise.withResolvers<void>();
  const asked: string[] = [];
  maps.before = (url) => {
    asked.push(url.pathname);
    return url.pathname.endsWith('/FeatureServer/0') ? held.promise : undefined;
  };
  const look = { opacity: 0.5, grey: true };
  const opened = view.open({ ...STATE, extent: CLOSE, basemap: { ...STATE.basemap, ...look } });
  await expect.poll(() => asked.some((path) => path.endsWith('/VectorTileServer'))).toBe(true);
  held.resolve();
  expect(await opened).toBe('done');
  expect(await view.looks()).toEqual([{ opacity: 0.5, effect: 'grayscale(100%)', loaded: true }]);
});
for (const [name, pattern] of [
  ['service', '**/Ground/VectorTileServer?*'],
  ['tiles', '**/Ground/VectorTileServer/tile/**'],
] as const)
  test(`a background whose ${name} never answers leaves the layers, and is said`, async ({ page }) => {
    await page.context().route(pattern, () => {});
    const view = await begin(page);
    expect(await view.open({ ...STATE, extent: CLOSE, layers: [drawn(RED)] })).toBe('done');
    expect(await shareOf(page, RED)).toBeGreaterThan(0.3);
    expect(await view.told()).toContainEqual(['unreachable', null]);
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
// The same place, in Lambert-93, in UTM 31 North and in Web Mercator.
const PLACES = {
  2154: { x: 700_000, y: 6_655_530.86 },
  32631: { x: 500_000, y: 5_205_164.11 },
  3857: { x: 333_958.472, y: 5_942_074.072 },
};
test('a place goes from one projection to the other, with its scale on the ground', async ({
  page,
  maps,
}) => {
  const view = await begin(page);
  const webmap = maps.addWebMap('Nothing', {});
  const factor = Math.cos((47 * Math.PI) / 180);
  const codes = [2154, 32631, 3857] as const;
  for (const from of codes)
    for (const to of codes) {
      if (from === to) continue;
      const state = { ...STATE, webmap, wkid: to, basemap: NO_BASEMAP };
      const extent = { ...PLACES[from], wkid: from, scale: 50_000 };
      expect(await view.open({ ...state, extent }), `${from} to ${to}`).toBe('done');
      const there = await view.extent();
      expect(there.wkid).toBe(to);
      expect(Math.hypot(there.x - PLACES[to].x, there.y - PLACES[to].y)).toBeLessThan(5);
      const ground = (wkid: number, scale: number) => scale * (wkid === 3857 ? factor : 1);
      // The latitude on a sphere and on the ellipsoid: a little less than 0.5 %.
      expect(ground(to, there.scale) / ground(from, 50_000)).toBeCloseTo(1, 2);
    }
});
test('a projection of the whole world is refused, wherever its centre is', async ({ page }) => {
  const view = await begin(page);
  const refused = { code: 'unsupported', layer: null };
  for (const wkid of [4087, 4088, 32662, 3349, 3832]) {
    expect(await view.open({ ...STATE, webmap: null, wkid }), `${wkid}`).toEqual(refused);
    const extent = { ...PLACES[3857], wkid: 3857, scale: 50_000 };
    expect(await view.open({ ...STATE, webmap: null, wkid, extent }), `${wkid}`).toEqual(refused);
  }
  // Those of a country or of a zone.
  for (const wkid of [2154, 3035, 2056, 27700, 32625, 32725, 2972, 3978, 5880, 29101, 3002])
    expect(await view.open({ ...STATE, webmap: null, wkid, basemap: NO_BASEMAP }), `${wkid}`).toBe('done');
});
for (const file of ['RemoteClient.js', 'libtess-f32.wasm'])
  test(`without ${file}, no map is drawn, and that is not the fault of a layer`, async ({
    page,
    missing,
  }) => {
    const view = await begin(page);
    await page.context().route(`**/${file}`, (route) => route.fulfill({ status: 404, body: '' }));
    expect(await view.open({ ...STATE, extent: CLOSE })).toEqual({ code: 'sdk-missing', layer: null });
    expect(missing.splice(0)).not.toEqual([]);
  });
test('a file of the SDK that is missing has its own error', async ({ page, missing }) => {
  const view = await begin(page);
  await page.context().route('**/pe-wasm.wasm', (route) => route.fulfill({ status: 404, body: '' }));
  const extent = { ...PLACES[2154], wkid: 2154, scale: 50_000 };
  expect(await view.open({ ...STATE, extent })).toEqual({ code: 'sdk-missing', layer: null });
  expect(missing.splice(0)).not.toEqual([]);
});
test('a layer and files of the SDK that never answer hold a map no longer than the rest', async ({
  page,
}) => {
  const view = await begin(page);
  await page.context().route(/\/FeatureServer\/0(\?|$)/, () => {});
  await page
    .context()
    .route(/\/sdk\//, (route) => (route.request().method() === 'HEAD' ? undefined : route.fallback()));
  const start = Date.now();
  expect(await view.open({ ...STATE, extent: CLOSE })).toEqual({ code: 'unreachable', layer: 'zones' });
  expect(Date.now() - start).toBeLessThan(43_000);
});
test('a web map that is not understood says so', async ({ page, maps }) => {
  const view = await begin(page);
  const unknown = { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000, spatialReference: { wkid: 999_999 } };
  for (const data of [
    ...['99.0', 'x', {}, 2, null].map((version) => ({ version })),
    { initialState: { viewpoint: { targetGeometry: unknown } } },
    {
      initialState: { viewpoint: { targetGeometry: { ...unknown, xmax: 'x', spatialReference: MERCATOR } } },
    },
  ])
    expect(await view.open({ ...STATE, webmap: maps.addWebMap('Strange', data) })).toEqual({
      ...{ code: 'unsupported', layer: null },
    });
});
test('a place that is not one is refused, and never drawn elsewhere', async ({ page }) => {
  const view = await begin(page);
  for (const wrong of [{ x: Number.NaN }, { scale: 0 }, { scale: Number.NaN }, { scale: -1 }])
    expect(await view.open({ ...STATE, extent: { ...CLOSE, ...wrong } }), JSON.stringify(wrong)).toEqual({
      ...{ code: 'unsupported', layer: null },
    });
});
test('the parts of a service are not layers that the web map loses', async ({ page, maps }) => {
  const view = await begin(page);
  const service = {
    id: 'service',
    title: 'Service',
    layerType: 'ArcGISTiledMapServiceLayer',
    url: IMAGE_TILES,
  };
  const operationalLayers = [{ ...service, layers: [{ id: 1, name: 'Part' }] }];
  const webmap = maps.addWebMap('Service', { operationalLayers });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  expect((await view.layers()).map(({ key, problem }) => [key, problem])).toEqual([['service', null]]);
});
test('a layer of a kind that is not known is said once, by its name', async ({ page, maps }) => {
  const view = await begin(page);
  const mystery = { id: 'mystery', title: 'Mystery', layerType: 'Mystery' };
  const operationalLayers = [{ ...ZONES_LAYER, id: 7 }, mystery];
  const webmap = maps.addWebMap('Mystery', { operationalLayers });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  expect((await view.layers()).map(({ key, title, problem }) => [key, title, problem])).toEqual([
    ['7', 'Zones', null],
    ['mystery', 'Mystery', 'unsupported'],
  ]);
});
test('a WMTS of a service is drawn', async ({ page, maps }) => {
  const view = await begin(page);
  const url = `${IMAGE_TILES.replace('/Plain/', '/Plan/')}/WMTS`;
  const [x, y] = CENTER;
  const size = 256 * 100;
  const capabilities = `<?xml version="1.0" encoding="UTF-8"?>
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" version="1.0.0">
<Contents><Layer><ows:Title>Plan</ows:Title><ows:Identifier>a</ows:Identifier>
<Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>image/png</Format>
<TileMatrixSetLink><TileMatrixSet>b</TileMatrixSet></TileMatrixSetLink>
<ResourceURL format="image/png" resourceType="tile" template="${url}/tile/1.0.0/a/{Style}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png"/></Layer>
<TileMatrixSet><ows:Identifier>b</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
<TileMatrix><ows:Identifier>0</ows:Identifier><ScaleDenominator>${100 / 0.00028}</ScaleDenominator>
<TopLeftCorner>${x - 10 * size} ${y + 10 * size}</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight>
<MatrixWidth>20</MatrixWidth><MatrixHeight>20</MatrixHeight></TileMatrix></TileMatrixSet></Contents></Capabilities>`;
  let tiles = 0;
  await page.context().route(
    (address) => address.href.startsWith(url),
    (route) => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (!route.request().url().includes('/tile/'))
        return route.fulfill({ headers, contentType: 'text/xml', body: capabilities });
      tiles++;
      return route.fulfill({ headers, contentType: 'image/png', body: png(RED) });
    },
  );
  const wmtsInfo = { url, layerIdentifier: 'a', tileMatrixSet: 'b' };
  const plan = { id: 'plan', title: 'Plan', layerType: 'WebTiledLayer', type: 'WebTiledLayer', wmtsInfo };
  const webmap = maps.addWebMap('Plan', { operationalLayers: [plan] });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE, basemap: NO_BASEMAP })).toBe('done');
  expect(await facts(view, 'plan')).toMatchObject({ title: 'Plan', problem: null });
  expect(tiles).toBeGreaterThan(0);
  expect(await shareOf(page, RED)).toBeGreaterThan(0.9);
});
test('a picture that never answers is named', async ({ page, maps }) => {
  const view = await begin(page);
  const url = `${IMAGE_TILES}/silent.png`;
  await page.context().route(url, () => {});
  const [x, y] = CENTER;
  const georeference = {
    ...{ topLeft: [x, y + 9e3], topRight: [x + 9e3, y + 9e3], bottomRight: [x + 9e3, y], bottomLeft: [x, y] },
    ...{ width: 10, height: 10, spatialReference: MERCATOR, coefficients: [1, 0, 0, 1, 0, 0] },
  };
  const picture = {
    id: 'picture',
    title: 'Picture',
    layerType: 'MediaLayer',
    mediaType: 'image',
    url,
    georeference,
  };
  const webmap = maps.addWebMap('Silent', { operationalLayers: [ZONES_LAYER, picture] });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toEqual({
    code: 'unreachable',
    layer: 'picture',
  });
});
test('a layer that the web map loses, or that draws nothing, is said', async ({ page, maps }) => {
  const view = await begin(page);
  const drawnBy = (renderer: unknown) => ({
    ...{ ...ZONES_LAYER, id: 'bad', title: 'Bad' },
    layerDefinition: { drawingInfo: { renderer } },
  });
  const picture = { id: 'bad', title: 'Bad', layerType: 'MediaLayer', mediaType: 'image' };
  const [x, y] = CENTER;
  const georeference = {
    ...{ topLeft: [x, y + 9e3], topRight: [x + 9e3, y + 9e3], bottomRight: [x + 9e3, y], bottomLeft: [x, y] },
    ...{ width: 10, height: 10, spatialReference: { wkid: 102100 }, coefficients: [1, 0, 0, 1, 0, 0] },
  };
  for (const [name, bad, problem] of [
    ['text', drawnBy({ type: 'uniqueValue', field1: 'name', uniqueValueInfos: 'x' }), 'missing'],
    ['no symbol', drawnBy({ type: 'simple' }), 'missing'],
    ['no class', drawnBy({ type: 'classBreaks', field: 'ratio', classBreakInfos: 'x' }), 'missing'],
    ['foreign picture', { ...picture, url: 'https://elsewhere.example/a.png', georeference }, 'forbidden'],
    ['no picture', { id: 'bad', title: 'Bad', layerType: 'MediaLayer', url: ITEM }, 'missing'],
  ] as const) {
    const group = { id: 'group', title: 'Group', layerType: 'GroupLayer', layers: [bad] };
    for (const operationalLayers of [
      [ZONES_LAYER, bad],
      [ZONES_LAYER, group],
    ]) {
      const webmap = maps.addWebMap(name, { operationalLayers });
      expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
      expect(await facts(view, 'bad'), name).toMatchObject({ title: 'Bad', problem });
      expect((await facts(view, 'zones'))?.problem).toBeNull();
    }
  }
});
test('a legend gets the picture of a symbol that only the SDK draws', async ({ page, maps }) => {
  const view = await begin(page);
  const cim = (type: string, ...symbolLayers: object[]) => ({
    ...{ type: 'CIMSymbolReference', symbol: { type, symbolLayers } },
  });
  const [color, edge] = [
    [...RED, 255],
    [...GREEN, 255],
  ];
  const stroke = (width: number) => ({ type: 'CIMSolidStroke', enable: true, width, color: edge });
  const fill = { type: 'CIMSolidFill', enable: true, color };
  const square = {
    ...{ type: 'CIMVectorMarker', enable: true, size: 12, frame: { xmin: 0, ymin: 0, xmax: 10, ymax: 10 } },
    markerGraphics: [
      {
        type: 'CIMMarkerGraphic',
        geometry: {
          rings: [
            [
              [0, 0],
              [0, 10],
              [10, 10],
              [10, 0],
              [0, 0],
            ],
          ],
        },
        symbol: { type: 'CIMPolygonSymbol', symbolLayers: [fill] },
      },
    ],
  };
  const hatch = { type: 'CIMHatchFill', enable: true, separation: 4, rotation: 0 };
  const picture = { type: 'esriPMS', width: 9, height: 9 };
  const symbols = {
    point: cim('CIMPointSymbol', square),
    line: cim('CIMLineSymbol', stroke(3)),
    area: cim('CIMPolygonSymbol', stroke(1.5), fill),
    hatch: cim('CIMPolygonSymbol', {
      ...hatch,
      lineSymbol: { type: 'CIMLineSymbol', symbolLayers: [stroke(1)] },
    }),
    image: { ...picture, contentType: 'image/png', imageData: png(RED, 9).toString('base64') },
    foreign: { ...picture, url: 'https://elsewhere.example/a.png' },
    broken: { ...picture, contentType: 'image/png', imageData: 'AAAA' },
    ours: { type: 'esriSFS', style: 'esriSFSSolid', color },
  };
  const uniqueValueInfos = Object.entries(symbols).map(([value, symbol]) => ({
    value,
    label: value,
    symbol,
  }));
  const renderer = { type: 'uniqueValue', field1: 'name', uniqueValueInfos };
  const layer = { ...ZONES_LAYER, layerDefinition: { drawingInfo: { renderer } } };
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await view.open({ ...STATE, webmap: maps.addWebMap('Pro', { operationalLayers: [layer] }), extent: CLOSE });
  const read = (await view.original('zones')) as { uniqueValueInfos: { value: string; symbol: unknown }[] };
  type Drawn = { type: string; columns: number; rows: number; pixels: string };
  const drawn = Object.fromEntries(
    read.uniqueValueInfos.map(({ value, symbol }) => [value, symbol as Drawn]),
  );
  // Of these dots, the share that is red, green or empty.
  const told = (name: string) => {
    const { type, columns, rows, pixels } = drawn[name] as Drawn;
    if (type !== 'picture') return type;
    const bytes = Buffer.from(pixels, 'base64');
    const share = (is: (at: number) => boolean) => {
      const all = Array.from({ length: columns * rows }, (_, i) => 4 * i);
      return Math.round((10 * all.filter(is).length) / all.length) / 10;
    };
    const near = (at: number, colour: Colour) =>
      colour.every((one, c) => Math.abs(one - (bytes[at + c] ?? 999)) < 9);
    const solid = (colour: Colour) => share((at) => bytes[at + 3] === 255 && near(at, colour));
    return [columns, rows, solid(RED), solid(GREEN), share((at) => bytes[at + 3] === 0)];
  };
  // 300 dots per inch: 12 points are 50 dots.
  expect(Object.fromEntries(Object.keys(symbols).map((name) => [name, told(name)]))).toEqual({
    point: [50, 50, 0.9, 0, 0],
    line: [108, 13, 0, 0.7, 0.1],
    area: [75, 44, 0.5, 0.3, 0],
    hatch: [75, 44, 0, 0.1, 0.6],
    image: [38, 38, 0.9, 0, 0],
    // As they were: the legend says that it does not tell them.
    ...{ foreign: 'esriPMS', broken: 'esriPMS', ours: 'esriSFS' },
  });
  expect(asked.filter((url) => url.includes('elsewhere'))).toEqual([]);
});
const SLOW = `${IMAGE_TILES}/slow.png`;
/** A layer with one symbol by class. */
const classed = (symbols: Record<string, object>, changes: object = {}) => ({
  ...{ ...ZONES_LAYER, ...changes },
  layerDefinition: {
    drawingInfo: {
      renderer: {
        ...{ type: 'uniqueValue', field1: 'name' },
        uniqueValueInfos: Object.entries(symbols).map(([value, symbol]) => ({ value, label: value, symbol })),
      },
    },
  },
});
const sizesIn = async (view: Remote) => {
  type Info = { symbol: { type: string; columns?: number; size?: number } };
  const { uniqueValueInfos } = (await view.original('zones')) as { uniqueValueInfos: Info[] };
  return uniqueValueInfos.map(({ symbol }) => symbol.columns ?? symbol.size ?? symbol.type);
};
async function slowly(page: Page, delay: number) {
  await page.context().route(`${SLOW}*`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const headers = { 'access-control-allow-origin': '*' };
    await route.fulfill({ headers, contentType: 'image/png', body: png(RED, 9) }).catch(() => {});
  });
}
test('symbols too large for a legend keep their proportions', async ({ page, maps }) => {
  const view = await begin(page);
  const imageData = png(RED, 9).toString('base64');
  const picture = (size: number) => ({
    ...{ type: 'esriPMS', width: size, height: size, contentType: 'image/png', imageData },
  });
  const ours = { type: 'esriSMS', style: 'esriSMSCircle', size: 30, color: [...RED, 255] };
  const symbols = { a: picture(15), b: picture(30), c: picture(60), ours };
  const webmap = maps.addWebMap('Large', { operationalLayers: [classed(symbols)] });
  await view.open({ ...STATE, webmap, extent: CLOSE });
  expect(await sizesIn(view)).toEqual([31, 63, 125, 15]);
});
test('a picture that its symbol stretches keeps the size of the symbol', async ({ page, maps }) => {
  const view = await begin(page);
  const imageData = png(RED, 9).toString('base64');
  const picture = (width: number, height: number, angle = 0) => ({
    ...{ type: 'esriPMS', width, height, angle, contentType: 'image/png', imageData },
  });
  const symbols = {
    wide: picture(24, 6),
    high: picture(6, 24),
    square: picture(12, 12),
    turned: picture(24, 6, 90),
  };
  const webmap = maps.addWebMap('Stretched', { operationalLayers: [classed(symbols)] });
  await view.open({ ...STATE, webmap, extent: CLOSE });
  const read = (await view.original('zones')) as {
    uniqueValueInfos: { symbol: { columns: number; rows: number; pixels: string } }[];
  };
  const drawn = read.uniqueValueInfos.map(({ symbol: { columns, rows, pixels } }) => {
    const bytes = Buffer.from(pixels, 'base64');
    const dots = bytes.filter((byte, i) => i % 4 === 3 && byte > 200).length;
    // The whole of it, but its edges.
    return [columns, rows, dots > 0.8 * columns * rows];
  });
  expect(drawn).toEqual([
    [100, 25, true],
    [25, 100, true],
    [50, 50, true],
    [25, 100, true],
  ]);
});
test('a symbol out of its scales is neither drawn nor told, at any zoom of the page', async ({
  page,
  maps,
}) => {
  const view = await begin(page);
  const fill = { type: 'CIMSolidFill', enable: true, color: [...RED, 255] };
  const symbol = { type: 'CIMPolygonSymbol', symbolLayers: [fill] };
  const facts = { ...neutralLayer('zones', zones), title: 'Zones', geometry: 'polygon', fields: [] };
  let webmap = '';
  for (const [scales, isShown] of [
    [{}, true],
    [{ minScale: 50_000 }, false],
    [{ minScale: 390_000 }, false],
    [{ minScale: 400_000 }, true],
    [{ maxScale: 400_000 }, true],
    [{ maxScale: 410_000 }, false],
    [{ minScale: 500_000, maxScale: 300_000 }, true],
  ] as const) {
    const renderer = { type: 'simple', symbol: { type: 'CIMSymbolReference', ...scales, symbol } };
    const layer = { ...ZONES_LAYER, layerDefinition: { drawingInfo: { renderer } } };
    webmap = maps.addWebMap(JSON.stringify(scales), { operationalLayers: [layer] });
    for (const element of [1, 0.5, 1.5]) {
      await view.frame(180, 120, { element });
      expect(await view.open({ ...STATE, webmap, extent: CLOSE, basemap: NO_BASEMAP })).toBe('done');
      const told = legendOf(
        {
          setting: neutralLayer('zones', zones),
          facts: facts as never,
          original: await view.original('zones'),
        },
        DEFAULT_THEME,
        CLOSE.scale,
        () => ({ width: 1, height: 1, href: '' }),
        ramps,
      );
      const seen = { drawn: (await shareOf(page, RED)) > 0.5, told: told?.entries.map(({ kind }) => kind) };
      const wanted = { drawn: isShown, told: isShown ? ['swatch'] : undefined };
      expect({ ...scales, element, ...seen }).toEqual({ ...scales, element, ...wanted });
    }
  }
  // The open map follows a new scale, there and back.
  for (const [scale, isShown] of [
    [200_000, false],
    [400_000, true],
    [600_000, false],
  ] as const) {
    const state = { ...STATE, webmap, extent: { ...CLOSE, scale }, basemap: NO_BASEMAP };
    expect(await view.update(state)).toEqual(['done']);
    expect((await shareOf(page, RED)) > 0.05).toBe(isShown);
  }
});
// `TRIALS=200`: longer, for a change of the rule.
const TRIALS = Number(process.env.TRIALS ?? 9);
test('at its very limit, a symbol is drawn when the legend tells it, at any size', async ({ page, maps }) => {
  test.setTimeout(60_000 + TRIALS * 4000);
  const view = await begin(page);
  const symbolLayers = [{ type: 'CIMSolidFill', enable: true, color: [...RED, 255] }];
  const symbol = { type: 'CIMPolygonSymbol', symbolLayers };
  const facts = { ...neutralLayer('zones', zones), title: 'Zones', geometry: 'polygon', fields: [] };
  const wrong: unknown[] = [];
  let seed = 11;
  const random = (from: number, to: number) => {
    seed = (seed * 16_807) % 2_147_483_647;
    return from + ((to - from) * seed) / 2_147_483_647;
  };
  for (let i = 0; i < TRIALS; i++) {
    const scale = Math.round(random(20_000, 700_000));
    const [width, element] = [Math.round(random(60, 180)), random(0.4, 1.6)];
    const beside = [1, 1.001, 0.999][i % 3] as number;
    const limits = i % 2 ? { minScale: scale * beside } : { maxScale: scale / beside };
    const renderer = { type: 'simple', symbol: { type: 'CIMSymbolReference', ...limits, symbol } };
    const layer = { ...ZONES_LAYER, layerDefinition: { drawingInfo: { renderer } } };
    const webmap = maps.addWebMap(`Limit ${i}`, { operationalLayers: [layer] });
    await view.frame(width, 80, { element });
    const extent = { ...CLOSE, scale };
    const end = await view.open({ ...STATE, webmap, extent, widthMm: width, basemap: NO_BASEMAP });
    const factor = groundFactor(extent);
    const told = legendOf(
      {
        ...{ setting: neutralLayer('zones', zones), facts: facts as never },
        original: await view.original('zones'),
      },
      DEFAULT_THEME,
      (scale * factor) / factor,
      () => ({ width: 1, height: 1, href: '' }),
      ramps,
    );
    const isDrawn = (await shareOf(page, RED)) > 0.05;
    if (end !== 'done' || isDrawn !== beside >= 1 || isDrawn !== (told !== null))
      wrong.push({ end, scale, width, element, limits, isDrawn, isTold: told !== null });
  }
  expect(wrong).toEqual([]);
});
test('a file that sets a trap runs nothing, asks nothing, and does not hold the map', async ({
  page,
  maps,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  const view = await begin(page);
  const out = 'https://elsewhere.example';
  const drawing = (inside: string, size = 'width="20" height="20"', before = '') =>
    `${before}<svg xmlns="http://www.w3.org/2000/svg" ${size}>${inside}<rect width="20" height="20" fill="rgb(${RED})"/></svg>`;
  const lots = Array.from({ length: 9 }, (_, i) => `<!ENTITY e${i + 1} "${`&e${i};`.repeat(10)}">`).join('');
  const files = {
    script: drawing(`<script>window.evil=1;fetch('${out}/script')</script>`),
    onload: drawing('', `width="20" height="20" onload="window.evil=1;fetch('${out}/onload')"`),
    links: drawing(
      `<style>@import url(${out}/a.css);</style><image href="${out}/in.png" width="20" height="20"/><use href="${out}/a.svg#a"/><foreignObject width="20" height="20"><img xmlns="http://www.w3.org/1999/xhtml" src="${out}/f.png"/></foreignObject>`,
    ),
    entity: drawing('<text>&e9;</text>', undefined, `<!DOCTYPE svg [<!ENTITY e0 "lol">${lots}]>`),
    outside: drawing('<text>&e;</text>', undefined, `<!DOCTYPE svg [<!ENTITY e SYSTEM "${out}/e.txt">]>`),
    huge: drawing('', 'width="1000000" height="1000000" viewBox="0 0 20 20"'),
  };
  const symbols: Record<string, object> = Object.fromEntries(
    Object.entries(files).map(([name, file]) => [
      name,
      {
        ...{ type: 'esriPMS', width: 9, height: 9, contentType: 'image/svg+xml' },
        imageData: Buffer.from(file).toString('base64'),
      },
    ]),
  );
  // A picture that says 60 000 dots by side, and has 81.
  const lying = Buffer.from(png(RED, 9));
  lying.writeUInt32BE(60_000, 16);
  lying.writeUInt32BE(60_000, 20);
  lying.writeUInt32BE(crc32(lying.subarray(12, 29)), 29);
  const image = { type: 'esriPMS', contentType: 'image/png', imageData: lying.toString('base64') };
  Object.assign(symbols, {
    lying: { ...image, width: 9, height: 9 },
    giant: { ...image, width: 1e6, height: 1e6, imageData: png(RED, 9).toString('base64') },
  });
  const told: Record<string, unknown> = {};
  for (const [name, symbol] of Object.entries(symbols)) {
    const webmap = maps.addWebMap(name, { operationalLayers: [classed({ a: symbol })] });
    // The legend alone reads the file: the map draws a style of ours.
    expect(await view.open({ ...STATE, webmap, extent: CLOSE, layers: [drawn(RED)] })).toBe('done');
    await view.symbols();
    told[name] = (await sizesIn(view))[0];
  }
  expect(told).toEqual({
    ...{ script: 38, onload: 38, outside: 38, huge: 38, giant: 125 },
    // As they were: the legend says that it does not tell them.
    ...{ links: 'esriPMS', entity: 'esriPMS', lying: 'esriPMS' },
  });
  expect(await page.evaluate(() => 'evil' in window)).toBe(false);
  expect(asked.filter((url) => url.startsWith(out))).toEqual([]);
});
test('a legend given up while it is drawn is drawn by the next state', async ({ page, maps }) => {
  await slowly(page, 1500);
  const view = await begin(page);
  const icon = { a: { type: 'esriPMS', width: 9, height: 9, url: SLOW } };
  const operationalLayers = [classed(icon, { visibility: false })];
  const state = { ...STATE, webmap: maps.addWebMap('Icons', { operationalLayers }), extent: CLOSE };
  await view.open(state);
  const seen = { ...state, layers: [{ ...neutralLayer('zones', zones), visible: true }] };
  const basemap: MapState['basemap'] = { ...NO_BASEMAP, source: { from: 'item', item: BASEMAPS.image } };
  expect(await view.replace(seen, { ...seen, basemap }, 600)).toEqual(['AbortError', 'done']);
  expect(await sizesIn(view)).toEqual([38]);
});
test('the picture of a map does not go through the graphics card to be written', async ({ page }) => {
  await page.addInitScript(() => {
    const written: unknown[] = [];
    Object.assign(window, { written });
    const { convertToBlob } = OffscreenCanvas.prototype;
    OffscreenCanvas.prototype.convertToBlob = function (...options) {
      // Not in the types of TypeScript yet.
      const context = this.getContext('2d') as unknown as CanvasRenderingContext2D;
      written.push(context.getContextAttributes().willReadFrequently);
      return convertToBlob.apply(this, options);
    };
  });
  const view = await begin(page);
  expect(await view.open(STATE)).toBe('done');
  await view.picture();
  expect(await page.evaluate(() => (window as unknown as { written: unknown[] }).written)).toEqual([true]);
});
test('a slow picture does not hold the map, and comes in the legend later', async ({ page, maps }) => {
  await slowly(page, 9000);
  const view = await begin(page);
  const icon = { a: { type: 'esriPMS', width: 9, height: 9, url: SLOW } };
  const webmap = maps.addWebMap('Icons', { operationalLayers: [classed(icon)] });
  // The view draws the icon of the map itself with the same file.
  const hidden = { ...neutralLayer('zones', zones), opacity: 0 };
  await view.open({ ...STATE, webmap, extent: CLOSE, layers: [hidden] });
  await view.symbols();
  expect(await sizesIn(view)).toEqual([38]);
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
    const styled = drawn(RED, { style: { from: null, spec, renderer: area(RED), edited: false } });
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
test('a map takes the size that its element has just been given, however late its view sees it', async ({
  page,
}) => {
  // As on a machine that is busy.
  await page.addInitScript(() => {
    const Own = window.ResizeObserver;
    window.ResizeObserver = class extends Own {
      constructor(tell: ResizeObserverCallback) {
        super((...told) => void setTimeout(() => tell(...told), 200));
      }
    };
  });
  const view = await begin(page, [90, 60]);
  const state = { ...STATE, widthMm: 90, extent: { ...CLOSE, scale: 1_500_000 }, layers: [drawn(RED)] };
  await view.open({ ...state, basemap: NO_BASEMAP });
  const share = await shareOf(page, RED);
  for (const element of [1.5, 0.75, 1.25]) {
    // At once, as the application does.
    await page.evaluate(
      ([element, state]) => {
        const { view } = window as unknown as { view: MapViewPage };
        view.frame(90, 60, { element });
        return view.update(state);
      },
      [element, { ...state, basemap: NO_BASEMAP }] as const,
    );
    expect(Math.abs((await shareOf(page, RED)) - share), String(element)).toBeLessThan(0.02);
  }
});
test('a frame made lower shows the web map whole, as one that is opened so', async ({ page }) => {
  const view = await begin(page, [180, 90]);
  const state = { ...STATE, widthMm: 180, extent: null };
  await view.open(state);
  const { scale } = await view.extent();
  await view.frame(180, 60);
  expect(await view.update(state)).toEqual(['done']);
  const lower = (await view.extent()).scale;
  expect(lower).toBeGreaterThan(1.3 * scale);
  await view.open(state);
  expect((await view.extent()).scale).toBeCloseTo(lower, 3);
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
test('a layer says its group, and whether it is on by itself; the background says how it is made', async ({
  page,
  maps,
}) => {
  const view = await begin(page);
  const layer = (id: string, visibility: boolean) => ({
    ...{ id, title: id, url: ADDRESSES.zones, layerType: 'ArcGISFeatureLayer', visibility, opacity: 1 },
  });
  const operationalLayers = [
    {
      id: 'hidden',
      title: 'Hidden',
      layerType: 'GroupLayer',
      visibility: false,
      layers: [layer('in', true)],
    },
  ];
  const webmap = maps.addWebMap('Grouped', { operationalLayers });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  expect(await facts(view, 'in')).toMatchObject({ group: 'hidden', visible: false, isOn: true });
  expect(await facts(view, 'hidden')).not.toHaveProperty('group');
  expect(await view.backdrop()).toMatchObject({
    isRaster: false,
    hasReference: false,
    tiled: [[102100, 3857]],
  });
  const source = { from: 'item', item: BASEMAPS.image } as const;
  await view.update({ ...STATE, webmap, extent: CLOSE, basemap: { source, opacity: 1, grey: false } });
  expect(await view.backdrop()).toMatchObject({
    isRaster: true,
    urls: ['https://portal.example/server/rest/services/Atlas/Plain/MapServer'],
  });
  await view.update({
    ...STATE,
    webmap,
    extent: CLOSE,
    basemap: { source: { from: 'none' }, opacity: 1, grey: true },
  });
  expect(await view.backdrop()).toEqual({ urls: [], isRaster: false, hasReference: false, tiled: [] });
});

test('the layers of a background in several parts are told one by one', async ({ page, maps }) => {
  const view = await begin(page);
  const part = (id: string) => ({
    id,
    layerDefinition: {
      ...{ name: id, type: 'Feature Layer', geometryType: 'esriGeometryPolygon', objectIdField: 'OBJECTID' },
      fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }],
    },
    featureSet: { geometryType: 'esriGeometryPolygon', features: [] },
  });
  const collection = {
    ...{ id: 'parts', title: 'Parts', layerType: 'ArcGISFeatureLayer', visibility: true, opacity: 1 },
    featureCollection: { layers: [part('one'), { ...part('two'), url: ADDRESSES.zones }] },
  };
  const webmap = maps.addWebMap('In parts', {
    operationalLayers: [],
    baseMap: { title: 'Parts', baseMapLayers: [collection] },
  });
  expect(await view.open({ ...STATE, webmap, extent: CLOSE })).toBe('done');
  // A protected layer is found by its address.
  expect((await view.background()).map(({ url }) => url)).toContain(ADDRESSES.zones);
});

test('a blank map without a place goes to its first layer once it is added', async ({ page }) => {
  const view = await begin(page);
  const empty: MapState = { ...STATE, webmap: null, extent: null, layers: [] };
  expect(await view.open(empty)).toBe('done');
  const added = { ...drawn(RED), key: 'mine', added: true };
  expect(await view.update({ ...empty, layers: [added] })).toEqual(['done']);
  expect(await shareOf(page, RED)).toBeGreaterThan(0.1);
  expect(await facts(view, 'mine')).toMatchObject({ added: true });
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
  // The SDK keeps what it loads at first, and once more about 1 MB before the tenth map.
  for (let i = 0; i < 10; i++) await cycle();
  const [before, workers] = [await held(), page.workers().length];
  for (let i = 0; i < 10; i++) await cycle();
  expect(page.workers()).toHaveLength(workers);
  expect(await view.left()).toBe(0);
  expect((await held()) / before).toBeLessThan(1.05);
});
test('an opening that is given up leaves nothing', async ({ page }) => {
  const view = await begin(page);
  for (const after of [0, 50, 400]) expect(await view.open(STATE, after)).toBe('AbortError');
  expect(await view.left()).toBe(0);
  expect(await view.open(STATE)).toBe('done');
  expect(await view.picture()).toMatchObject({ width: 680 });
});
