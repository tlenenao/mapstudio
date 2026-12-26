// What is around a map on the page, against the fake services: its place, legend, credits, and what is missing.
import {
  type Block,
  type BlockOf,
  DEFAULT_THEME,
  neutralLayer,
  newDefinition,
  newMapBlock,
} from '@mapstudio/core';
import { ZONES } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { ADDRESSES, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ maps: Maps }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
});
test.use({
  fixedClock: false,
  // As in map-editor.spec.ts: no graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 90_000 });
test.beforeEach(({ portal }) => {
  portal.settings = () => ({
    zonings: [
      {
        ...{ ...ZONES, parent: null, denominators: [], hasShapes: true },
        source: { layerUrl: ADDRESSES.zones, label: 'Zones' },
      },
    ],
  });
});
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

const map = (webmap: string): Block => ({
  ...newMapBlock(
    'zones',
    {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 15, y: 40, width: 120, height: 120 },
      rotation: 0,
      z: 1,
    },
    webmap,
  ),
  ...{ alt: 'Zones', decor: { legend: 'below', scaleBar: true, north: true, locator: true } },
});
const SOURCES: Block = {
  ...{ id: 'sources', type: 'text', role: 'sources', mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'Relevé de la main de l’auteur' }] }],
  placement: {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x: 15, y: 180, width: 150, height: 25 },
    rotation: 0,
    z: 2,
  },
};
function pageOf(code: string | null, ...blocks: Block[]) {
  const definition = newDefinition('page-1');
  definition.parameters.entity = code ? { level: 'zone', code } : null;
  return { ...definition, pages: [{ id: 'page-1', grid: null, blocks }] };
}
async function open(page: Page, count = 1) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(inState(page, 'picture')).toHaveCount(count, { timeout: 60_000 });
}
const inState = (page: Page, state: string) => page.locator(`[data-map="${state}"]`);
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const drawn = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const heightOf = async (page: Page, id: string) => (await drawn(page, id).boundingBox())?.height ?? 0;
const extents = ({ requests }: Maps) =>
  requests.filter(({ params }) => params.returnExtentOnly === 'true' && params.where?.includes('code'));

test('a map makes room for its legend, and its credits join the sources of the author', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf('Z01', map(WEBMAPS.simple), SOURCES));
  await open(page);
  const decor = drawn(page, 'zones-decor');
  await expect(decor).toContainText('45');
  expect(await heightOf(page, 'zones')).toBeLessThan(0.95 * (await heightOf(page, 'zones-decor')));
  await expect(drawn(page, 'sources')).toContainText('Relevé de la main de l’auteur');
  await expect(drawn(page, 'sources')).toContainText('Cartes : ');
  await expect(page.getByRole('img', { name: /^Zones\. Zone 1\. Carte\. Échelle/ }).first()).toBeVisible();
  expect(extents(maps)).toHaveLength(1);
  await expectAccessible(page);

  // Live, it stays in the same frame.
  const height = await heightOf(page, 'zones');
  await page.locator('[data-frame="zones"]').click();
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
  expect(await heightOf(page, 'zones')).toBeCloseTo(height, 0);

  // Another entity: the same map, elsewhere, and nothing is written in the block.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const field = page.getByRole('combobox', { name: 'Zone' });
  await field.fill('Zone 25');
  await listbox(page).getByRole('option', { name: 'Zone 25', exact: true }).click();
  await expect(page.getByRole('img', { name: /^Zones\. Zone 25\. Carte\./ }).first()).toBeVisible();
  expect(extents(maps)).toHaveLength(2);
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect.poll(() => service.find(ID).definition.parameters.entity?.code).toBe('Z25');
  expect(service.find(ID).definition.pages[0]?.blocks[0]).toMatchObject({ extent: 'auto' });
});

