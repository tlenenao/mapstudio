// The statistics that a style needs, computed by the real SDK against the fake services.
import {
  DEFAULT_THEME,
  type LayerFacts,
  type LayerSetting,
  needsOf,
  neutralLayer,
  neutralSpec,
  type Renderer,
  resolve,
  type StatisticsRequest,
  type StyleSpec,
} from '@mapstudio/core';
import type { MapState } from '@mapstudio/map';
import type { Page } from '@playwright/test';
import { type Layer, layerAt, type Row } from './arcgis/layers.ts';
import { ADDRESSES, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { MapViewPage } from './pages/map-view.ts';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';

type Remote = {
  [Name in keyof MapViewPage]: MapViewPage[Name] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never;
};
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
const test = base.extend<{ portal: Portal; maps: Maps; view: Remote }>({
  portal: async ({ context }, use) => {
    const portal = await simulatePortal(context);
    await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
    await use(portal);
  },
  maps: async ({ context, portal }, use) => use(await simulateMaps(context, portal)),
  view: async ({ page, portal, maps: _ }, use) => {
    await page.goto('/tests/pages/map-view.html');
    await page.waitForFunction(() => 'view' in window);
    const view = remote(page);
    await view.frame(120, 80);
    await view.signIn();
    await view.start();
    await use(view);
    await expectNoLeak(page, portal);
    // Nor a token, nor where, but for a tile that the drawing did not get: the SDK writes its address, without a token.
    const logged = await view.logged();
    expect(logged.filter((text) => /access-\d|server-\d/.test(text))).toEqual([]);
    const where = (text: string) => /portal\.example/.test(text) && !/Failed to load tile/.test(text);
    expect(logged.filter(where)).toEqual([]);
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
test.describe.configure({ timeout: 60_000 });

const { zones } = ADDRESSES;
// A few zones only are in view: the statistics are those of them all.
const STATE: MapState = {
  ...{ webmap: WEBMAPS.simple, rotation: 0, wkid: null, widthMm: 120, where: {}, layers: [] },
  extent: { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 100_000 },
  basemap: { source: { from: 'none' }, opacity: 1, grey: false },
};
const filtered = (where: string): MapState => ({
  ...STATE,
  layers: [neutralLayer('zones', zones)],
  where: { zones: where },
});
const need = (type: StyleSpec['type'], changes: Partial<StyleSpec>): StatisticsRequest =>
  needsOf({ ...neutralSpec(type), ...changes });
const BY_WORKSHOPS = { by: 'field', field: 'workshops' } as const;
const rows = layerAt(zones).features.map(({ attributes }) => attributes);
/** Of the zones, in order, without those that have no value. */
const valuesOf = (read: (row: Row) => number | null, of: readonly Row[] = rows) =>
  of
    .map(read)
    .filter((value) => value !== null)
    .sort((a, b) => a - b);
const field = (name: string) => (row: Row) => row[name] as number | null;
const perWorkshop = (row: Row) =>
  row.workshops ? (row.repairs as number) / (row.workshops as number) : null;
const rangeOf = (values: readonly number[]) => ({ min: values[0], max: values.at(-1) });
const near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 5));

/** What was asked to compute, and not to draw. */
const asked = (maps: Maps) =>
  maps.requests.filter(({ url, params }) => url.endsWith('/generateRenderer') || params.outStatistics);
/** A layer of these rows, beside the web map. */
function addRows(maps: Maps, own: readonly Row[], changes: Partial<Layer> = {}): LayerSetting {
  const double = (name: string) => ({ name, type: 'esriFieldTypeDouble', alias: name });
  const url = maps.addLayer({
    ...layerAt(ADDRESSES.workshops),
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID' },
      { name: 'label', type: 'esriFieldTypeString', alias: 'label', length: 60 },
      ...[double('amount'), double('base')],
    ],
    nameField: 'label',
    features: own.map((row, i) => ({
      attributes: { OBJECTID: i + 1, label: null, amount: null, base: null, ...row },
      geometry: { x: CENTER[0] + 100 * i, y: CENTER[1] },
    })),
    ...changes,
  } satisfies Omit<Layer, 'id'>);
  return { ...neutralLayer('mine', url), added: true };
}

/** The least sum of squares, by trying every way to cut the values in four. */
function naturalLimits(values: readonly number[]): number[] {
  const cost = (from: number, to: number) => {
    const part = values.slice(from, to);
    const mean = part.reduce((a, b) => a + b, 0) / part.length;
    return part.reduce((total, value) => total + (value - mean) ** 2, 0);
  };
  const costs = values.map((_, from) => values.map((_, to) => (to >= from ? cost(from, to + 1) : 0)));
  const of = (from: number, to: number) => costs[from]?.[to - 1] as number;
  let best = { total: Number.POSITIVE_INFINITY, cuts: [0, 0, 0] };
  const { length } = values;
  for (let a = 1; a < length - 2; a++)
    for (let b = a + 1; b < length - 1; b++)
      for (let c = b + 1; c < length; c++) {
        const total = of(0, a) + of(a, b) + of(b, c) + of(c, length);
        if (total < best.total) best = { total, cuts: [a, b, c] };
      }
  return best.cuts.map((cut) => values[cut - 1] as number);
}
test('the four methods, on every zone and not on those in view', async ({ view, maps }) => {
  await view.open(STATE);
  const values = valuesOf(field('repairs'));
  const [low, high] = [values[0] as number, values.at(-1) as number];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const deviation = Math.sqrt(
    values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length - 1),
  );
  const expected = {
    'equal-interval': [1, 2, 3].map((i) => low + ((high - low) * i) / 4),
    quantile: [15, 30, 45].map((rank) => values[rank - 1] as number),
    'natural-breaks': naturalLimits(values),
    'standard-deviation': [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5]
      .map((times) => mean + times * deviation)
      .filter((limit) => limit > low && limit < high),
  };
  for (const [method, limits] of Object.entries(expected)) {
    const request = need('classes', { field: 'repairs', method: method as StyleSpec['method'], classes: 4 });
    expect(await view.statistics('zones', request), method).toEqual({
      found: { kind: 'classes', limits: near(limits), min: low, max: high },
    });
  }
  // The range once, then each method.
  expect(asked(maps)).toHaveLength(5);
});
test('a value that is missing, or divided by nothing, is left out', async ({ view, maps }) => {
  await view.open(STATE);
  const ratios = valuesOf(perWorkshop);
  expect(ratios.length).toBeLessThan(rows.length);
  const classes = await view.statistics(
    'zones',
    need('classes', { field: 'repairs', normalise: BY_WORKSHOPS, method: 'quantile', classes: 3 }),
  );
  const ranks = [1, 2].map((i) => ratios[Math.ceil((ratios.length * i) / 3) - 1] as number);
  expect(classes).toEqual({ found: { kind: 'classes', limits: near(ranks), ...rangeOf(ratios) } });
  expect(
    await view.statistics(
      'zones',
      need('color-size', { field: 'repairs', second: 'ratio', normalise: BY_WORKSHOPS }),
    ),
  ).toEqual({
    found: {
      kind: 'two-ranges',
      size: rangeOf(valuesOf(field('repairs'))),
      color: rangeOf(
        valuesOf((row) =>
          row.workshops && row.ratio !== null ? (row.ratio as number) / (row.workshops as number) : null,
        ),
      ),
    },
  });
  // The lowest one is not the zero that a missing value would be.
  const mine = addRows(maps, [{ amount: 5 }, { amount: null }, { amount: 9 }]);
  await view.update({ ...STATE, layers: [mine] });
  expect(await view.statistics('mine', need('size', { field: 'amount' }))).toEqual({
    found: { kind: 'range', min: 5, max: 9 },
  });
});
test('no value at all is said, for each type', async ({ view, maps }) => {
  const mine = addRows(maps, [{ label: null }, { label: ' ' }]);
  await view.open({ ...STATE, layers: [mine] });
  for (const type of ['classes', 'gradient', 'size', 'heatmap', 'categories'] as const) {
    const request = need(type, { field: type === 'categories' ? 'label' : 'amount' });
    expect(await view.statistics('mine', request), type).toEqual({ found: { kind: 'none' } });
  }
  expect(await view.statistics('mine', need('single', {}))).toEqual({ found: { kind: 'none' } });
  expect(await view.bins('mine', { field: 'amount', normalise: null })).toEqual({ found: [] });
});
test('categories come with their counts, the missing ones too', async ({ view, maps }) => {
  const labels = ['a', 'b', 'b', null, ''];
  const mine = addRows(
    maps,
    labels.map((label) => ({ label })),
  );
  await view.open({ ...STATE, layers: [mine] });
  const { found } = (await view.statistics('mine', need('categories', { field: 'label' }))) as unknown as {
    found: { values: { value: string; count: number }[] };
  };
  expect(found.values.toSorted((a, b) => a.count - b.count || (a.value < b.value ? -1 : 1))).toEqual([
    { value: 'a', count: 1 },
    { value: '', count: 2 },
    { value: 'b', count: 2 },
  ]);
  // The answer holds 14 of the 20, and the SDK makes one of the three missing ones: the most frequent is not there.
  const cut = [null, '', ' ', ...Array.from({ length: 16 }, (_, i) => `a${i}`), ...Array(9).fill('z')];
  const many = addRows(
    maps,
    cut.map((label) => ({ label })),
    { maxRecordCount: 14 },
  );
  await view.update({ ...STATE, layers: [many] });
  expect(await view.statistics('mine', need('categories', { field: 'label' }))).toEqual({
    failure: { code: 'unsupported', layer: 'mine' },
  });
});
test('a server that cannot compute is not replaced by a part of its features', async ({ view, maps }) => {
  await view.open(STATE);
  const failure = { code: 'unsupported', layer: 'mine' };
  const amount = { field: 'amount', normalise: null };
  const ratio = { field: 'amount', normalise: { by: 'field', field: 'base' } } as const;
  const list = Array.from({ length: 300 }, (_, i) => ({ amount: i + 1, base: 2, label: `${i % 5}` }));
  const without = async (...cannot: NonNullable<Layer['cannot']>) =>
    view.update({ ...STATE, layers: [addRows(maps, list, { maxRecordCount: 100, cannot })] });
  await without('supportsStatistics');
  for (const type of ['gradient', 'classes', 'heatmap'] as const)
    expect(await view.statistics('mine', need(type, amount)), type).toEqual({ failure });
  expect(await view.statistics('mine', need('categories', { field: 'label' }))).toEqual({ failure });
  expect(await view.bins('mine', amount)).toEqual({ failure });
  await without('supportsSqlExpression');
  expect(await view.statistics('mine', need('gradient', amount))).toEqual({
    found: { kind: 'range', min: 1, max: 300 },
  });
  expect(await view.statistics('mine', need('gradient', ratio))).toEqual({ failure });
  expect(await view.bins('mine', ratio)).toEqual({ failure });
});
test('the filter of the map is that of the statistics, even one that comes meanwhile', async ({
  page,
  view,
  maps,
}) => {
  const after = Date.UTC(2025, 0, 1);
  const since = "surveyed_on >= TIMESTAMP '2025-01-01 00:00:00'";
  await view.open(filtered(since));
  const kept = valuesOf(
    field('repairs'),
    rows.filter((row) => (row.surveyed_on as number) >= after),
  );
  const range = need('gradient', { field: 'repairs' });
  expect(await view.statistics('zones', range)).toEqual({ found: { kind: 'range', ...rangeOf(kept) } });
  const held = Promise.withResolvers<void>();
  maps.before = (url) => (url.pathname.endsWith('/generateRenderer') ? held.promise : undefined);
  const waiting = page.waitForRequest(/generateRenderer/);
  const answer = view.statistics(
    'zones',
    need('classes', { field: 'repairs', method: 'equal-interval', classes: 2 }),
  );
  await waiting;
  await view.update(filtered('repairs <= 100'));
  held.resolve();
  const few = valuesOf(field('repairs')).filter((value) => value <= 100);
  expect(await answer).toMatchObject({ found: { kind: 'classes', ...rangeOf(few) } });
});
test('nothing is asked twice, nor for a limit that is moved, nor for a map that is', async ({
  view,
  maps,
}) => {
  await view.open(STATE);
  const classes = need('classes', { field: 'repairs', method: 'quantile', classes: 5 });
  const first = await view.statistics('zones', classes);
  const before = asked(maps).length;
  await view.update({ ...STATE, extent: { x: CENTER[0] + 20_000, y: CENTER[1], wkid: 3857, scale: 50_000 } });
  expect(await view.statistics('zones', classes)).toEqual(first);
  for (const count of [3, 4])
    expect(
      await view.statistics('zones', need('classes', { field: 'repairs', method: 'manual', classes: count })),
    ).toEqual({ found: { kind: 'classes', limits: [], ...rangeOf(valuesOf(field('repairs'))) } });
  expect(asked(maps)).toHaveLength(before);
  // Another person may see other rows.
  await view.start();
  expect(await view.statistics('zones', classes)).toEqual(first);
  expect(asked(maps)).toHaveLength(2 * before);
});
test('a question that is given up ends its request, and gives nothing later', async ({
  page,
  view,
  maps,
}) => {
  await view.open(STATE);
  const held = Promise.withResolvers<void>();
  maps.before = (url) => (url.pathname.endsWith('/generateRenderer') ? held.promise : undefined);
  const classes = need('classes', { field: 'repairs', method: 'quantile', classes: 5 });
  const waiting = page.waitForRequest(/generateRenderer/);
  const answer = view.statistics('zones', classes);
  await waiting;
  // The service still holds its answer: only the page can end it. For Playwright, that is an end like another.
  const ended = page.waitForEvent('requestfinished', (request) => request.url().includes('generateRenderer'));
  await view.giveUp();
  await ended;
  expect(await answer).toEqual({ failure: 'AbortError' });
  held.resolve();
  expect(await view.statistics('zones', classes)).toMatchObject({ found: { kind: 'classes' } });
});
test('a server that says nothing is left after twenty seconds, and asked nothing more', async ({
  page,
  view,
  maps,
}) => {
  await view.open(STATE);
  const held = Promise.withResolvers<void>();
  maps.before = (url) => (/query|generateRenderer/.test(url.pathname) ? held.promise : undefined);
  const start = Date.now();
  const answer = await view.statistics('zones', need('categories', { field: 'size' }));
  expect(answer).toEqual({ failure: { code: 'unreachable', layer: 'zones' } });
  expect(Date.now() - start).toBeLessThan(25_000);
  let later = 0;
  page.on('request', (request) => {
    if (/FeatureServer\/0\//.test(request.url())) later++;
  });
  held.resolve();
  maps.before = () => undefined;
  await page.waitForTimeout(1000);
  // Nor after a refusal: the SDK has other ways to ask, or looks at the view.
  maps.fail.add('layer');
  expect(await view.statistics('zones', need('gradient', { field: 'repairs' }))).toMatchObject({
    failure: { code: 'unreachable' },
  });
  expect(later).toBe(1);
});
test('a failure of the drawing is not that of the computation', async ({ page, view, maps }) => {
  await view.open(STATE);
  const held = Promise.withResolvers<void>();
  maps.before = (url) => (url.pathname.endsWith('/generateRenderer') ? held.promise : undefined);
  await page.route('**/FeatureServer/0/query*', (route) =>
    new URL(route.request().url()).searchParams.has('geometry')
      ? route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { error: { code: 500, message: 'no', details: [] } },
        })
      : route.fallback(),
  );
  const waiting = page.waitForRequest(/generateRenderer/);
  const answer = view.statistics('zones', need('classes', { field: 'repairs' }));
  await waiting;
  const failed = page.waitForEvent('requestfinished', (request) => request.url().includes('geometry='));
  const moved = { x: CENTER[0] + 30_000, y: CENTER[1], wkid: 3857, scale: 20_000 };
  const drawn = view.update({ ...STATE, extent: moved });
  await failed;
  await drawn;
  held.resolve();
  expect(await answer).toMatchObject({ found: { kind: 'classes' } });
});
test('what changes meanwhile is asked again: the person, the policies, the map', async ({
  page,
  view,
  maps,
}) => {
  await view.open(STATE);
  const during = async (type: 'gradient' | 'classes', change: () => Promise<unknown>) => {
    await view.start();
    const held = Promise.withResolvers<void>();
    maps.before = (url) =>
      /generateRenderer/.test(url.pathname) || (type === 'gradient' && url.searchParams.has('outStatistics'))
        ? held.promise
        : undefined;
    const waiting = page.waitForRequest(type === 'classes' ? /generateRenderer/ : /outStatistics/);
    const answer = view.statistics('zones', need(type, { field: 'repairs' }));
    await waiting;
    await change();
    const before = asked(maps).length;
    held.resolve();
    maps.before = () => undefined;
    return { answer: await answer, again: asked(maps).length - before };
  };
  // The one that was held, and that of the other person.
  expect(await during('gradient', () => view.start())).toMatchObject({
    ...{ answer: { found: { kind: 'range' } }, again: 2 },
  });
  const layers = [{ ...neutralLayer('zones', zones), added: true }];
  expect(
    (await during('classes', () => view.update({ ...STATE, webmap: null, layers }))).answer,
  ).toMatchObject({ found: { kind: 'classes', ...rangeOf(valuesOf(field('repairs'))) } });
  const refused = [{ url: zones, indicator: 'repairs', name: 'Repairs', threshold: 5 }];
  expect(await during('gradient', () => view.hide(refused))).toEqual({
    ...{ answer: { failure: { code: 'forbidden', layer: 'zones' } }, again: 1 },
  });
});
test('what is forgotten is read again, even by a question asked before', async ({ page, view, maps }) => {
  const rows = [{ amount: 1 }, { amount: 5 }];
  const list = rows.map((attributes) => ({ attributes, geometry: { x: CENTER[0], y: CENTER[1] } }));
  const mine = addRows(maps, [], { features: list });
  await view.open({ ...STATE, layers: [mine] });
  const max = (value: number) => ({ found: { kind: 'range', min: 1, max: value } });
  const ask = () => view.statistics('mine', need('gradient', { field: 'amount' }));
  expect(await ask()).toEqual(max(5));
  Object.assign(rows[1] as Row, { amount: 7 });
  expect(await ask()).toEqual(max(5));
  await view.forget();
  expect(await ask()).toEqual(max(7));
  await view.forget();
  // This one has its answer from before, and gets it after.
  const held = Promise.withResolvers<void>();
  const old = { features: [{ attributes: { min_value: 1, max_value: 7, count_value: 2 } }] };
  await page.route(
    /outStatistics/,
    async (route) => {
      await held.promise;
      await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: old });
    },
    { times: 1 },
  );
  const waiting = page.waitForRequest(/outStatistics/);
  const answer = ask();
  await waiting;
  Object.assign(rows[1] as Row, { amount: 9 });
  await view.forget();
  held.resolve();
  expect(await answer).toEqual(max(9));
  expect(await ask()).toEqual(max(9));
});
test('nothing is asked of a layer that the policies refuse', async ({ view, maps }) => {
  await view.open(STATE);
  const request = need('classes', { field: 'repairs' });
  const renderer = resolve(
    { ...neutralSpec('classes'), field: 'repairs' },
    { kind: 'classes', limits: [100], min: 0, max: 200 },
    (await view.layers()).find(({ key }) => key === 'zones') as LayerFacts,
    DEFAULT_THEME,
  );
  // Known answers are not given either.
  await view.statistics('zones', request);
  const before = maps.requests.length;
  await view.hide([{ url: zones, indicator: 'repairs', name: 'Repairs', threshold: 5 }]);
  const failure = { code: 'forbidden', layer: 'zones' };
  expect(await view.statistics('zones', request)).toEqual({ failure });
  expect(await view.statistics('zones', need('heatmap', {}))).toEqual({ failure });
  expect(await view.bins('zones', { field: 'repairs', normalise: null })).toEqual({ failure });
  expect(await view.counts('zones', renderer as Extract<Renderer, { type: 'classBreaks' }>)).toEqual({
    failure,
  });
  expect(maps.requests).toHaveLength(before);
});
test('what cannot be computed is said by a code, and never guessed from the view', async ({
  page,
  view,
  maps,
}) => {
  await view.open(STATE);
  const failure = (code: string) => ({ failure: { code, layer: 'zones' } });
  for (const name of ['size', 'surveyed_on', 'unknown'])
    expect(await view.statistics('zones', need('classes', { field: name })), name).toEqual(
      failure('unsupported'),
    );
  expect(await view.statistics('gone', need('classes', { field: 'repairs' }))).toEqual({
    failure: { code: 'not-found', layer: 'gone' },
  });
  expect(asked(maps)).toEqual([]);
  maps.fail.add('layer');
  for (const type of ['gradient', 'classes', 'categories', 'heatmap'] as const)
    expect(await view.statistics('zones', need(type, { field: 'repairs' })), type).toEqual(
      failure('unreachable'),
    );
  maps.fail.clear();
  // An answer that is not one.
  await page.route('**/FeatureServer/0/query*', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { features: [{ attributes: { min_value: 'x', max_value: null, count_value: 4 } }] },
    }),
  );
  expect(await view.statistics('zones', need('gradient', { field: 'repairs' }))).toEqual(
    failure('unreachable'),
  );
  await page.unroute('**/FeatureServer/0/query*');
  // Limits come with six decimals: too few for these.
  const mine = addRows(maps, [{ amount: 1e-7 }, { amount: 2e-7 }, { amount: 9e-7 }]);
  await view.update({ ...STATE, layers: [mine] });
  expect(await view.statistics('mine', need('classes', { field: 'amount' }))).toEqual({
    failure: { code: 'unsupported', layer: 'mine' },
  });
});
test('the features are counted in the classes that are drawn', async ({ view, maps }) => {
  const amounts = [-7.4, -3.9, -3.5, 0.9, 2.2, 7.1, null];
  const mine = addRows(maps, [
    ...amounts.map((amount) => ({ amount, base: 1 })),
    // Without a ratio: neither a zero nor an error.
    ...[0, null].map((base) => ({ amount: 3, base })),
  ]);
  await view.open({ ...STATE, layers: [mine] });
  const spec: StyleSpec = {
    ...{ ...neutralSpec('classes'), field: 'amount', normalise: { by: 'field', field: 'base' } },
    ...{ method: 'manual', classes: 4, limits: [-3.5, -1, 2.2] },
    palette: { kind: 'diverging', reversed: false, center: 0 },
  };
  const { found } = (await view.statistics('mine', needsOf(spec))) as { found: never };
  const facts = (await view.layers()).find(({ key }) => key === 'mine') as LayerFacts;
  const renderer = resolve(spec, found, facts, DEFAULT_THEME) as Extract<Renderer, { type: 'classBreaks' }>;
  expect(renderer.classBreakInfos.slice(0, -1).map((info) => info.classMaxValue)).toEqual([-3.5, -1, 0, 2.2]);
  // On a limit: in the class below it.
  expect(await view.counts('mine', renderer)).toEqual({ found: [3, 0, 0, 2, 1] });
});
test('a histogram counts every value once', async ({ view, maps }) => {
  await view.open(STATE);
  for (const [normalise, values] of [
    [null, valuesOf(field('repairs'))],
    [BY_WORKSHOPS, valuesOf(perWorkshop)],
  ] as const) {
    const { found: bins } = (await view.bins('zones', { field: 'repairs', normalise })) as {
      found: { from: number; to: number; count: number }[];
    };
    expect(bins.length).toBeGreaterThan(5);
    expect({ min: bins[0]?.from, max: bins.at(-1)?.to }).toEqual(rangeOf(values));
    for (const [i, { from, to, count }] of bins.entries()) {
      const isLast = i === bins.length - 1;
      expect(count).toBe(values.filter((value) => value >= from && (value < to || isLast)).length);
    }
  }
  // One value only, and values that six decimals do not tell apart.
  const mine = addRows(maps, [{ amount: 4, base: 1e-7 }, { amount: 4, base: 9e-7 }, {}]);
  await view.update({ ...STATE, layers: [mine] });
  expect(await view.bins('mine', { field: 'amount', normalise: null })).toEqual({
    found: [{ from: 4, to: 4, count: 2 }],
  });
  const { found } = (await view.bins('mine', { field: 'base', normalise: null })) as {
    found: { count: number }[];
  };
  expect(found.reduce((total, { count }) => total + count, 0)).toBe(2);
});
test('a point of density, and a heat', async ({ view, maps }) => {
  await view.open(STATE);
  const dots = await view.statistics('zones', need('dot-density', { field: 'repairs' }));
  expect(dots).toEqual({ found: { kind: 'dots', perDot: expect.any(Number) } });
  expect((dots as { found: { perDot: number } }).found.perDot).toBeGreaterThan(0);
  const heated = addRows(maps, [{ amount: 1 }, { amount: 4 }]);
  await view.update({ ...STATE, layers: [heated] });
  const densities: number[] = [];
  for (const weight of [null, 'amount']) {
    const heat = (await view.statistics('mine', need('heatmap', { field: weight }))) as {
      found: { radius: number; maxDensity: number };
    };
    expect(heat).toEqual({
      found: { kind: 'heat', radius: expect.any(Number), maxDensity: expect.any(Number) },
    });
    densities.push(heat.found.maxDensity);
  }
  const [plain, weighted] = densities as [number, number];
  expect(plain).toBeGreaterThan(0);
  // Two points close to each other, of 1 and 4 instead of 1 and 1.
  expect(weighted / plain).toBeGreaterThan(2);
  expect(weighted / plain).toBeLessThan(4);
});
