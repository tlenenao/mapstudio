// The assistant and the maps of a page, against the fake services: each proposal is drawn once, as a picture.
import {
  type BlockOf,
  changeSpec,
  DEFAULT_CHARTER,
  DEFAULT_THEME,
  type LayerFacts,
  type MapStyle,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
  resolve,
  rgbOf,
  type Skin,
  type StyleSpec,
  type TurnRequest,
  themeOf,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { mapNotes, mapReasons } from '../src/texts/assistant-maps.ts';
import { sentence } from '../src/texts.ts';
import { layerAt } from './arcgis/layers.ts';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import {
  type Actions,
  act,
  button,
  ID,
  openPanel,
  panel,
  preview,
  saved,
  send,
  test as talking,
  tell,
  words,
} from './assistant.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const test = talking.extend<{ maps: Maps; library: MapStyle[] }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
  library: [
    async ({ context }, use) => {
      const styles: MapStyle[] = [];
      await context.route('**/api/styles**', (route) => {
        const layer = new URL(route.request().url()).searchParams.get('layer');
        const items = styles.filter((style) => style.layer === layer);
        return route.fulfill({
          json: { items: items.map((style) => ({ style, mine: true, owner: 'demo' })) },
        });
      });
      await use(styles);
    },
    { auto: true },
  ],
});
test.use({
  fixedClock: false,
  // As in map-panel.spec.ts. No graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 120_000 });
// The fake map services do not know the zones of the figures.
test.beforeEach(({ portal }) => {
  portal.settings = () => ({
    assistant: { provider: 'simulated' },
    ...{ zonings: [], indicators: [] },
    maps: { printUrl: null, basemap: null, labelFonts: ['Noto Sans'], freeColors: true },
  });
});
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

const FACTS: LayerFacts = {
  ...{ key: 'zones', url: ADDRESSES.zones, title: 'Zones', geometry: 'polygon' },
  fields: [{ name: 'ratio', alias: 'Ratio', kind: 'number' }],
  ...{ nameField: null, sublayers: [], problem: null },
};
const CLASSED: StyleSpec = {
  ...neutralSpec('classes'),
  field: 'ratio',
  method: 'natural-breaks',
  classes: 5,
};
const drawingOf = (spec: StyleSpec): Renderer =>
  resolve(spec, { kind: 'classes', limits: [12, 24, 36, 48], min: 0, max: 60 }, FACTS, DEFAULT_THEME);
const mapBlock = (id: string, order: number): BlockOf<'map'> => ({
  ...newMapBlock(id, { mode: 'grid', slot: 'main', order, span: null }, WEBMAPS.simple),
  alt: `Carte ${order + 1}`,
  layers: [
    {
      ...neutralLayer('zones', ADDRESSES.zones),
      style: { from: null, spec: CLASSED, renderer: drawingOf(CLASSED), edited: false },
    },
  ],
});
const pageOf = (count: number) => ({
  ...newDefinition('page-1'),
  pages: [
    {
      id: 'page-1',
      grid: null,
      blocks: Array.from({ length: count }, (_, i) => mapBlock(`map-${i + 1}`, i)),
    },
  ],
});
type Service = Parameters<typeof saved>[0];
const layerIn = (service: Service, id = 'map-1') => {
  const block = saved(service).find((one) => one.id === id);
  return block?.type === 'map' ? block.layers[0] : undefined;
};
const live = (page: Page) => page.locator('[data-map="live"]');
/** The page, its maps drawn, and the panel of the assistant. */
async function open(page: Page, count = 1) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"], [data-map="live"]')).toHaveCount(count, {
    timeout: 60_000,
  });
  await openPanel(page);
}
/** What the model answers, with the key that this request gives to the layer. */
const acting =
  (make: (layer: string) => Actions) =>
  ({ context }: TurnRequest) => {
    const layer = context.layers?.find((one) => one.block === 'map-1' && one.name === 'Zones')?.key;
    if (!layer) throw new Error('No layer in the context');
    return act('Voici.', make(layer));
  };
const set = (layer: string, change: Extract<Actions[number], { do: 'set-style' }>['change']) =>
  ({ do: 'set-style', block: 'map-1', layer, change }) as const;
