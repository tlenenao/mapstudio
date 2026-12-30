// The way out of the maps: each type of style, chosen in the editor, is in the file of the real export engine what the
// page and its preview show. The print service is false, but draws the symbols that it receives.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { type BlockOf, newDefinition, newMapBlock } from '@mapstudio/core';
import type { Page } from '@playwright/test';
// @ts-expect-error: a script, without types.
import { glyphFiles } from '../../../scripts/glyphs.mjs';
import { ADDRESSES } from './arcgis/layers.ts';
import { type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, listbox } from './fixtures.ts';
import { enter, isHere, reach, withOnlyKeys } from './keyboard.ts';
import { expectNoLeak, signIn } from './portal.ts';
import {
  coloursAt,
  cut,
  differenceOf,
  fileOf,
  HALF_MM,
  legendOf,
  previewOf,
  shiftOf,
  spotsOf,
} from './printed.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ maps: Maps }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
});
test.use({
  fixedClock: false,
  // The whole page is seen at once.
  viewport: { width: 1400, height: 1500 },
  // As in map-editor.spec.ts: no graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 120_000 });
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

/** Alone, and visible: the map of the other tests hides it. */
const REPAIRS = {
  ...{ id: 'repairs', title: 'Repairs', layerType: 'ArcGISFeatureLayer' },
  ...{ url: ADDRESSES.repairs, visibility: true, opacity: 1 },
};
const RECT = { x: 20, y: 40, width: 150, height: 110 };
const pageOf = (webmap: string, rect = RECT) => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked' as const, text: 'Bilan' },
  pages: [
    {
      ...{ id: 'page-1', grid: null },
      blocks: [
        {
          ...newMapBlock(
            'nord',
            { mode: 'free', rect, rotation: 0, z: 1, slot: null, density: null },
            webmap,
          ),
          alt: 'Carte du nord',
        },
      ],
    },
  ],
});
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const picture = (page: Page) => page.locator('[data-map="picture"]');
const preview = (page: Page) => page.getByRole('dialog', { name: 'Aperçu avant impression' });
/** The block on the canvas, in its true size, with its legend and its scale bar. */
async function shownIn(page: Page): Promise<string> {
  await expect(picture(page)).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Taille réelle/ }).click();
  await page.mouse.move(0, 0);
  // Without a graphics card, a page paints thousands of dots in more seconds than a gesture may take.
  const seen = await page
    .locator('[data-block="nord"]')
    .screenshot({ animations: 'disabled', timeout: 30_000 });
  return seen.toString('base64');
}
async function pick(page: Page, label: string, option: string) {
  const field = settings(page).getByRole('combobox', { name: new RegExp(`(^| )${label}$`) });
  await field.click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}

/** All the colours of a drawing, sorted: its parts are not in the same order once the SDK has read it. */
const coloursIn = (renderer: unknown): string[] => {
  const found = new Set<string>();
  JSON.stringify(renderer, (key, value) => {
    // The SDK writes the absence of a background as a colour that nothing shows.
    if (/color$/i.test(key) && value && value[3] !== 0) found.add(JSON.stringify(value));
    return value;
  });
  return [...found].toSorted();
};
type Drawn = NonNullable<NonNullable<BlockOf<'map'>['layers'][number]['style']>['renderer']>;
/** What a legend must show of a style: its colours in their order, once where several sizes have the same, and the
 * stops of its scale of colours, from 0 to 1. */
function toldBy(style: Drawn): { swatches: number[][]; stops: { at: number; color: number[] }[] } {
  const { type, ...all } = style as unknown as {
    type: string;
    symbol: { color: number[] };
    uniqueValueInfos: { symbol: { color: number[] } }[];
    classBreakInfos: { symbol: { color: number[]; outline: { color: number[] } } }[];
    defaultSymbol?: { color: number[] };
    attributes: { color: number[] }[];
    colorStops: { ratio: number; color: number[] }[];
    visualVariables?: { type: string; stops: { value: number; color: number[] }[] }[];
  };
  const none = all.defaultSymbol ? [all.defaultSymbol.color] : [];
  if (type === 'simple') return { swatches: [all.symbol.color], stops: [] };
  if (type === 'dotDensity') return { swatches: all.attributes.map(({ color }) => color), stops: [] };
  if (type === 'heatmap')
    return { swatches: [], stops: all.colorStops.map(({ ratio, color }) => ({ at: ratio, color })) };
  if (type === 'uniqueValue')
    return { swatches: [...all.uniqueValueInfos.map(({ symbol }) => symbol.color), ...none], stops: [] };
  const variables = all.visualVariables ?? [];
  const isSized = variables.some((one) => one.type === 'sizeInfo');
  const scale = variables.find((one) => one.type === 'colorInfo')?.stops ?? [];
  const [first, last] = [scale[0]?.value ?? 0, scale.at(-1)?.value ?? 1];
  const classes = all.classBreakInfos.map(({ symbol }) =>
    // Where the colour says something else, the sizes have that of the edge.
    scale.length > 0 ? symbol.outline.color : symbol.color,
  );
  return {
    swatches: [...(isSized || scale.length === 0 ? classes : []), ...none],
    stops: scale.map(({ value, color }) => ({ at: (value - first) / (last - first), color })),
  };
}
const onPaper = ([red = 0, green = 0, blue = 0, alpha = 255]: number[]) =>
  [red, green, blue].map((part) => Math.round((part * alpha + 255 * (255 - alpha)) / 255));
