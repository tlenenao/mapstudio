// The labels, the symbols one by one and the JSON of a layer, against the fake services.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  type BlockOf,
  type Indicator,
  type Label,
  type LayerPolicy,
  type LayerSetting,
  type MapSymbol,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
} from '@mapstudio/core';
import { WAIT_TIME } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
// @ts-expect-error: a script, without types.
import { glyphFiles } from '../../../scripts/glyphs.mjs';
import { layerAt } from './arcgis/layers.ts';
import { ADDRESSES, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const FONT = 'Example Sans';
const SENTENCE = 'Atelier de l’Œuvre, 12 €';
const WEIGHTS = { regular: 400, bold: 700 };
type Glyphs = ReadonlyMap<string, Uint8Array>;
const test = served.extend<{ maps: Maps; asked: string[] }, { glyphs: Glyphs }>({
  // Made as those of a deployment are, from a font that is already here.
  glyphs: [
    async ({ browser }, use) => {
      const files = new Map<string, Uint8Array>();
      const { resolve } = createRequire(import.meta.url);
      for (const [name, weight] of Object.entries(WEIGHTS)) {
        const page = await browser.newPage();
        const font = resolve(`@fontsource/source-sans-3/files/source-sans-3-latin-${weight}-normal.woff`);
        const made: { files: Glyphs } = await glyphFiles(page, readFileSync(font), FONT);
        for (const [range, bytes] of made.files) files.set(`example-sans-${name}/${range}.pbf`, bytes);
        await page.close();
      }
      await use(files);
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
  /** The files of the fonts that the map asked for. */
  asked: [
    async ({ context, maps, glyphs }, use) => {
      const asked: string[] = [];
      await context.route('**/glyphs/**', (route) => {
        const file = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/glyphs\//, ''));
        asked.push(file);
        const bytes = maps.fail.has('glyphs') ? undefined : glyphs.get(file);
        return route.fulfill(bytes ? { status: 200, body: Buffer.from(bytes) } : { status: 404, body: '' });
      });
      await use(asked);
    },
    { auto: true },
  ],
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
test.describe.configure({ timeout: 120_000 });
const FREE = { printUrl: null, basemap: null, labelFonts: [FONT], freeColors: true };
const hosts = new Set<string>();
test.beforeEach(({ portal, context }) => {
  portal.settings = () => ({ maps: FREE });
  hosts.clear();
  context.on('request', (request) => void hosts.add(new URL(request.url()).hostname));
});
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
  // Nobody else is asked for anything: neither for a font, nor for a picture.
  expect([...hosts].filter((host) => host && !['127.0.0.1', 'portal.example'].includes(host))).toEqual([]);
});

type Service = Parameters<Parameters<typeof test>[2]>[0]['service'];
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const button = (page: Page, name: string | RegExp) =>
  settings(page).getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => settings(page).getByRole('textbox', { name, exact: true });
const select = (page: Page, label: string) =>
  settings(page).getByRole('combobox', { name: new RegExp(`(^| )${label}$`) });
async function pick(page: Page, label: string, option: string) {
  await select(page, label).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
async function write(page: Page, name: string, text: string) {
  await field(page, name).fill(text);
  await field(page, name).press('Enter');
}
const unfold = async (page: Page, ...names: string[]) => {
  for (const name of names) await settings(page).locator('summary', { hasText: name }).click();
};
const settingOf = (service: Service, key = 'zones') =>
  service.definitions
    .get(ID)
    ?.definition.pages[0]?.blocks.find((block): block is BlockOf<'map'> => block.type === 'map')
    ?.layers.find((layer) => layer.key === key) ?? null;
/** What the service keeps, once the page has sent what waits. */
const poll = <T>(page: Page, read: () => T) =>
  expect.poll(async () => {
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    return read();
  });
const pageOf = (webmap: string, layers: LayerSetting[] = []) => ({
  ...newDefinition('page-1'),
  pages: [
    {
      id: 'page-1',
      grid: null,
      blocks: [
        {
          ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, webmap),
          ...{ alt: 'Zones', layers },
        } as BlockOf<'map'>,
      ],
    },
  ],
});
/** The page with this map, selected and live, and its panel ready. */
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  const frame = page.getByRole('button', { name: 'Bloc Zones', exact: true });
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await frame.click();
  await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(select(page, 'Couche')).toBeVisible({ timeout: 30_000 });
  await unfold(page, 'Réglages avancés');
}
const LABEL: Label = {
  ...{ text: { from: 'field', field: 'name' }, font: FONT, bold: true, size: 12, color: '#102030' },
  ...{ halo: { color: '#ffffff', width: 1 }, placement: 'auto', once: true },
  scales: { min: null, max: null },
};
const labelled = (changes: Partial<Label> = {}) => [
  { ...neutralLayer('zones', ADDRESSES.zones), labels: { ...LABEL, ...changes } },
];
const FILL = { type: 'esriSFS', style: 'esriSFSSolid', color: [214, 40, 40, 255] } satisfies MapSymbol;
const CLASSES: Renderer = {
  ...{ type: 'classBreaks', field: 'ratio', minValue: 0 },
  classBreakInfos: [
    { classMaxValue: 30, label: 'Few', symbol: FILL },
    { classMaxValue: 60, label: 'Many', symbol: FILL },
  ],
};
const classed = (renderer = CLASSES) => [
  {
    ...neutralLayer('zones', ADDRESSES.zones),
    style: {
      ...{ from: null, renderer, edited: false },
      spec: { ...neutralSpec('classes'), field: 'ratio', classes: 2, breaks: 'fixed' as const },
    },
  },
];
const policy = (changes: Partial<LayerPolicy>): LayerPolicy => ({
  ...{ id: 'zones', version: 1, layer: ADDRESSES.zones, types: null, palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: true, showsProtected: [], ...changes },
});

for (const [shape, address] of [
  ['points', ADDRESSES.workshops],
  ['lines', ADDRESSES.rounds],
  ['polygons', ADDRESSES.zones],
] as const)
  test(`labels on ${shape} in one click, with the letters of the font`, async ({
    page,
    service,
    maps,
    asked,
  }) => {
    const from = layerAt(address);
    const url = maps.addLayer({
      ...from,
      name: 'Zones',
      features: from.features.slice(0, 60).map((feature, i) => ({
        ...feature,
        attributes: { ...feature.attributes, name: i % 6 === 0 ? SENTENCE : null },
      })),
    });
    const layer = { id: 'zones', title: 'Zones', url, layerType: 'ArcGISFeatureLayer', visibility: true };
    service.seed(ID, pageOf(maps.addWebMap('Labels', { operationalLayers: [{ ...layer, opacity: 1 }] })));
    await open(page);
    const map = page.locator('[data-map]');
    const before = await map.screenshot();
    await unfold(page, 'Étiquettes');
    expect(asked).toEqual([]);
    await button(page, 'Étiqueter avec « Name »').click();
    await poll(page, () => settingOf(service)?.labels).toMatchObject({
      ...{ text: { from: 'field', field: 'name' }, font: FONT, once: true },
    });
    // The latin letters, then the Œ, then the ’ and the €.
    await expect
      .poll(() => [...new Set(asked)].toSorted(), { timeout: 20_000 })
      .toEqual(['0-255', '256-511', '8192-8447'].map((range) => `example-sans-regular/${range}.pbf`));
    await expect.poll(async () => (await map.screenshot()).equals(before)).toBe(false);
    await write(page, 'Taille sur le papier (points)', '14');
    await poll(page, () => settingOf(service)?.labels).toMatchObject({ size: 14 });
    await expect(settings(page).getByRole('alert')).toHaveCount(0);
    await expectAccessible(page);
    // Larger on the screen, the map still fills its block: the background, over the features, up to the left edge.
    await page.getByRole('button', { name: /^Taille réelle/ }).click();
    await expect.poll(() => isWarmAtTheEdge(page, map), { timeout: 20_000 }).toBe(true);
    const undo = page.getByRole('button', { name: 'Annuler (Ctrl+Z)' });
    await undo.click();
    await undo.click();
    await poll(page, () => settingOf(service)).toBeNull();
  });

test('a font whose files are missing is told, and the map stays', async ({ page, service, maps }) => {
  maps.fail.add('glyphs');
  service.seed(ID, pageOf(WEBMAPS.simple, labelled()));
  await open(page);
  await unfold(page, 'Étiquettes');
  await expect(settings(page).getByRole('alert')).toContainText('Les fichiers de la police Example Sans', {
    timeout: 20_000,
  });
  await expect(page.locator('[data-map="live"]')).toHaveCount(1);
});

test('a formula is tried on a feature before it is kept', async ({ page, service }) => {
  service.seed(ID, pageOf(WEBMAPS.simple, labelled()));
  await open(page);
  await unfold(page, 'Étiquettes');
  await pick(page, 'Texte de l’étiquette', 'Une formule');
  const says = settings(page);
  const text = () => {
    const labels = settingOf(service)?.labels;
    return labels && labels !== 'none' ? labels.text : null;
  };
  const good = '$feature.name + " : " + Text($feature.repairs) + " €"';
  await write(page, 'Formule Arcade', good);
  await expect(says).toContainText(/Exemple : Zone 1 : \d+ €/, { timeout: 20_000 });
  await poll(page, text).toEqual({ from: 'arcade', expression: good });
  for (const [wrong, why] of [
    ['$feature.name +', 'ou pas finie'],
    ['$feature.nothing', 'ne marche pas'],
    ['Count(FeatureSetByPortalItem(Portal("https://elsewhere.example"), "0"))', 'n’est pas permise'],
    ['Text($view.scale)', 'n’est pas permise'],
    // It would freeze the page.
    ['while (true) { }', 'n’est pas permise'],
  ] as const) {
    await write(page, 'Formule Arcade', wrong);
    await expect(says, wrong).toContainText(why, { timeout: 20_000 });
  }
  await poll(page, text).toEqual({ from: 'arcade', expression: good });
  await expectAccessible(page);
});

test('too many labels: says so, and offers what to do', async ({ page, service, maps }) => {
  const url = maps.addLayer({ ...layerAt(ADDRESSES.repairs), name: 'Repairs' });
  const layer = { id: 'zones', title: 'Zones', url, layerType: 'ArcGISFeatureLayer', visibility: true };
  const many = maps.addWebMap('Many', { operationalLayers: [{ ...layer, opacity: 1 }] });
  const labels: Label = { ...LABEL, text: { from: 'field', field: 'outcome' }, once: false };
  service.seed(ID, pageOf(many, [{ ...neutralLayer('zones', url), labels }]));
  await open(page);
  await unfold(page, 'Étiquettes');
  await expect(settings(page)).toContainText('Trop d’étiquettes', { timeout: 20_000 });
  // For lines only: a point has one at most.
  await expect(button(page, 'Une par entité')).toHaveCount(0);
  await button(page, /^Les montrer jusqu’à 1 : .*, donc plus à cette échelle$/).click();
  await poll(page, () => settingOf(service)?.labels).toMatchObject({ scales: { max: expect.any(Number) } });
  // They are all gone from this map: it is said, with the way back under the same key.
  await expect(settings(page)).toContainText('Aucune étiquette n’est écrite ici');
  await expect(button(page, 'Les montrer à toutes les échelles')).toBeFocused();
  await page.keyboard.press('Enter');
  await poll(page, () => settingOf(service)?.labels).toMatchObject({ scales: { min: null, max: null } });
  await expect(settings(page)).toContainText('Trop d’étiquettes');
});

test('without a font, the section says why it has no labels', async ({ page, service, portal }) => {
  portal.settings = () => ({ maps: { ...FREE, labelFonts: [] } });
  service.seed(ID, pageOf(WEBMAPS.simple));
  await open(page);
  await unfold(page, 'Étiquettes');
  await expect(settings(page)).toContainText('Aucune police n’est installée');
  await expect(button(page, /^Étiqueter/)).toHaveCount(0);
});

test('a font that is gone, a policy, a charter: what cannot be done is said', async ({
  page,
  service,
  portal,
}) => {
  portal.settings = () => ({
    maps: { ...FREE, freeColors: false },
    policies: [policy({ labelFields: ['name'], expert: false })],
  });
  service.seed(ID, pageOf(WEBMAPS.simple, labelled({ font: 'Old Sans' })));
  await open(page);
  await unfold(page, 'Étiquettes', 'Rendu', 'JSON (expert)');
  await expect(settings(page)).toContainText('l’export est bloqué');
  await expect(settings(page)).toContainText('Écrire un rendu à la main n’est pas permis');
  await select(page, 'Texte de l’étiquette').click();
  await expect(listbox(page).getByRole('option')).toHaveText(['Name']);
  await page.keyboard.press('Escape');
  await pick(page, 'Police', FONT);
  await settings(page)
    .getByRole('group', { name: 'Couleur du texte' })
    .getByRole('radio', { name: 'Couleur 3 de la charte' })
    .check();
  await poll(page, () => settingOf(service)?.labels).toMatchObject({ font: FONT });
  await poll(page, () => settingOf(service)?.labels).not.toMatchObject({ color: LABEL.color });
  await expectAccessible(page);
});

test('the symbol of one class changes, and the settings of the style stay', async ({ page, service }) => {
  service.seed(ID, pageOf(WEBMAPS.simple, classed()));
  await open(page);
  const map = page.locator('[data-map]');
  const before = await map.screenshot();
  await unfold(page, 'Rendu');
  await pick(page, 'Symbole', 'Many');
  await settings(page).getByLabel('Couleur du symbole').fill('#0000ff');
  await write(page, 'Transparence du symbole (%)', '20');
  await settings(page).getByRole('checkbox', { name: 'Contour du symbole' }).check();
  await poll(page, () => settingOf(service)?.style).toMatchObject({
    ...{ edited: true, spec: { type: 'classes', field: 'ratio' } },
    renderer: {
      classBreakInfos: [
        { label: 'Few', symbol: FILL },
        { label: 'Many', symbol: { color: [0, 0, 255, 204], outline: { width: 0.5 } } },
      ],
    },
  });
  await expect(settings(page)).toContainText('Des symboles ont été retouchés à la main');
  await expect.poll(async () => (await map.screenshot()).equals(before)).toBe(false);
  await expectAccessible(page);
  await pick(page, 'Nombre de classes', '3 classes');
  await poll(page, () => settingOf(service)?.style).toMatchObject({ edited: false, spec: { classes: 3 } });
});

test('a JSON is applied by its button, and refused with the place of its error', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(WEBMAPS.simple, classed()));
  await open(page);
  await unfold(page, 'Rendu', 'JSON (expert)');
  const area = field(page, 'Rendu de la couche, en JSON');
  await expect(area).toHaveValue(/"classBreaks"/);
  const apply = button(page, 'Appliquer');
  const simple = { type: 'simple', symbol: { ...FILL, color: [20, 90, 200, 255] } };
  for (const [json, why] of [
    [{ ...simple, symbol: { ...simple.symbol, glow: 1 } }, 'symbol.glow : propriété inconnue.'],
    [
      { ...simple, authoringInfo: { type: 'univariateColorSize', univariateTheme: 'above-and-below' } },
      'le thème « above-and-below »',
    ],
    [{ ...simple, note: 'x'.repeat(2_000_000) }, 'trop long'],
    [{ ...CLASSES, field: 'gone' }, 'field : la couche n’a pas de champ « gone »'],
  ] as const) {
    await area.fill(JSON.stringify(json));
    await apply.click();
    await expect(settings(page).getByRole('alert').filter({ hasText: why })).toBeVisible();
  }
  await expectAccessible(page);
  await area.fill(JSON.stringify({ drawingInfo: { renderer: simple, transparency: 60 } }));
  expect(settingOf(service)?.style?.spec).not.toBeNull();
  await apply.click();
  await expect(settings(page)).toContainText('sans ce qui n’en fait pas partie : transparency.');
  await poll(page, () => settingOf(service)?.style).toEqual({
    ...{ from: null, spec: null, renderer: simple, edited: false },
  });
  // The simple settings are gone. A suggestion brings them back.
  await expect(settings(page)).toContainText('Une suggestion le remplace');
  await button(page, /^Symbole unique/)
    .first()
    .click();
  await poll(page, () => settingOf(service)?.style?.spec).toMatchObject({ type: 'single' });
  // A refusal goes with its text.
  await area.fill('{');
  await apply.click();
  await expect(area).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: /^Annuler/ }).click();
  await expect(area).toHaveValue(JSON.stringify(simple, null, 2));
  await expect(area).toHaveAttribute('aria-invalid', 'false');
});

