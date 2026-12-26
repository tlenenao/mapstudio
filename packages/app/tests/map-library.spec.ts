// The library of styles, in the panel of a map: to keep a style, to take one, and to export it.
import { readFileSync } from 'node:fs';
import {
  type BlockOf,
  type LayerPolicy,
  type MapStyle,
  mapStyleSchema,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
  rendererSchema,
  type StyleList,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { ADDRESSES, GROUPS, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
type Library = { styles: StyleList['items']; retired: string[]; asked: number };
const test = served.extend<{ maps: Maps; library: Library }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
  // The routes of the service, in memory: the last version of each style.
  library: [
    async ({ context, portal }, use) => {
      const library: Library = { styles: [], retired: [], asked: 0 };
      await context.route('**/api/styles**', async (route) => {
        const request = route.request();
        const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
        if (!portal.oauth.accessTokens.has(token))
          return route.fulfill({ status: 401, json: { error: 'unauthenticated' } });
        library.asked++;
        const { pathname, searchParams } = new URL(request.url());
        if (request.method() === 'GET') {
          const layer = searchParams.get('layer');
          return route.fulfill({
            json: { items: library.styles.filter(({ style }) => style.layer === layer) },
          });
        }
        const body = request.postDataJSON();
        const id = pathname.endsWith('/retire') ? pathname.split('/').at(-2) : body.content.id;
        const last = library.styles.find((one) => one.style.id === id)?.style.version;
        const base = pathname.endsWith('/retire') ? body.base : body.base?.version;
        // The service never gives a retired id again.
        if (last !== base || library.retired.includes(id))
          return route.fulfill({ status: 409, json: { error: 'conflict', revision: last } });
        library.styles = library.styles.filter((one) => one.style.id !== id);
        if (!pathname.endsWith('/retire'))
          library.styles.unshift({ style: mapStyleSchema.parse(body.content), mine: true, owner: 'demo' });
        return route.fulfill({ json: { version: (base ?? 0) + 1 } });
      });
      await use(library);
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
test.beforeEach(({ portal }) => {
  portal.settings = () => ({ indicators: [] });
});
test.afterEach(async ({ page, portal }) => {
  await expectNoLeak(page, portal);
});

const specOfClasses = { ...neutralSpec('classes'), field: 'ratio', breaks: 'fixed' as const };
const spec = specOfClasses;
const drawing = (red: number): Renderer => ({
  ...{ type: 'classBreaks', field: 'ratio', minValue: 0 },
  classBreakInfos: [30, 60].map((classMaxValue) => ({
    ...{ classMaxValue, label: `${classMaxValue}` },
    symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [red, 40, 40, 255] },
  })),
});
const styleOf = (changes: Partial<MapStyle> = {}): MapStyle => ({
  ...{ id: 'red', version: 1, name: 'Rouge', layer: ADDRESSES.zones, spec, renderer: drawing(214) },
  ...{ edited: false, labels: null, groups: [], ...changes },
});
const mapWith = (style: NonNullable<BlockOf<'map'>['layers'][number]['style']> | null) => ({
  ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, WEBMAPS.simple),
  alt: 'Zones',
  layers: style ? [{ ...neutralLayer('zones', ADDRESSES.zones), style }] : [],
});
const pageOf = (map: BlockOf<'map'>) => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', grid: null, blocks: [map] }],
});
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const button = (page: Page, name: string) => settings(page).getByRole('button', { name, exact: true });
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
async function open(page: Page, id = ID) {
  await page.goto(`/e/${id}`);
  const signing = page.getByRole('button', { name: 'Se connecter' });
  const frame = page.getByRole('button', { name: 'Bloc Zones', exact: true });
  await expect(signing.or(frame)).toBeVisible({ timeout: 30_000 });
  if (await signing.isVisible()) await signIn(page);
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await frame.click();
  await expect(settings(page).getByText('Bibliothèque de styles')).toBeVisible({ timeout: 30_000 });
}
const unfold = (page: Page) => settings(page).getByText('Bibliothèque de styles').click();
type Service = Parameters<Parameters<typeof test>[2]>[0]['service'];
const layerOf = (service: Service, id = ID) =>
  service.definitions
    .get(id)
    ?.definition.pages[0]?.blocks.find((block): block is BlockOf<'map'> => block.type === 'map')
    ?.layers.find(({ key }) => key === 'zones');
/** What the service keeps, once the page has sent what waits. */
const kept = (page: Page, service: Service, id?: string) =>
  expect.poll(async () => {
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    return layerOf(service, id)?.style;
  });