const quantiles = (layer: string) => set(layer, { set: 'method', to: 'quantile' });
/** How far the five classes are from as many zones in each one, as a share of all the zones. */
function spreadOf(service: Service): number {
  const { renderer } = layerIn(service)?.style ?? {};
  if (renderer?.type !== 'classBreaks') throw new Error('no classes');
  const values = layerAt(ADDRESSES.zones).features.flatMap(({ attributes }) =>
    typeof attributes.ratio === 'number' ? [attributes.ratio] : [],
  );
  const limits = renderer.classBreakInfos.map(({ classMaxValue }) => classMaxValue);
  const counts = limits.map(
    (to, i) => values.filter((one) => one <= to && one > (limits[i - 1] ?? -1)).length,
  );
  expect(counts).toHaveLength(5);
  return (Math.max(...counts) - Math.min(...counts)) / values.length;
}
const picture = (page: Page) => preview(page).locator('img[src^="blob:"]');
const drawn = (page: Page) =>
  expect(preview(page)).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
const steps = (page: Page) => panel(page).getByRole('listitem');
const apply = async (page: Page) => {
  await expect(button(page, 'Appliquer')).toBeEnabled({ timeout: 60_000 });
  await button(page, 'Appliquer').click();
};

test('quantiles: the picture first, then the same style as by the panel', async ({
  page,
  service,
  assistant,
}, info) => {
  service.seed(ID, pageOf(1));
  await open(page);
  assistant.answers = [acting((layer) => [quantiles(layer)])];
  await tell(page, 'passe en 5 quantiles');
  await expect(picture(page)).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  await expect(steps(page)).toContainText('Couche « Zones » : méthode « Quantiles »');
  await expectAccessible(page);
  await info.attach('preview', { body: await page.screenshot(), contentType: 'image/png' });
  await apply(page);
  await expect(preview(page)).toHaveCount(0);
  const room = { policy: null, freeColors: true, layer: FACTS, theme: DEFAULT_THEME };
  const spec = changeSpec(CLASSED, { set: 'method', to: 'quantile' }, room);
  await send(page);
  await expect.poll(() => layerIn(service)?.style?.spec).toEqual(spec);
  expect(spreadOf(service)).toBeLessThan(0.1);
  // What left for the model: neither an address nor a value of the layer.
  const sent = JSON.stringify(assistant.turns);
  expect(sent).not.toContain('portal.example');
  expect(sent).not.toContain('FeatureServer');
});

test('black and white, with labels: one step is done, the other says where to do it', async ({
  page,
  service,
  assistant,
}) => {
  service.seed(ID, pageOf(1));
  await open(page);
  assistant.answers = [
    acting((layer) => [
      { do: 'print-in-grey', block: 'map-1' },
      { do: 'set-labels', block: 'map-1', layer, field: null },
    ]),
  ];
  await tell(page, 'version noir et blanc pour l’impression');
  await expect(steps(page).nth(1)).toContainText(sentence(mapReasons.labels), { timeout: 60_000 });
  await expect(picture(page)).toBeVisible({ timeout: 60_000 });
  await apply(page);
  await send(page);
  await expect.poll(() => layerIn(service)?.style?.spec?.palette.kind).toBe('custom');
  const palette = layerIn(service)?.style?.spec?.palette;
  for (const color of palette?.kind === 'custom' ? palette.colors : [])
    expect(new Set(rgbOf(color)).size).toBe(1);
  expect(saved(service)[0]).toMatchObject({ basemap: { grey: true } });
});

test('a background of the model: one of the list, never an address', async ({ page, service, assistant }) => {
  service.seed(ID, pageOf(1));
  await open(page);
  const background = (source: string) =>
    act('Voici.', [{ do: 'set-basemap', block: 'map-1', source, grey: null } as Actions[number]]);
  assistant.answers = [background('none')];
  await tell(page, 'sans fond de carte');
  await expect(steps(page)).toContainText(sentence(mapReasons.basemap), { timeout: 60_000 });
  await page.keyboard.press('Escape');
  // The same, but for its address.
  const trap = background('https://trap.example/tiles');
  assistant.turns = [];
  assistant.answers = [trap, trap];
  await tell(page, 'un autre fond de carte');
  await expect(words(page)).toContainText('n’a pas trouvé comment répondre');
  expect(assistant.turns.map(({ repair }) => repair?.problems)).toEqual([
    undefined,
    [{ code: 'schema', path: '/result/actions/0/source' }],
  ]);
  await expect(preview(page)).toHaveCount(0);
});

