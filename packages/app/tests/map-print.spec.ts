// `printMap` against the fake print service: what leaves, what comes back, and what is said when nothing does.
import { PORTAL } from '@mapstudio/auth/testing';
import {
  atlasPrintSchema,
  type LayerSetting,
  neutralLayer,
  neutralSpec,
  type Renderer,
} from '@mapstudio/core';
import type { MapState, PrintRequest, TemplateRequest } from '@mapstudio/map';
import type { Page } from '@playwright/test';
import { ADDRESSES, CENTER, type Maps, PRINT, simulateMaps, WEBMAPS } from './arcgis.ts';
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
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  // Inside the objects too, which a log keeps whole.
  const logged = await page.evaluate(() => (window as unknown as Harness).view.logged());
  expect(logged.filter((text) => SECRET.test(text))).toEqual([]);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
  // The map holds the tokens of its layers: in a body only.
  const holding = maps.requests.filter(({ params }) => 'Web_Map_as_JSON' in params);
  expect(holding.filter(({ method }) => method !== 'POST')).toEqual([]);
});

type Harness = { view: MapViewPage };
type Rgb = [number, number, number];
const SCALE = 400_000;
const { zones, repairs } = ADDRESSES;
const STATE: MapState = {
  ...{ webmap: WEBMAPS.simple, rotation: 0, wkid: null, widthMm: 90, where: {}, layers: [] },
  extent: { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: SCALE },
  basemap: { source: { from: 'web-map' }, opacity: 1, grey: false },
};
const REQUEST: PrintRequest = { widthMm: 90, heightMm: 60, dpi: 300, format: 'pdf', url: PRINT.sync };
const styled = (key: string, url: string, renderer: Renderer, changes: Partial<LayerSetting> = {}) => ({
  ...neutralLayer(key, url),
  style: { from: null, spec: neutralSpec('single'), renderer, edited: false },
  ...changes,
});
type Frame = { page?: number; element?: number };
async function show(page: Page, changes: Partial<MapState> = {}, zoom: Frame = {}): Promise<void> {
  if (!page.url().includes('map-view')) {
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.goto('/tests/pages/map-view.html');
    await page.waitForFunction(() => 'view' in window);
    await page.evaluate(async () => {
      const { view } = window as unknown as Harness;
      await view.signIn();
      await view.start();
    });
  }
  const opened = await page.evaluate(
    ([state, zoom]) => {
      const { view } = window as unknown as Harness;
      view.frame(90, 60, zoom);
      return view.open(state);
    },
    [{ ...STATE, ...changes }, zoom] as const,
  );
  expect(opened).toBe('done');
}
const print = (page: Page, changes: Partial<PrintRequest> = {}, abortAfter?: number) =>
  page.evaluate(([request, abortAfter]) => (window as unknown as Harness).view.print(request, abortAfter), [
    { ...REQUEST, ...changes },
    abortAfter,
  ] as const);
async function printOn(page: Page, changes: Partial<PrintRequest> = {}): Promise<string> {
  const printed = await print(page, changes);
  if (!('file' in printed)) throw new Error(`Not printed: ${JSON.stringify(printed.failure)}`);
  return printed.file;
}
/** That of the last print. */
const mapOf = ({ prints }: Maps) => {
  const job = prints.at(-1);
  if (!job) throw new Error('No print');
  return job.webMap;
};
const sentTo = ({ requests }: Maps, end: string) => requests.filter(({ url }) => url.endsWith(end));

test('what leaves is the exact frame, at the scale of the block', async ({ page, maps }) => {
  await show(page);
  const file = await printOn(page);
  expect(maps.prints).toHaveLength(1);
  const { exportOptions, mapOptions, layoutOptions, operationalLayers } = mapOf(maps);
  expect(exportOptions).toMatchObject({ dpi: 300, outputSize: [1063, 709] });
  expect(mapOptions.scale).toBe(SCALE);
  expect(mapOptions.background?.color).toEqual([0, 0, 0, 0]);
  expect(layoutOptions?.legendOptions ?? null).toBeNull();
  const { xmin, xmax, ymin, ymax } = mapOptions.extent;
  expect([(xmin + xmax) / 2, (ymin + ymax) / 2].map(Math.round)).toEqual(CENTER.map(Math.round));
  expect([xmax - xmin, ymax - ymin].map(Math.round)).toEqual([36_000, 24_000]);
  // The server reads the protected layers with the token that it finds there.
  const layer = operationalLayers.find(({ url }) => url === zones);
  expect(layer?.token).toMatch(SECRET);
  expect(file.startsWith('%PDF-')).toBe(true);
  expect(file).not.toMatch(SECRET);
});