test('a layer that the person may not see is named, and the credits stay under a map alone', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(null, map(WEBMAPS.forbidden)));
  await open(page);
  await expect(settings(page).getByRole('status').first()).toContainText('Private zones');
  await expect(drawn(page, 'zones-decor')).toContainText('Cartes : ');
  await page.getByRole('button', { name: 'Exporter' }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'Vous n’avez pas accès à cette source : Private zones.',
  );
});

test('another entity whose map does not open: neither the picture before, nor what is around it', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf('Z01', map(WEBMAPS.simple), SOURCES));
  await open(page);
  await expect(drawn(page, 'zones-decor')).toBeVisible();
  maps.fail.add('webmap');
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Zone' }).fill('Zone 25');
  await listbox(page).getByRole('option', { name: 'Zone 25', exact: true }).click();
  await expect(inState(page, 'failed')).toHaveCount(1, { timeout: 30_000 });
  await expect(inState(page, 'failed')).toContainText('Réessayez');
  await expect(inState(page, 'failed').getByRole('img')).toHaveCount(0);
  await expect(drawn(page, 'zones-decor')).toBeHidden();
  maps.fail.delete('webmap');
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(inState(page, 'picture')).toHaveCount(1, { timeout: 30_000 });
  await expect(drawn(page, 'zones-decor')).toBeVisible();
});

test('a map that does not open again keeps its picture, with its legend and its credits', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(null, map(WEBMAPS.forbidden)));
  await open(page);
  maps.fail.add('webmap');
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(inState(page, 'failed')).toHaveCount(1, { timeout: 30_000 });
  await expect(inState(page, 'failed').getByRole('img')).toBeVisible();
  await expect(drawn(page, 'zones-decor')).toBeVisible();
  await expect(drawn(page, 'zones-decor')).toContainText('Cartes : ');
});

test('a layer that is seen through has the colour of its legend, as a picture and live', async ({
  page,
  service,
  maps,
}) => {
  const symbol = { type: 'esriSFS', style: 'esriSFSSolid', color: [200, 40, 40, 200], outline: null };
  const zones = {
    ...{ id: 'z', title: 'Claire', url: ADDRESSES.zones, layerType: 'ArcGISFeatureLayer', opacity: 0.5 },
    layerDefinition: { drawingInfo: { renderer: { type: 'simple', symbol } } },
  };
  // Nothing behind it but the page.
  const webmap = maps.addWebMap('clear', { baseMap: { baseMapLayers: [] }, operationalLayers: [zones] });
  const extent = { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 };
  service.seed(ID, pageOf(null, { ...map(webmap), extent } as Block, SOURCES));
  await open(page);
  const swatch = drawn(page, 'zones-decor').locator('rect[stroke]').first();
  const colourOf = async (what: Locator) => {
    const box = await what.boundingBox();
    if (!box) throw new Error('Not drawn');
    const clip = { x: box.x + box.width / 2, y: box.y + box.height / 2, width: 1, height: 1 };
    const image = [...(await page.screenshot({ clip }))];
    return page.evaluate(async (image) => {
      const pen = new OffscreenCanvas(1, 1).getContext('2d');
      pen?.drawImage(await createImageBitmap(new Blob([new Uint8Array(image)])), 0, 0);
      return [...(pen?.getImageData(0, 0, 1, 1).data ?? [])];
    }, image);
  };
  // One step of rounding, and a half.
  const told = (await colourOf(swatch)).map((channel) => expect.closeTo(channel, -0.4));
  expect(await colourOf(drawn(page, 'zones'))).toEqual(told);
  await page.locator('[data-frame="zones"]').click();
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
  expect(await colourOf(drawn(page, 'zones'))).toEqual(told);
});