/** The legend on the page, in its true size, and in the file. `rect`: of its block. */
async function expectLegend(
  page: Page,
  engine: Page,
  id: string,
  style: Drawn,
  file: string,
  rect: typeof RECT,
) {
  const { swatches, ramp } = await legendOf(page, id);
  const told = toldBy(style);
  const block = page.locator(`[data-block="${id}-decor"]`);
  const pictures = {
    screen: (await block.screenshot({ animations: 'disabled' })).toString('base64'),
    file: await cut(engine, file, rect),
  };
  for (const [where, picture] of Object.entries(pictures)) {
    const seen = await coloursAt(engine, picture, swatches);
    const once = seen.filter((color, i) => `${color}` !== `${seen[i - 1]}`);
    expect(once, `the legend, ${where}`).toEqual(told.swatches.map(onPaper));
    const steps = await coloursAt(engine, picture, ramp);
    expect(steps.length > 0).toBe(told.stops.length > 0);
    for (const { at, color } of told.stops)
      for (const [part, value] of onPaper(color).entries()) {
        const step = steps[Math.round(at * (steps.length - 1))] ?? [];
        expect(Math.abs((step[part] ?? 999) - value), `the scale at ${at}, ${where}`).toBeLessThan(5);
      }
  }
}

/** What the last print draws under the layers of the map. */
function backgroundOf({ prints }: Maps) {
  const { baseMap, operationalLayers = [] } = prints.at(-1)?.webMap ?? {};
  const own = operationalLayers.filter(({ id }) => !['zones', 'repairs'].includes(`${id}`));
  return [...(baseMap?.baseMapLayers ?? []), ...own];
}
const PIXELS = 0.02;
// Of the mean colour of a square of 5 mm.
const INK = 0.15;
/** `random`: its marks are drawn at random, or as an image. Only their ink can be compared. `rect`: of its map. */
const TYPES = [
  { type: 'single', name: 'Symbole unique' },
  { type: 'categories', name: 'Catégories', field: 'Size' },
  { type: 'classes', name: 'Classes de couleurs', field: 'Repairs per 100 bicycles' },
  { type: 'gradient', name: 'Dégradé de couleurs', field: 'Repairs per 100 bicycles' },
  { type: 'size', name: 'Symboles proportionnels' },
  { type: 'color-size', name: 'Taille et couleur' },
  // Smaller: a picture of thousands of points takes a machine without a graphics card seconds to paint.
  {
    type: 'dot-density',
    name: 'Densité de points',
    field: 'Workshops',
    random: true,
    rect: { ...RECT, width: 75, height: 55 },
  },
  { type: 'heatmap', name: 'Carte de chaleur', layer: 'Repairs', field: 'Parts', random: true },
];
for (const { type, name, layer = 'Zones', field = 'Repairs', random = false, rect = RECT } of TYPES)
  test(`${type}: the exported map is the one of the page`, async ({ page, context, service, maps }, info) => {
    const webmap =
      layer === 'Zones' ? WEBMAPS.simple : maps.addWebMap('Points', { operationalLayers: [REPAIRS] });
    service.seed(ID, pageOf(webmap, rect));
    await page.goto(`/e/${ID}`);
    await signIn(page);
    const before = await shownIn(page);
    await page.getByRole('button', { name: 'Bloc Carte du nord', exact: true }).click();
    await expect(settings(page).getByRole('combobox', { name: /(^| )Couche$/ })).toBeVisible({
      timeout: 60_000,
    });
    if (layer !== 'Zones') await pick(page, 'Couche', layer);
    await pick(page, 'Champ à montrer', field);
    // The number of the advanced settings may end the name of their button.
    await settings(page)
      .getByRole('button', { name: /^(?!Avancé).* 1$/ })
      .first()
      .click();
    const styleOf = () => {
      const map = service.find(ID).definition.pages[0]?.blocks[0] as BlockOf<'map'>;
      return map.layers.find(({ key }) => key === layer.toLowerCase())?.style;
    };
    const kept = () =>
      expect.poll(async () => {
        await page.evaluate(() => void dispatchEvent(new Event('online')));
        return styleOf()?.spec?.type;
      });
    await kept().toBeTruthy();
    if (styleOf()?.spec?.type !== type) await pick(page, 'Type', name);
    await kept().toBe(type);
    // The map chosen last stays live. Opened again, the page shows what the service kept, as a picture.
    await page.reload();
    const screen = await shownIn(page);

    await page.getByRole('button', { name: 'Aperçu…', exact: true }).click();
    await expect(preview(page).locator('[data-print="printed"]')).toBeVisible({ timeout: 30_000 });
    const seen = (await previewOf(page)).toString('base64');
    await page.keyboard.press('Escape');
    const engine = await context.newPage();
    const { pdf, drawn } = await fileOf(page, engine);
    const file = drawn.toString('base64');
    // What is printed is what was kept. The SDK adds what it takes for granted.
    const printed = maps.prints.at(-1)?.webMap.operationalLayers.find(({ id }) => id === layer.toLowerCase());
    const style = styleOf()?.renderer;
    expect(coloursIn(style).length).toBeGreaterThan(0);
    expect(coloursIn(printed?.layerDefinition?.drawingInfo?.renderer)).toEqual(coloursIn(style));
    expect(printed?.layerDefinition?.drawingInfo?.renderer).toMatchObject({ type: style?.type });
    expect(backgroundOf(maps)).not.toEqual([]);
    const map = await cut(engine, file, rect);
    const place = { preview: await shiftOf(engine, seen, file), screen: await shiftOf(engine, screen, map) };
    const differs = {
      preview: await differenceOf(engine, await cut(engine, seen, rect), map),
      screen: await differenceOf(engine, screen, map),
      before: await differenceOf(engine, before, map),
    };
    if (style) await expectLegend(page, engine, 'nord', style, file, rect);
    await info.attach('measures', {
      body: JSON.stringify({ place, differs }),
      contentType: 'application/json',
    });
    for (const [title, body, contentType] of [
      ['file.pdf', Buffer.from(pdf), 'application/pdf'],
      ['file.png', drawn, 'image/png'],
      ['preview.png', Buffer.from(seen, 'base64'), 'image/png'],
      ['screen.png', Buffer.from(screen, 'base64'), 'image/png'],
    ] as const)
      await info.attach(title, { body, contentType });
    // The false service draws a heatmap in squares of 2 pixels: its place against the screen says nothing. The seven
    // others say where the frame is.
    for (const { x, y } of type === 'heatmap' ? [place.preview] : Object.values(place)) {
      expect(Math.abs(x)).toBeLessThan(HALF_MM);
      expect(Math.abs(y)).toBeLessThan(HALF_MM);
    }
    const [measure, limit] = random ? (['ink', INK] as const) : (['pixels', PIXELS] as const);
    expect(differs.preview[measure]).toBeLessThan(limit);
    expect(differs.screen[measure]).toBeLessThan(limit);
    if (style?.type === 'dotDensity') {
      const [color = []] = style.attributes.map(({ color }) => color);
      const [dots, inPreview, inFile] = [
        await spotsOf(engine, screen, color),
        await spotsOf(engine, await cut(engine, seen, rect), color),
        await spotsOf(engine, map, color),
      ];
      expect(dots).toBeGreaterThan(100);
      // Two dots that touch count for one, and not at the same places.
      for (const many of [inPreview, inFile]) expect(Math.abs(many / dots - 1)).toBeLessThan(0.15);
    }
    // The same measure, of the map before its style.
    expect(differs.before[measure]).toBeGreaterThan(limit);
  });