test('the request is the same at any zoom of the page and any density', async ({ page, maps }) => {
  const session = await page.context().newCDPSession(page);
  const sent: unknown[] = [];
  for (const [zoom, deviceScaleFactor] of [
    [{}, 1],
    [{ page: 0.5 }, 1],
    [{ element: 2 }, 1],
    [{ element: 0.5 }, 2],
  ] as const) {
    await session.send('Emulation.setDeviceMetricsOverride', {
      ...{ width: 1100, height: 760, deviceScaleFactor, mobile: false },
    });
    await show(page, {}, zoom);
    await printOn(page);
    sent.push(JSON.parse(JSON.stringify(mapOf(maps)).replace(/"token":"[^"]*"/g, '"token":""')));
  }
  for (const other of sent.slice(1)) expect(other).toEqual(sent[0]);
});

test('the labels of an added layer are printed at the size of the paper, with its filter, at any zoom of the page', async ({
  page,
  maps,
}) => {
  const labels: LayerSetting['labels'] = {
    ...{ text: { from: 'field', field: 'name' }, font: 'Example Sans', bold: false, size: 14 },
    ...{ color: '#000000', halo: { color: '#ffffff', width: 1 }, placement: 'auto', once: true },
    scales: { min: null, max: SCALE * 2 },
  };
  for (const element of [1, 0.5, 2]) {
    const mine = { ...neutralLayer('mine', zones), added: true, labels } as const;
    await show(page, { webmap: null, where: { mine: 'ratio > 44' }, layers: [mine] }, { element });
    await printOn(page);
    const printed = JSON.stringify(mapOf(maps).operationalLayers.find(({ url }) => url === zones));
    expect(printed).toContain('ratio > 44');
    const labelling = printed.slice(printed.indexOf('"labelingInfo"'));
    for (const [name, wanted] of Object.entries({ size: 14, haloSize: 1, minScale: SCALE * 2 })) {
      const sent = Number(new RegExp(`"${name}":([\\d.]+)`).exec(labelling)?.[1]);
      // The block has whole pixels on the page.
      expect(Math.abs(sent / wanted - 1), name).toBeLessThan(1e-3);
    }
  }
});

test('the layers are those of the scale of the paper, at any zoom of the page', async ({ page, maps }) => {
  const far = { min: SCALE * 1.5, max: null };
  const near = { min: SCALE * 0.9, max: SCALE * 1.1 };
  const simple: Renderer = {
    type: 'simple',
    symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [9, 9, 9, 255] },
  };
  for (const [scales, shown] of [
    [near, true],
    [far, false],
  ] as const)
    for (const element of [0.5, 2]) {
      const spec = { ...neutralSpec('single'), scales };
      const style = { from: null, spec, renderer: simple, edited: false };
      await show(page, { layers: [{ ...neutralLayer('zones', zones), style }] }, { element });
      await printOn(page);
      expect(mapOf(maps).operationalLayers.some(({ url }) => url === zones)).toBe(shown);
    }
});

const RED: Rgb = [180, 71, 15];
const BLUE: Rgb = [31, 90, 150];
const area = (color: Rgb) =>
  ({ type: 'esriSFS', style: 'esriSFSSolid', color: [...color, 255] }) as const satisfies object;
const dot = (color: Rgb) =>
  ({
    ...{ type: 'esriSMS', style: 'esriSMSCircle', color: [...color, 255], size: 8 },
    outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 0.5 },
  }) as const satisfies object;