test('a style that is kept, then taken after a reload by another map: the same drawing, to the byte', async ({
  page,
  service,
  library,
}) => {
  const OTHER = ID.replace(/1$/, '2');
  const spec = { ...specOfClasses, breaks: 'recompute' as const };
  service.seed(ID, pageOf(mapWith({ from: null, spec, renderer: drawing(214), edited: true })));
  service.seed(OTHER, pageOf(mapWith(null)));
  await open(page);
  expect(library.asked).toBe(0);
  await unfold(page);
  await button(page, 'Enregistrer ce style').focus();
  await page.keyboard.press('Enter');
  // The button is gone: the keyboard goes on in the form.
  await expect(settings(page).getByRole('textbox', { name: 'Nom du style' })).toBeFocused();
  await button(page, 'Enregistrer').click();
  await expect(settings(page).getByRole('alert')).toContainText('Écrivez un nom');
  await settings(page).getByRole('textbox', { name: 'Nom du style' }).fill('Rouge');
  await settings(page).getByRole('checkbox', { name: 'Maps' }).check();
  await expectAccessible(page);
  await button(page, 'Enregistrer').click();
  await expect(announced(page)).toHaveText('Style enregistré : Rouge');
  await expect(button(page, 'Rouge')).toBeVisible();
  expect(library.styles[0]?.style.groups).toEqual([GROUPS.maps]);

  await open(page, OTHER);
  await unfold(page);
  await button(page, 'Rouge').click();
  await expect(announced(page)).toHaveText('Style appliqué : Rouge');
  const from = `${library.styles[0]?.style.id}@1`;
  await kept(page, service, OTHER).toEqual({ from, spec, renderer: drawing(214), edited: true });
  expect(JSON.stringify(layerOf(service, OTHER)?.style?.renderer)).toBe(
    JSON.stringify(layerOf(service)?.style?.renderer),
  );
  await expect(button(page, 'Rouge')).toHaveAttribute('aria-pressed', 'true');
  // Changed by hand: said again where the style is taken, before another drawing erases it.
  await expect(settings(page)).toContainText('retouchés à la main');
  await expect(button(page, 'Actualiser et effacer les retouches')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toHaveText('Annulé : appliquer un style de la bibliothèque');
});

test('a style of the library goes to a map of the second page', async ({ page, service, library }) => {
  library.styles = [{ style: styleOf(), mine: true, owner: 'demo' }];
  const definition = pageOf(mapWith(null));
  definition.pages.unshift({ id: 'page-0', grid: null, blocks: [] });
  service.seed(ID, definition);
  await page.goto(`/e/${ID}`);
  await signIn(page);
  const second = page.getByRole('region', { name: 'Pages', exact: true }).getByRole('option').nth(1);
  await expect(second).toBeVisible({ timeout: 30_000 });
  await second.click();
  await page.getByRole('button', { name: 'Bloc Zones', exact: true }).click();
  await expect(settings(page).getByText('Bibliothèque de styles')).toBeVisible({ timeout: 30_000 });
  await unfold(page);
  await button(page, 'Rouge').click();
  await expect(announced(page)).toHaveText('Style appliqué : Rouge');
  await expect
    .poll(async () => {
      await page.evaluate(() => void dispatchEvent(new Event('online')));
      const [first, last] = service.find(ID).definition.pages;
      const map = last?.blocks[0];
      return [first?.blocks.length, map?.type === 'map' && map.layers[0]?.style?.from];
    })
    .toEqual([0, 'red@1']);
});
test('a style published meanwhile is read again: the next try replaces it', async ({
  page,
  service,
  library,
}) => {
  service.seed(ID, pageOf(mapWith({ from: 'red@1', spec, renderer: drawing(214), edited: false })));
  library.styles = [{ style: styleOf(), mine: true, owner: 'demo' }];
  await open(page);
  await button(page, 'Enregistrer ce style').click();
  const kept = settings(page).getByRole('combobox', { name: 'Enregistrer' });
  await expect(kept).toBeFocused();
  await expect(kept.locator('option:checked')).toHaveText('Une nouvelle version de « Rouge »');
  // By another tab.
  library.styles = [{ style: styleOf({ version: 2, renderer: drawing(120) }), mine: true, owner: 'demo' }];
  await button(page, 'Enregistrer').click();
  await expect(settings(page).getByRole('alert')).toContainText('Ce style a changé entre-temps');
  await button(page, 'Enregistrer').click();
  await expect(announced(page)).toHaveText('Style enregistré : Rouge');
  expect(library.styles.map(({ style }) => style)).toEqual([styleOf({ version: 3 })]);
});

test('a style retired elsewhere meanwhile: the next try keeps it as a new one', async ({
  page,
  service,
  library,
}) => {
  service.seed(ID, pageOf(mapWith({ from: 'red@1', spec, renderer: drawing(214), edited: false })));
  library.styles = [{ style: styleOf(), mine: true, owner: 'demo' }];
  await open(page);
  await button(page, 'Enregistrer ce style').click();
  // By another tab.
  library.styles = [];
  library.retired = ['red'];
  await button(page, 'Enregistrer').click();
  await expect(settings(page).getByRole('alert')).toContainText('Ce style a changé entre-temps');
  await button(page, 'Enregistrer').click();
  await expect(announced(page)).toHaveText('Style enregistré : Rouge');
  expect(library.styles.map(({ style }) => [style.name, style.version])).toEqual([['Rouge', 1]]);
  expect(library.styles[0]?.style.id).not.toBe('red');
});

test('a style whose answer was lost is not a conflict, and is kept once', async ({
  page,
  service,
  library,
  context,
}) => {
  service.seed(ID, pageOf(mapWith({ from: null, spec, renderer: drawing(214), edited: false })));
  let isLost = false;
  await context.route('**/api/styles', async (route) => {
    if (route.request().method() !== 'POST' || isLost) return route.fallback();
    isLost = true;
    const style = mapStyleSchema.parse(route.request().postDataJSON().content);
    library.styles.unshift({ style, mine: true, owner: 'demo' });
    await route.abort();
  });
  await open(page);
  await unfold(page);
  await button(page, 'Enregistrer ce style').click();
  await settings(page).getByRole('textbox', { name: 'Nom du style' }).fill('Neuf');
  await button(page, 'Enregistrer').click();
  await expect(settings(page).getByRole('alert')).toContainText('Vous pouvez recommencer');
  await button(page, 'Enregistrer').click();
  await expect(announced(page)).toHaveText('Style enregistré : Neuf');
  await expect(button(page, 'Neuf')).toBeVisible();
  expect(library.styles.map(({ style }) => [style.name, style.version])).toEqual([['Neuf', 1]]);
});

test('a new version of a style changes nothing by itself: it is offered', async ({
  page,
  service,
  library,
}) => {
  const old = { from: 'red@1', spec, renderer: drawing(214), edited: false };
  service.seed(ID, pageOf(mapWith(old)));
  library.styles = [{ style: styleOf({ version: 2, renderer: drawing(120) }), mine: false, owner: 'jade' }];
  await open(page);
  // Unfolded: the layer has a style of the library.
  await expect(settings(page)).toContainText('Nouvelle version : « Rouge », version 2.');
  expect(layerOf(service)?.style).toEqual(old);
  await expectAccessible(page);
  await button(page, 'Appliquer la nouvelle version').click();
  await kept(page, service).toEqual({ ...old, from: 'red@2', renderer: drawing(120) });
  await expect(settings(page)).not.toContainText('Nouvelle version');
});

test('a style that a policy refuses, or that lacks its field, is there and says why', async ({
  page,
  portal,
  service,
  library,
}) => {
  const policy: LayerPolicy = {
    ...{ id: 'zones', version: 1, layer: ADDRESSES.zones, types: ['classes'], palettes: null, size: null },
    ...{ labelFields: null, filterFields: null, expert: false, showsProtected: [] },
  };
  portal.settings = () => ({ indicators: [], policies: [policy] });
  service.seed(ID, pageOf(mapWith(null)));
  library.styles = [
    {
      style: styleOf({ id: 'one', name: 'Un seul', spec: neutralSpec('single') }),
      mine: true,
      owner: 'demo',
    },
    {
      style: styleOf({ id: 'gone', name: 'Ancien', spec: { ...spec, field: 'old_ratio' } }),
      ...{ mine: false, owner: 'jade' },
    },
  ];
  const marker: Renderer = {
    type: 'uniqueValue',
    field1: 'ratio',
    uniqueValueInfos: [{ value: '1', symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: null } }],
  };
  const heat: Renderer = {
    ...{ type: 'heatmap', field: null, radius: 20, minDensity: 0, maxDensity: 1 },
    colorStops: [0, 1].map((ratio) => ({ ratio, color: [255, 0, 0, 255 * ratio] })),
  };
  library.styles.push(
    { style: styleOf({ id: 'odd', name: 'Autre dessin', renderer: marker }), mine: false, owner: 'jade' },
    {
      style: styleOf({ id: 'heat', name: 'Chaleur', spec: neutralSpec('heatmap'), renderer: heat }),
      ...{ mine: false, owner: 'jade' },
    },
  );
  await open(page);
  await unfold(page);
  await expect(button(page, 'Autre dessin')).toHaveAccessibleDescription(/Partagé par jade.*écrit à la main/);
  await expect(button(page, 'Chaleur')).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Chaleur')).toHaveAccessibleDescription(/une autre forme/);
  await expect(button(page, 'Un seul')).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Un seul')).toHaveAccessibleDescription(/la politique de la couche/);
  await expect(button(page, 'Ancien')).toHaveAccessibleDescription(/n’a plus un champ/);
  await expect(settings(page)).toContainText('Choisissez un style pour cette couche');
  await button(page, 'Un seul').click({ force: true });
  await expect(button(page, 'Un seul')).toHaveAttribute('aria-pressed', 'false');
  page.once('dialog', (dialog) => void dialog.accept());
  await button(page, 'Retirer « Un seul »').click();
  await expect(button(page, 'Un seul')).toHaveCount(0);
  await expect(button(page, 'Ancien')).toBeVisible();
});

test('the exported file has the drawing of the layer, and no address', async ({ page, service }) => {
  service.seed(ID, pageOf(mapWith({ from: null, spec, renderer: drawing(214), edited: false })));
  await open(page);
  await unfold(page);
  const downloading = page.waitForEvent('download');
  await button(page, 'Exporter le style').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^style .*\.json$/);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).not.toMatch(/https?:|token|access-/);
  expect(rendererSchema.parse(JSON.parse(text).renderer)).toEqual(drawing(214));
});