const FONT = 'Example Sans';
test('from an empty page to the file with the keyboard: map, style, limit, label, background, legend, preview', async ({
  page,
  context,
  portal,
  service,
  maps,
}, info) => {
  portal.settings = () => ({
    maps: { printUrl: null, basemap: null, labelFonts: [FONT], freeColors: true },
  });
  const maker = await context.newPage();
  const font = createRequire(import.meta.url).resolve(
    '@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff',
  );
  const { files } = await glyphFiles(maker, readFileSync(font), FONT);
  await maker.close();
  await context.route('**/glyphs/**', (route) => {
    const bytes = files.get(decodeURIComponent(route.request().url()).split(/[/.]/).at(-2));
    return route.fulfill(bytes ? { body: Buffer.from(bytes) } : { status: 404, body: '' });
  });
  service.seed(ID, { ...newDefinition('page-1'), title: { mode: 'locked', text: 'Bilan' } });
  const map = () =>
    service
      .find(ID)
      .definition.pages[0]?.blocks.find((block): block is BlockOf<'map'> => block.type === 'map');
  const layer = () => map()?.layers.find(({ key }) => key === 'zones');
  const limitsIn = (renderer: unknown) =>
    ((renderer ?? {}) as { classBreakInfos?: { classMaxValue: number }[] }).classBreakInfos?.map(
      ({ classMaxValue }) => classMaxValue,
    ) ?? [];
  const limits = () => limitsIn(layer()?.style?.renderer);
  const kept = <T>(read: () => T) =>
    expect.poll(
      async () => {
        await page.evaluate(() => void dispatchEvent(new Event('online')));
        return read();
      },
      { timeout: 20_000 },
    );
  const button = (name: string | RegExp) => settings(page).getByRole('button', { name, exact: true });
  const summary = (name: string) => settings(page).locator('summary', { hasText: name });
  /** The arrows open the list, then go from one option to the next. */
  const select = async (label: string, option: string) => {
    const field = settings(page).getByRole('combobox', { name: new RegExp(`(^| )${label}$`) });
    await reach(page, field);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Home');
    const wanted = field.getByRole('option', { name: option });
    for (let i = 0; i < 20 && !(await isHere(wanted)); i++) await page.keyboard.press('ArrowDown');
    await expect(wanted).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field).toBeFocused();
  };
  const times: Record<string, number> = {};
  const timed = async (name: string, body: () => Promise<unknown>) => {
    const start = performance.now();
    await body();
    times[name] = Math.round(performance.now() - start);
  };

  await withOnlyKeys(page, async () => {
    await page.goto(`/e/${ID}`);
    await enter(page, page.getByRole('button', { name: 'Se connecter' }));
    await enter(
      page,
      page.getByRole('toolbar', { name: 'Insérer' }).getByRole('button', { name: 'Carte', exact: true }),
    );
    await reach(page, page.getByRole('button', { name: /^Synthetic map: simple/ }));
    await timed('first map', async () => {
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 60_000 });
    });

    await select('Champ à montrer', 'Repairs per 100 bicycles');
    await reach(page, button('Classes de couleurs 1'));
    await timed('style', async () => {
      await page.keyboard.press('Enter');
      await kept(() => layer()?.style?.spec?.type).toBe('classes');
    });
    const before = limits();
    await reach(page, settings(page).getByRole('slider', { name: 'Limite 1' }));
    await page.keyboard.press('ArrowRight');
    await kept(limits).not.toEqual(before);
    expect(limits().slice(1)).toEqual(before.slice(1));

    await select('Légende', 'À droite');
    await kept(() => map()?.decor.legend).toBe('right');
    await enter(page, summary('Fond de carte'));
    await enter(page, button('Aucun fond'));
    await kept(() => map()?.basemap.source).toEqual({ from: 'none' });
    await enter(page, summary('Réglages avancés'));
    await enter(page, summary('Étiquettes'));
    await enter(page, button(/^Étiqueter avec/));
    await kept(() => layer()?.labels).toMatchObject({ font: FONT });

    await enter(page, page.getByRole('button', { name: 'Aperçu…', exact: true }));
    await timed('preview', () =>
      expect(preview(page).locator('[data-print="printed"]')).toBeVisible({ timeout: 30_000 }),
    );
    await page.keyboard.press('Escape');
    await enter(page, page.getByRole('button', { name: 'Exporter…', exact: true }));
    const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
    await page.route('**/api/definitions/*/exports', (route) =>
      route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
    );
    await reach(page, dialog.getByRole('button', { name: 'Exporter', exact: true }));
    const file = page.waitForEvent('download', { timeout: 60_000 });
    await timed('export', async () => {
      await page.keyboard.press('Enter');
      await file;
    });
  });
  // What was asked for with the keys is in the print, and in the file.
  const { webMap } = maps.prints.at(-1) ?? {};
  const printed = webMap?.operationalLayers.find(({ id }) => id === 'zones');
  expect(JSON.stringify(printed)).toContain(FONT);
  expect(limits()).toHaveLength(5);
  expect(limitsIn(printed?.layerDefinition?.drawingInfo?.renderer)).toEqual(limits());
  expect(backgroundOf(maps)).toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Taille réelle/ }).click();
  const engine = await context.newPage();
  const { drawn, document } = await fileOf(page, engine);
  await page.keyboard.press('Escape');
  const decor = document.pages[0]?.blocks.find(({ id }) => id === `${map()?.id}-decor`);
  const style = layer()?.style?.renderer;
  if (!decor || !style) throw new Error('no legend');
  expect(JSON.stringify(decor.content)).toContain(`moins de ${limits()[0]?.toLocaleString('fr')}`);
  await expectLegend(page, engine, `${map()?.id}`, style, drawn.toString('base64'), decor.rect);
  await info.attach('milliseconds', { body: JSON.stringify(times), contentType: 'application/json' });
});