const colorInfo = {
  ...{ type: 'colorInfo', field: 'ratio' },
  stops: [
    { value: 0, color: [...BLUE, 255] },
    { value: 60, color: [...RED, 255] },
  ],
};
const sizeInfo = {
  ...{ type: 'sizeInfo', field: 'repairs' },
  ...{ minDataValue: 0, maxDataValue: 400, minSize: 2, maxSize: 30 },
};
const STYLES = {
  single: { type: 'simple', symbol: area(RED) },
  categories: {
    ...{ type: 'uniqueValue', field1: 'size', defaultSymbol: area(BLUE) },
    uniqueValueInfos: [{ value: 'small', symbol: area(RED) }],
  },
  classes: {
    ...{ type: 'classBreaks', field: 'ratio', minValue: 0 },
    classBreakInfos: [
      { classMaxValue: 20, symbol: area(BLUE) },
      { classMaxValue: 60, symbol: area(RED) },
    ],
  },
  gradient: { type: 'simple', symbol: area(RED), visualVariables: [colorInfo] },
  size: { type: 'simple', symbol: dot(BLUE), visualVariables: [sizeInfo] },
  'color-size': { type: 'simple', symbol: dot(BLUE), visualVariables: [colorInfo, sizeInfo] },
  'dot-density': {
    ...{ type: 'dotDensity', dotValue: 20 },
    attributes: [{ field: 'repairs', color: [...RED, 255] }],
  },
  heatmap: {
    ...{ type: 'heatmap', radius: 10, minDensity: 0, maxDensity: 1 },
    colorStops: [
      { ratio: 0, color: [...RED, 0] },
      { ratio: 1, color: [...RED, 255] },
    ],
  },
} as unknown as Record<string, Renderer>;
test('a symbol leaves as the page shows it, and a label with its own scales, at any zoom', async ({
  page,
  maps,
}) => {
  const symbolLayers = [{ type: 'CIMSolidFill', enable: true, color: [214, 40, 40, 255] }];
  const symbol = { type: 'CIMPolygonSymbol', symbolLayers };
  const text = { type: 'CIMTextSymbol', height: 10, fontFamilyName: 'Arial', symbol };
  const labelingInfo = [
    {
      ...{ labelExpressionInfo: { expression: '$feature.name' }, minScale: 600_000, maxScale: 0 },
      symbol: { type: 'CIMSymbolReference', minScale: 500_000, symbol: text },
    },
  ];
  // The service of the tests does not draw it.
  const sent: string[] = [];
  await page.route(/Export%20Web%20Map\/execute/, (route) => {
    sent.push(new URLSearchParams(route.request().postData() ?? '').get('Web_Map_as_JSON') ?? '');
    return route.abort();
  });
  // Nothing is left for the service to judge: always drawn, or never.
  for (const [minScale, wanted] of [
    [SCALE, 0],
    [SCALE * 0.999, 1],
  ] as const) {
    const reference = { type: 'CIMSymbolReference', minScale, symbol };
    const drawingInfo = { renderer: { type: 'simple', symbol: reference }, labelingInfo };
    const layer = { id: 'zones', title: 'Zones', url: zones, layerType: 'ArcGISFeatureLayer' };
    const webmap = maps.addWebMap(`Pro ${wanted}`, {
      operationalLayers: [{ ...layer, layerDefinition: { drawingInfo } }],
    });
    for (const element of [1, 0.5, 2]) {
      await show(page, { webmap }, { element });
      await print(page);
      const { operationalLayers } = JSON.parse(sent.at(-1) ?? '');
      const { renderer, labelingInfo: labels } = operationalLayers.find(
        ({ url }: { url?: string }) => url === zones,
      ).layerDefinition.drawingInfo;
      expect(labels[0].symbol).toMatchObject({ minScale: 500_000 });
      expect(renderer.symbol).toMatchObject({ minScale: wanted });
    }
  }
});
test('each of the 8 styles leaves as the definition holds it', async ({ page, maps }) => {
  for (const [name, renderer] of Object.entries(STYLES)) {
    const [key, url] = name === 'heatmap' ? ['repairs', repairs] : ['zones', zones];
    await show(page, { layers: [styled(key, url, renderer, { visible: true })] });
    await printOn(page);
    const layer = mapOf(maps).operationalLayers.find((one) => one.url === url);
    // The print services spread a radius over a third more: they get less, for the density of so many dots.
    const heat = { radius: 7.5, minDensity: 0, maxDensity: 16 / 9 };
    // The SDK adds what is by default.
    expect(layer?.layerDefinition?.drawingInfo?.renderer, name).toMatchObject({
      ...renderer,
      ...(name === 'heatmap' && heat),
    });
  }
});