test('nothing of it opens on a protected layer', async ({ page, service, portal }) => {
  const hidden: Indicator = {
    ...{ ...WAIT_TIME, id: 'hidden', disclosureThreshold: 5 },
    source: { layerUrl: ADDRESSES.zones, label: 'Zones' },
  };
  portal.settings = () => ({ maps: FREE, indicators: [hidden] });
  service.seed(ID, pageOf(WEBMAPS.simple, labelled()));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  const frame = page.getByRole('button', { name: 'Bloc Zones', exact: true });
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await frame.click();
  await expect(settings(page)).toContainText('masque les petits nombres', { timeout: 30_000 });
  for (const name of ['Étiquettes', 'Rendu', 'JSON (expert)'])
    await expect(settings(page).locator('summary', { hasText: name })).toHaveCount(0);
});

/** The background of the web map is of a warm grey, and the frame around it of a cold one. */
async function isWarmAtTheEdge(page: Page, map: Locator) {
  // The map is higher than the window: only what is between the bars is a map.
  const [box, desk] = await Promise.all([
    map.boundingBox(),
    page.getByRole('region', { name: 'Page', exact: true }).boundingBox(),
  ]);
  if (!box || !desk) return false;
  const y = Math.max(box.y, desk.y);
  const height = Math.min(box.y + box.height, desk.y + desk.height) - y;
  // Some of it is under a feature.
  const clip = { x: box.x + 6, y, width: 1, height };
  return isWarm(page, (await page.screenshot({ clip })).toString('base64'));
}
const isWarm = (page: Page, image: string) =>
  page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const pen = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    pen?.drawImage(picture, 0, 0);
    const { data: pixels = [] } = pen?.getImageData(0, 0, 1, picture.height) ?? {};
    return Array.from({ length: picture.height }, (_, i) => i * 4).some(
      (at) => (pixels[at] ?? 0) > (pixels[at + 2] ?? 0),
    );
  }, image);
