// `openMap` against the fake services: what is shown, what changes, and what is asked for it.
import { type LayerSetting, neutralLayer, neutralSpec, type Renderer } from '@mapstudio/core';
import type { MapState } from '@mapstudio/map';
import type { CDPSession, Page } from '@playwright/test';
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
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

type Colour = [number, number, number];
const RED: Colour = [214, 40, 40];
const GREEN: Colour = [30, 140, 60];
const area = (color: Colour): Renderer => ({
  type: 'simple',
  symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [...color, 255] },
});
const { zones, rounds, workshops } = ADDRESSES;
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

type Harness = { view: MapViewPage };
type Remote = {
  [Name in keyof MapViewPage]: MapViewPage[Name] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never;
};
/** The functions of the page, called from here. */
const remote = (page: Page) =>
  new Proxy({} as Remote, {
    get:
      (_, name: string) =>
      (...args: unknown[]) =>
        page.evaluate(
          ([name, args]) => ((window as unknown as Harness).view as never)[name](...(args as [])) as unknown,
          [name as never, args] as const,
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
const shareOf = async (page: Page, colour: Colour) => {
  const image = await page.locator('#map').screenshot();
  return (await shares(page, [image.toString('base64')], colour))[0] as number;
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
    const problems = (await view.layers()).filter(({ problem }) => problem).map(({ key, problem }) => [key, problem]);
    expect(problems).toEqual(
      { forbidden: [['forbidden', 'forbidden']], foreign: [['other', 'forbidden']], changed: [['changed', 'missing']] }[
        name
      ] ?? [],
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