test('a filter, a hidden layer and the transparency leave with the map', async ({ page, maps }) => {
  await show(page, {
    where: { zones: 'ratio > 20' },
    layers: [
      { ...neutralLayer('zones', zones), opacity: 0.4 },
      { ...neutralLayer('repairs', repairs), visible: false },
    ],
  });
  await printOn(page);
  const { operationalLayers } = mapOf(maps);
  const layer = operationalLayers.find(({ url }) => url === zones);
  expect(layer?.opacity).toBe(0.4);
  expect(layer?.layerDefinition?.definitionExpression).toContain('ratio > 20');
  expect(operationalLayers.some(({ url, visibility }) => url === repairs && visibility !== false)).toBe(
    false,
  );
});

test('a service that answers later gives the same map', async ({ page, maps }) => {
  await show(page);
  await printOn(page);
  const file = await printOn(page, { url: PRINT.async });
  expect(file.startsWith('%PDF-')).toBe(true);
  const [now, later] = maps.prints;
  expect(later?.webMap).toEqual(now?.webMap);
  expect(sentTo(maps, '/cancel')).toEqual([]);
});
test('the SVG has the size of the PDF', async ({ page, maps }) => {
  await show(page);
  const file = await printOn(page, { format: 'svg' });
  expect(maps.prints[0]?.format).toBe('SVG');
  expect(file).toMatch(/^<svg [^>]*width="255\.12000pt" height="170\.16000pt"/);
});

for (const [kind, url, end] of [
  ['request', PRINT.sync, '/execute'],
  ['job', PRINT.async, '/submitJob'],
] as const)
  test(`a ${kind} that nobody waits for is stopped, and not sent again`, async ({ page, maps }) => {
    await show(page);
    const slow = kind === 'request' ? /\/execute$/ : /\/jobs\/\w+$/;
    maps.before = ({ pathname }) =>
      slow.test(pathname) ? new Promise((resolve) => setTimeout(resolve, 4000)) : undefined;
    // The SDK does not stop its question about a job: the job itself is cancelled.
    const stopped =
      kind === 'request' &&
      page.waitForEvent('requestfailed', { predicate: (request) => slow.test(request.url()) });
    expect(await print(page, { url }, 3000)).toMatchObject({ failure: 'AbortError' });
    await stopped;
    if (kind === 'job') await expect.poll(() => sentTo(maps, '/cancel').length).toBe(1);
    // Longer than the pause before another try.
    await page.waitForTimeout(2500);
    expect(sentTo(maps, end)).toHaveLength(1);
  });

for (const [name, fail, url, code] of [
  ['a file of another size', 'print-size', PRINT.sync, 'print-size'],
  ['a page for an answer', 'print-html', PRINT.sync, 'print-failed'],
  ['a page for a file', 'file-html', PRINT.sync, 'print-failed'],
  ['a refusal', 'print', PRINT.sync, 'print-failed'],
  ['a job that fails', 'print', PRINT.async, 'print-failed'],
] as const)
  test(`${name} is said, without the words of the server`, async ({ page, maps }) => {
    await show(page);
    maps.fail.add(fail);
    const printed = await print(page, { url });
    expect(printed).toMatchObject({ failure: { code } });
    expect('said' in printed && printed.said).not.toMatch(
      /Export Web Map|Error executing|token|access-|server-/,
    );
    if (code === 'print-size')
      expect('said' in printed && printed.said).toContain('99.0 × 60.0 mm for 90.0 × 60.0 mm');
    expect(sentTo(maps, url === PRINT.sync ? '/execute' : '/submitJob')).toHaveLength(1);
  });