const during = (year: number): Partial<BlockOf<'map'>> => ({
  layers: [
    {
      ...neutralLayer('zones', ADDRESSES.zones),
      filters: [{ field: 'surveyed_on', test: { is: 'period', period: { kind: 'year', year } } }],
    },
  ],
});
const at = (id: string, x: number, y: number, changes: Partial<BlockOf<'map'>>): Block => ({
  ...(map(WEBMAPS.simple) as BlockOf<'map'>),
  ...{ id, alt: id, decor: { legend: 'below', scaleBar: true, north: false, locator: false } },
  placement: {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x, y, width: 85, height: 85 },
    rotation: 0,
    z: 1,
  },
  ...changes,
});
test('who only reads sees the linked maps as they were made: their places, their periods and their filters', async ({
  page,
  service,
  maps,
}) => {
  service.seed(
    ID,
    pageOf(
      null,
      at('before', 15, 40, during(2024)),
      at('after', 110, 40, { ...during(2025), link: { block: 'before', as: 'same' } }),
    ),
  );
  Object.assign(service.find(ID), { owner: 'amber', access: 'read', shared: true });
  await open(page, 2);
  await expect(page.getByText('Lecture seule : infographie de amber.')).toBeVisible();
  const altOf = async (id: string) =>
    (await drawn(page, id).getByRole('img').first().getAttribute('aria-label')) ??
    (await drawn(page, id).getByRole('img').first().getAttribute('alt')) ??
    '';
  await expect.poll(() => altOf('before')).toContain('Période : année 2024.');
  await expect.poll(() => altOf('after')).toContain('Période : année 2025.');
  const scaleOf = async (id: string) => /1:[\d\s]+/.exec(await altOf(id))?.[0];
  expect(await scaleOf('before')).toBeDefined();
  expect(await scaleOf('after')).toBe(await scaleOf('before'));
  // Never the rows of a map without its filter: none at all until it is known.
  const asked = maps.requests.filter(
    ({ url, params }) => url === `${ADDRESSES.zones}/query` && params.outFields && params.where !== '1=0',
  );
  const years = asked.map(({ params }) => /TIMESTAMP '(\d{4})/.exec(params.where ?? '')?.[1]);
  expect(new Set(years)).toEqual(new Set(['2024', '2025']));
});
test('two linked maps show the same place, each in its own period, and one shows where a third one is', async ({
  page,
  service,
  maps,
}) => {
  // Three maps, drawn one after the other, and again.
  test.slow();
  const close = { x: CENTER[0] + 20_000, y: CENTER[1], wkid: 3857, scale: 250_000 };
  service.seed(
    ID,
    pageOf(
      null,
      at('before', 15, 40, during(2024)),
      at('after', 110, 40, { ...during(2025), link: { block: 'before', as: 'same' } }),
      at('inset', 15, 135, { extent: close, link: { block: 'before', as: 'inset' } }),
      {
        ...SOURCES,
        placement: {
          mode: 'free',
          slot: null,
          density: null,
          rect: { x: 15, y: 230, width: 150, height: 25 },
          rotation: 0,
          z: 2,
        },
      },
    ),
  );
  await open(page, 3);
  // None while a map waits for its picture.
  const altOf = async (id: string) =>
    (await drawn(page, id)
      .getByRole('img')
      .evaluateAll(([one]) => (one as HTMLImageElement)?.alt ?? one?.ariaLabel)) ?? '';
  const scaleOf = async (id: string) => /1:[\d\s]+/.exec(await altOf(id))?.[0];
  await expect.poll(() => altOf('before'), { timeout: 60_000 }).toContain('Période : année 2024.');
  await expect.poll(() => altOf('after'), { timeout: 60_000 }).toContain('Période : année 2025.');
  await expect.poll(() => scaleOf('after')).toBe(await scaleOf('before'));
  const asked = (from: string) =>
    maps.requests.some(({ params }) => params.where?.includes(`surveyed_on >= TIMESTAMP '${from}`));
  expect([asked('2024'), asked('2025')]).toEqual([true, true]);
  // The frame of the third one, over the first one only.
  const accent = (id: string) =>
    drawn(page, `${id}-decor`).locator(`path[stroke="${DEFAULT_THEME.colors.accent}"]`);
  await expect(accent('before')).toHaveCount(1);
  await expect(accent('after')).toHaveCount(0);

  // The second one is moved: the first one goes with it.
  const scale = await scaleOf('before');
  await page.locator('[data-frame="after"]').click();
  await page.getByRole('button', { name: 'Déplacer la carte' }).press('Enter');
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  await page.keyboard.press('+');
  const isMoved = async () => ![undefined, scale].includes(await scaleOf('before'));
  await expect.poll(isMoved, { timeout: 60_000 }).toBe(true);
  await expect.poll(() => scaleOf('after')).toBe(await scaleOf('before'));
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect
    .poll(() => service.find(ID).definition.pages[0]?.blocks[0])
    .toMatchObject({ extent: { wkid: 3857 } });
  expect(service.find(ID).definition.pages[0]?.blocks[1]).toMatchObject({ extent: 'auto' });
  await page.keyboard.press('Escape');

  // The first one is removed: the second one stays where it was, on the page and once saved.
  const kept = await scaleOf('after');
  const [source] = service.find(ID).definition.pages[0]?.blocks ?? [];
  await page.locator('[data-frame="before"]').click();
  await page.locator('[data-frame="before"]').press('Delete');
  await expect(page.locator('[data-frame="before"]')).toHaveCount(0);
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect
    .poll(() => service.find(ID).definition.pages[0]?.blocks[0])
    .toMatchObject({ id: 'after', link: null, extent: (source as BlockOf<'map'>).extent });
  await expect.poll(() => scaleOf('after'), { timeout: 60_000 }).toBe(kept);
  await expect(inState(page, 'waiting')).toHaveCount(0, { timeout: 60_000 });
  expect(await scaleOf('after')).toBe(kept);
  await page.getByRole('button', { name: 'Annuler (Ctrl+Z)' }).click();
  await expect.poll(() => scaleOf('before'), { timeout: 60_000 }).toBe(kept);
  // One step.
  await page.getByRole('button', { name: 'Annuler (Ctrl+Z)' }).click();
  await expect.poll(() => scaleOf('before'), { timeout: 60_000 }).toBe(scale);
  await expect.poll(() => scaleOf('after'), { timeout: 60_000 }).toBe(scale);
});

test('the ground of an open map turns with its setting, and the person cannot turn it by hand', async ({
  page,
  service,
}) => {
  const framed = {
    ...map(WEBMAPS.simple),
    extent: { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 },
  } as Block;
  service.seed(ID, pageOf(null, framed));
  await open(page);
  await page.locator('[data-frame="zones"]').click();
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
  const box = (await drawn(page, 'zones').boundingBox()) as NonNullable<
    Awaited<ReturnType<Locator['boundingBox']>>
  >;
  // Neither the north, nor the scale: the ground alone.
  const clip = { x: box.x + box.width / 3, y: box.y + box.height / 3, width: 80, height: 60 };
  const ground = async () => (await page.screenshot({ clip })).toString('base64');
  const straight = await ground();
  await settings(page)
    .getByRole('button', { name: /^Avancé/ })
    .click();
  await settings(page).getByRole('tab', { name: 'Carte' }).click();
  const field = settings(page).getByRole('textbox', { name: 'Rotation du terrain, en degrés' });
  await field.fill('45');
  await field.press('Enter');
  await expect.poll(ground, { timeout: 15_000 }).not.toBe(straight);
  await page.getByRole('button', { name: /^Annuler/ }).click();
  await expect.poll(ground, { timeout: 15_000 }).toBe(straight);
  await page.getByRole('button', { name: /^Rétablir \(/ }).click();
  await expect.poll(ground, { timeout: 15_000 }).not.toBe(straight);
  await settings(page).getByRole('button', { name: 'Déplacer la carte' }).click();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  const turned = await ground();
  await page.keyboard.press('d', { delay: 300 });
  await page.mouse.move(clip.x, clip.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(clip.x + 60, clip.y + 40, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(500);
  expect(await ground()).toBe(turned);
});