test('a style without its field and a layer that refuses: told, and the rest is shown', async ({
  page,
  service,
  assistant,
  library,
}) => {
  const spec = { ...CLASSED, field: 'gone' };
  library.push({
    ...{ id: 'old', version: 1, name: 'Ancien', layer: ADDRESSES.zones, spec, edited: false },
    ...{ renderer: { ...drawingOf(CLASSED), field: 'gone' } as Renderer, labels: null, groups: [] },
  });
  service.seed(ID, pageOf(1));
  await open(page);
  assistant.answers = [
    acting((layer) => [
      { do: 'use-style', block: 'map-1', layer, style: 'old@1' },
      set(layer, { set: 'normalise', to: 'workshops' }),
      set(layer, { set: 'reversed', to: true }),
    ]),
  ];
  // The layer gives no statistics any more.
  await page.context().route(/generateRenderer/, (route) => route.abort());
  await tell(page, 'essaie');
  await expect(steps(page).nth(0)).toContainText('champ', { timeout: 60_000 });
  await expect(steps(page).nth(1)).toContainText('diviser par');
  await expect(picture(page)).toBeVisible({ timeout: 60_000 });
  await apply(page);
  await send(page);
  await expect
    .poll(() => layerIn(service)?.style?.spec)
    .toMatchObject({ field: 'ratio', normalise: null, palette: { reversed: true } });
});