test('a map changed while the service is described leaves whole, as it is now', async ({ page, maps }) => {
  await show(page);
  const asked = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  maps.before = ({ pathname }) => {
    if (!/\/GPServer$/.test(pathname)) return;
    asked.resolve();
    return gate.promise;
  };
  const printing = print(page);
  await asked.promise;
  const extent = { x: CENTER[0] + 10_000, y: CENTER[1], wkid: 3857, scale: SCALE };
  await page.evaluate((state) => (window as unknown as Harness).view.update(state), {
    ...STATE,
    ...{ extent, where: { zones: 'ratio > 44' }, layers: [neutralLayer('zones', zones)] },
  });
  gate.resolve();
  expect(await printing).toHaveProperty('file');
  const { mapOptions, operationalLayers } = mapOf(maps);
  expect(Math.round((mapOptions.extent.xmin + mapOptions.extent.xmax) / 2)).toBe(Math.round(extent.x));
  const layer = operationalLayers.find(({ url }) => url === zones);
  expect(layer?.layerDefinition?.definitionExpression).toContain('ratio > 44');
});
test('a closed map is not printed empty', async ({ page, maps }) => {
  await show(page);
  await page.evaluate(() => (window as unknown as Harness).view.close());
  expect(await print(page)).toMatchObject({ failure: { code: 'print-failed' } });
  expect(maps.prints).toEqual([]);
});
test('a job that nobody waits for while it is sent is cancelled once it is known', async ({ page, maps }) => {
  await show(page);
  maps.before = ({ pathname }) =>
    /\/submitJob$/.test(pathname) ? new Promise((resolve) => setTimeout(resolve, 4000)) : undefined;
  expect(await print(page, { url: PRINT.async }, 3000)).toMatchObject({ failure: 'AbortError' });
  await expect.poll(() => sentTo(maps, '/cancel').length).toBe(1);
});
for (const [name, body] of [
  ['nothing', ''],
  ['null', 'null'],
  ['no file', '{"results":[{"paramName":"Output_File","dataType":"GPDataFile","value":null}],"messages":[]}'],
] as const)
  test(`an answer with ${name} is not asked for again`, async ({ page }) => {
    await show(page);
    let asked = 0;
    await page.route(/\/GPServer\/[^/]+\/execute$/, (route) => {
      asked++;
      const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
      return route.fulfill({ headers, body });
    });
    expect(await print(page)).toMatchObject({ failure: { code: 'print-failed' } });
    expect(asked).toBe(1);
  });
test('a file cut on its way is refused', async ({ page }) => {
  await show(page);
  await page.route(/\/arcgisoutput\//, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      body: '%PDF-1.4 /MediaBox [0 0 255.12 170.16]',
    }),
  );
  expect(await print(page)).toMatchObject({ failure: { code: 'print-failed' } });
});
test('a hidden page does not wait for ever for a service that says nothing', async ({ page, maps }) => {
  await show(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const gate = Promise.withResolvers<void>();
  maps.before = ({ pathname }) => (/\/execute$/.test(pathname) ? gate.promise : undefined);
  expect(await print(page)).toMatchObject({ failure: { code: 'unreachable' } });
  gate.resolve();
});

test('a server that cannot read a layer: the layer is named', async ({ page }) => {
  await show(page);
  await page.route(/\/GPServer\/[^/]+\/execute$/, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        error: {
          ...{ code: 400, message: 'Error executing tool.' },
          details: [`Failed to create layer from URL ${zones}`],
        },
      },
    }),
  );
  const printed = await print(page);
  expect(printed).toMatchObject({ failure: { code: 'print-failed', layer: 'zones' } });
  expect('said' in printed && printed.said).not.toContain('https:');
});
test('a token that has just died: the map leaves again with the next one', async ({ page, maps }) => {
  await show(page);
  let dies = true;
  maps.before = async ({ pathname }) => {
    if (dies && pathname.endsWith('/execute')) maps.tokens.layerDies();
    if (pathname.endsWith('/execute')) dies = false;
  };
  await printOn(page);
  expect(maps.prints).toHaveLength(1);
});

test('a failure that passes is tried once more, and only once', async ({ page, maps }) => {
  await show(page);
  let asked = 0;
  let failing = 1;
  await page.route(/\/GPServer\/[^/]+\/execute$/, (route) =>
    ++asked <= failing ? route.abort('connectionreset') : route.fallback(),
  );
  await printOn(page);
  expect([asked, maps.prints.length]).toEqual([2, 1]);
  [asked, failing] = [0, 9];
  expect(await print(page)).toMatchObject({ failure: { code: 'unreachable' } });
  expect(asked).toBe(2);
});

test('a token in the file: it is refused', async ({ page, maps }) => {
  await show(page);
  await page.route(/\/arcgisoutput\//, async (route) => {
    const token = mapOf(maps).operationalLayers.find(({ url }) => url === zones)?.token;
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'image/svg+xml' };
    const body = `<svg width="255.12pt" height="170.16pt"><!-- ${token} --></svg>`;
    await route.fulfill({ status: 200, headers, body });
  });
  expect(await print(page, { format: 'svg' })).toMatchObject({ failure: { code: 'print-failed' } });
});