/** The height of what has this colour, in pixels. */
const heightOf = (page: Page, image: string) =>
  page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const pen = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    pen?.drawImage(picture, 0, 0);
    const pixels = pen?.getImageData(0, 0, picture.width, picture.height).data ?? [];
    const rows = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4)
      if ((pixels[i] ?? 0) > 200 && (pixels[i + 1] ?? 255) < 90 && (pixels[i + 2] ?? 0) > 200)
        rows.add(Math.floor(i / 4 / picture.width));
    return Math.max(...rows) - Math.min(...rows) + 1;
  }, image);
test('a label keeps its size against the map, at any zoom of the page', async ({
  page,
  context,
  portal,
  maps,
}) => {
  await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
  const [x = 0, y = 0] = CENTER;
  const from = layerAt(ADDRESSES.workshops);
  const [one] = from.features;
  const features = [{ attributes: { ...one?.attributes, name: 'HHHHH' }, geometry: { x, y } }];
  const url = maps.addLayer({ ...from, name: 'One', features });
  const layer = { id: 'one', title: 'One', url, layerType: 'ArcGISFeatureLayer', visibility: true };
  const webmap = maps.addWebMap('One', { operationalLayers: [{ ...layer, opacity: 1 }] });
  const labels: Label = { ...LABEL, size: 30, color: '#ff00ff', halo: null };
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/tests/pages/map-view.html');
  await page.waitForFunction(() => 'view' in window);
  const heights: number[] = [];
  for (const element of [0.5, 1, 2]) {
    await page.evaluate(
      async ([element, state]) => {
        const { view } = window as unknown as {
          view: Record<string, (...args: unknown[]) => Promise<unknown>>;
        };
        view.frame?.(90, 60, { element });
        if (element === 0.5) {
          await view.signIn?.();
          await view.start?.();
          await view.open?.(state);
        } else await view.update?.(state);
      },
      [
        element,
        {
          ...{ webmap, rotation: 0, wkid: null, widthMm: 90, where: {} },
          extent: { x, y, wkid: 3857, scale: 400_000 },
          basemap: { source: { from: 'none' }, opacity: 1, grey: false },
          layers: [{ ...neutralLayer('one', url), labels }],
        },
      ] as const,
    );
    const shot = await page.locator('#map').screenshot();
    heights.push((await heightOf(page, shot.toString('base64'))) / element);
  }
  const [half = 0, whole = 0, double = 0] = heights;
  // The letters of 30 points: some 26 pixels high, at one pixel or two.
  expect(whole).toBeGreaterThan(18);
  expect(Math.abs(half - whole), `${heights}`).toBeLessThanOrEqual(4);
  expect(Math.abs(double - whole), `${heights}`).toBeLessThanOrEqual(2);
});