test('two live maps and a preview: never a third live one', async ({ page, service, assistant }) => {
  service.seed(ID, pageOf(3));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(3, { timeout: 90_000 });
  for (const name of ['Bloc Carte 1', 'Bloc Carte 2'])
    await page.getByRole('button', { name, exact: true }).click();
  await expect(live(page)).toHaveCount(2, { timeout: 30_000 });
  await page.evaluate(() => {
    const seen = { most: 0 };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      seen.most = Math.max(seen.most, document.querySelectorAll('[data-map="live"]').length);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await openPanel(page);
  assistant.answers = [acting((layer) => [quantiles(layer)])];
  await tell(page, 'passe en 5 quantiles');
  await expect(picture(page)).toHaveCount(3, { timeout: 90_000 });
  await drawn(page);
  expect(
    await page.evaluate(() => (window as unknown as { seen: { most: number } }).seen.most),
  ).toBeLessThanOrEqual(2);
});

test('cancelled during the statistics: the request stops, and nothing has changed', async ({
  page,
  service,
  assistant,
  maps,
}) => {
  service.seed(ID, pageOf(1));
  await open(page);
  const held = Promise.withResolvers<void>();
  maps.before = ({ pathname }) => (pathname.endsWith('/generateRenderer') ? held.promise : undefined);
  assistant.answers = [acting((layer) => [quantiles(layer)])];
  // Once a map is open behind the preview: as long as the other tests wait for it.
  const asked = page.waitForRequest(/generateRenderer/, { timeout: 60_000 });
  await tell(page, 'passe en 5 quantiles');
  await asked;
  // The service still holds its answer: only the page can end it. For Playwright, that is an end like another.
  const stopped = page.waitForEvent('requestfinished', (request) =>
    request.url().includes('generateRenderer'),
  );
  await expect(button(page, 'Appliquer')).toBeDisabled();
  await button(page, 'Annuler').click();
  await stopped;
  held.resolve();
  await expect(preview(page)).toHaveCount(0);
  await expect(words(page)).toBeAttached();
  expect(layerIn(service)?.style?.spec).toEqual(CLASSED);
});

test('the opacity of a style of the web map: its classes stay', async ({ page, service, assistant }) => {
  const definition = pageOf(1);
  for (const block of definition.pages[0]?.blocks ?? []) block.layers = [];
  service.seed(ID, definition);
  await open(page);
  assistant.answers = [
    acting((layer) => [set(layer, { set: 'opacity', to: 0.5 }), set(layer, { set: 'palette', to: 'blue' })]),
  ];
  await tell(page, 'en bleu, à moitié transparent');
  await drawn(page);
  await expect(steps(page).nth(1)).toContainText(sentence(mapReasons.ownStyle('Zones')));
  await apply(page);
  await send(page);
  await expect.poll(() => layerIn(service)).toMatchObject({ opacity: 0.5, style: null });
});

test('the map changes after the request: the steps are those of the map as it is', async ({
  page,
  service,
  assistant,
}) => {
  service.seed(ID, pageOf(1));
  await open(page);
  const undone = Promise.withResolvers<void>();
  assistant.answers = [
    acting((layer) => [
      {
        ...{ do: 'filter-layer', block: 'map-1', layer, field: 'ratio' },
        test: { is: 'between', from: 10, to: 40 },
      },
    ]),
    async (turn) => {
      await undone.promise;
      return acting((layer) => [quantiles(layer)])(turn);
    },
  ];
  await tell(page, 'garde les zones de 10 à 40');
  await drawn(page);
  await expect(steps(page)).toContainText(mapNotes.unfiltered(false, false));
  await apply(page);
  await expect(preview(page)).toHaveCount(0);
  await tell(page, 'passe en 5 quantiles');
  await expect.poll(() => assistant.turns.length).toBe(2);
  // The filter goes away while the model writes. Once its proposal is shown, no key changes the page.
  await button(page, 'Annuler (Ctrl+Z)').click();
  undone.resolve();
  await drawn(page);
  await apply(page);
  await send(page);
  await expect.poll(() => layerIn(service)?.style?.spec?.method).toBe('quantile');
  expect(layerIn(service)?.filters).toEqual([]);
  expect(spreadOf(service)).toBeLessThan(0.1);
});

test('the map of the second page, in the charter: its style changes, its labels and its legend stay', async ({
  page,
  portal,
  service,
  assistant,
}, info) => {
  const colors = { ...DEFAULT_CHARTER.colors, primary: '#7a1fa2' };
  const charter: Skin = {
    ...{ id: 'charter', version: 1, name: 'Charte de l’atelier', base: 'institutional' },
    charter: { ...DEFAULT_CHARTER, colors },
  };
  const { settings } = portal;
  portal.settings = () => ({ ...settings(), skins: [charter] });
  const definition = pageOf(1);
  definition.parameters.theme = 'charter@1';
  const second = mapBlock('map-2', 0);
  const [layer] = second.layers;
  if (!layer) throw new Error('no layer');
  const labels = {
    ...{ text: { from: 'field', field: 'ratio' } as const, font: 'Noto Sans', size: 9, bold: true },
    ...{ color: '#222222', halo: null, placement: 'center' as const, once: true },
    scales: { min: null, max: null },
  };
  layer.labels = labels;
  second.decor = { legend: 'right', scaleBar: true, north: false, locator: false };
  definition.pages.push({ id: 'page-2', grid: null, blocks: [second] });
  service.seed(ID, definition);
  await open(page);
  const pages = page.getByRole('region', { name: 'Pages', exact: true }).getByRole('option');
  await pages.nth(1).click();
  await expect(page.locator('[data-map="picture"]')).toHaveCount(1, { timeout: 60_000 });
  const written = Promise.withResolvers<void>();
  assistant.answers = [
    async ({ context }) => {
      await written.promise;
      const key = context.layers?.find(({ block }) => block === 'map-2')?.key ?? '';
      return act('Voici.', [
        { do: 'set-style', block: 'map-2', layer: key, change: { set: 'method', to: 'quantile' } },
      ]);
    },
  ];
  await tell(page, 'passe en 5 quantiles');
  await expect.poll(() => assistant.turns.length).toBe(1);
  const [turn] = assistant.turns;
  expect(new Set(turn?.context.layers?.map(({ block }) => block))).toEqual(new Set(['map-2']));
  expect(turn?.context.offer.themes[0]).toEqual({ key: 'charter@1', name: charter.name });
  // Its map is closed meanwhile: the statistics need it again.
  await pages.nth(0).click();
  written.resolve();
  await expect(picture(page)).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  await info.attach('charter', { body: await page.screenshot(), contentType: 'image/png' });
  await apply(page);
  await send(page);
  const now = () => {
    const [, two] = service.find(ID).definition.pages;
    const block = two?.blocks[0];
    if (block?.type !== 'map') throw new Error('no map');
    return block;
  };
  await expect.poll(() => now().layers[0]?.style?.spec?.method).toBe('quantile');
  expect(now().decor).toEqual(second.decor);
  expect(now().layers[0]?.labels).toEqual(labels);
  expect(layerIn(service)?.style?.spec).toEqual(CLASSED);
  const { renderer } = now().layers[0]?.style ?? {};
  if (renderer?.type !== 'classBreaks') throw new Error('no classes');
  const limits = renderer.classBreakInfos.slice(0, -1).map(({ classMaxValue }) => classMaxValue);
  const theme = themeOf('charter@1', [charter]);
  if (!theme) throw new Error('no theme');
  const same = resolve(CLASSED, { kind: 'classes', limits, min: 0, max: 60 }, FACTS, theme);
  const colorsOf = (one: Renderer) =>
    one.type === 'classBreaks' ? one.classBreakInfos.map(({ symbol }) => symbol) : [];
  expect(colorsOf(renderer)).toEqual(colorsOf(same));
  expect(colorsOf(renderer)).not.toEqual(colorsOf(drawingOf(CLASSED)));
});