test('a service that is not there', async ({ page }) => {
  await show(page);
  await page.route(/\/Print\/GPServer/, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { code: 404, message: 'Service not found', details: [] } },
    }),
  );
  expect(await print(page)).toMatchObject({ failure: { code: 'not-found', layer: null } });
});
test('nothing leaves for a server that is not in the settings', async ({ page, portal }) => {
  await show(page);
  const url = PRINT.sync.replace(new URL(PORTAL).host, 'print.elsewhere.example');
  expect(await print(page, { url })).toMatchObject({ failure: { code: 'forbidden' } });
  expect(portal.addresses.filter((address) => address.includes('elsewhere'))).toEqual([]);
});

const templateOn = (page: Page) =>
  page.evaluate((request) => (window as unknown as Harness).view.template(request), {
    ...{ widthMm: 90, heightMm: 60, url: PRINT.sync },
  } satisfies TemplateRequest);
const RANGED = { minScale: 2 * SCALE, maxScale: SCALE / 2 };
/** Two layers: the second one is out of its range at the scale of the block. */
const rangedMap = (maps: Maps) =>
  maps.addWebMap('Ranges', {
    operationalLayers: [
      { id: 'near', title: 'Near', url: zones, layerType: 'ArcGISFeatureLayer', layerDefinition: RANGED },
      {
        id: 'far',
        title: 'Far',
        url: repairs,
        layerType: 'ArcGISFeatureLayer',
        layerDefinition: { maxScale: 2 * SCALE },
      },
    ],
  });

test('the template of a map holds no token, and each layer keeps its own range', async ({ page, maps }) => {
  const filters = [{ field: 'code', test: { is: 'entity' as const } }];
  const layers = [{ ...neutralLayer('near', zones), filters }];
  await show(page, { webmap: rangedMap(maps), where: { near: '1=0' }, layers });
  const made = await templateOn(page);
  if (!('template' in made)) throw new Error(JSON.stringify(made));
  expect(made.template).not.toMatch(SECRET);
  expect(atlasPrintSchema.shape.template.safeParse(made.template).success).toBe(true);
  const { mapOptions, operationalLayers } = JSON.parse(made.template);
  expect(mapOptions.scale).toBe(SCALE);
  const layerOf = (url: string) => operationalLayers.find((layer: { url?: string }) => layer.url === url);
  // On the paper, whatever the zoom of the screen, and the layer out of its range is there.
  const { minScale, maxScale, layerDefinition } = layerOf(zones);
  expect(minScale / RANGED.minScale).toBeCloseTo(1, 4);
  expect(maxScale / RANGED.maxScale).toBeCloseTo(1, 4);
  expect(layerDefinition.definitionExpression).toBe('(1=0)');
  expect(layerOf(repairs).maxScale / (2 * SCALE)).toBeCloseTo(1, 4);
  // Nothing was printed.
  expect(maps.prints).toEqual([]);
});

test('a size that changes with the scale makes no template for every scale', async ({ page, maps }) => {
  const size = (value: number) => ({
    ...{ type: 'sizeInfo', expression: 'view.scale' },
    stops: [
      { value: 1000, size: value },
      { value: 1_000_000, size: value / 2 },
    ],
  });
  const renderer = {
    ...{
      type: 'simple',
      symbol: { type: 'esriSMS', style: 'esriSMSCircle', size: 6, color: [0, 0, 0, 255] },
    },
    visualVariables: [
      {
        ...{ type: 'sizeInfo', field: 'number', minDataValue: 0, maxDataValue: 10 },
        ...{ minSize: size(8), maxSize: size(20) },
      },
    ],
  };
  const layer = { id: 'dots', title: 'Dots', url: repairs, layerType: 'ArcGISFeatureLayer' };
  const webmap = maps.addWebMap('Sizes', {
    operationalLayers: [{ ...layer, layerDefinition: { drawingInfo: { renderer } } }],
  });
  await show(page, { webmap });
  expect(await templateOn(page)).toEqual({ failure: { code: 'unsupported', layer: 'dots' } });
});
