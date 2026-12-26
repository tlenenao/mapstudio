// The export of a page with its maps, against the fake services: what is printed, what is sent, what stops it.
import { type AskedExport, type Block, neutralLayer, newDefinition, newMapBlock } from '@mapstudio/core';
import { ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { type AnyLayer, nameLayers } from '../../map/src/facts.ts';
import { IMAGE_TILES } from './arcgis/basemaps.ts';
import { ADDRESSES, CENTER, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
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
test.describe.configure({ timeout: 120_000 });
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

const NAMES = ['nord', 'centre', 'sud'];
const map = (webmap: string, at: number): Block => ({
  ...newMapBlock(
    NAMES[at] ?? '',
    {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 15, y: 30 + 80 * at, width: 100, height: 70 },
      rotation: 0,
      z: at + 1,
    },
    webmap,
  ),
  alt: `Carte ${NAMES[at]}`,
});
const pageOf = (...webmaps: string[]) => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked' as const, text: 'Bilan' },
  pages: [{ id: 'page-1', grid: null, blocks: webmaps.map(map) }],
});
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exporter la page' });
const inside = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const said = (page: Page) => dialog(page).getByRole('status');
const pictures = (page: Page) => page.locator('[data-map="picture"]');
async function open(page: Page, count: number) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(pictures(page)).toHaveCount(count, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}
/** What the application sends to the export service, which answers at once. */
async function bodiesOf(page: Page) {
  const bodies: AskedExport[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    const body = route.request().postDataJSON() as AskedExport;
    bodies.push(body);
    return body.output === 'svg'
      ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' })
      : route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  return bodies;
}
async function exportAs(page: Page, output?: string) {
  if (output) await dialog(page).getByRole('combobox', { name: 'Fichier' }).selectOption(output);
  const file = page.waitForEvent('download', { timeout: 60_000 });
  await inside(page, 'Exporter').click();
  await file;
}

test('three maps are printed at each export, and the body names no layer', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(WEBMAPS.simple, WEBMAPS.simple, WEBMAPS.simple));
  const bodies = await bodiesOf(page);
  await open(page, 3);
  await expectAccessible(page);
  await exportAs(page);
  expect(maps.prints.map(({ format }) => format)).toEqual(['PDF', 'PDF', 'PDF']);
  await exportAs(page);
  expect(maps.prints).toHaveLength(6);
  await exportAs(page, 'SVG, un dessin vectoriel');
  expect(maps.prints.map(({ format }) => format).slice(6)).toEqual(['SVG', 'SVG', 'SVG']);
  // The same map, at the same place, whatever the file.
  const placeOf = (at: number) => {
    const { mapOptions, exportOptions } = maps.prints[at]?.webMap ?? {};
    // The SDK asks for the tags of a PDF only.
    return { mapOptions, dpi: exportOptions?.dpi, size: exportOptions?.outputSize };
  };
  expect(placeOf(6)).toEqual(placeOf(0));

  const [pdf, again, svg] = bodies;
  expect(pdf?.document.files.map(({ type }) => type)).toEqual(Array(3).fill('application/pdf'));
  expect(again?.document.files).toEqual(pdf?.document.files);
  expect(svg?.document.files.map(({ type }) => type)).toEqual(Array(3).fill('image/svg+xml'));
  for (const { document } of bodies) {
    const files = document.files.map(({ base64 }) => atob(base64));
    for (const text of [JSON.stringify({ ...document, files: [] }), ...files])
      expect(text).not.toMatch(/FeatureServer|"token"|token=/i);
  }
  // And what each one was printed from, for the service that judges it: neither a token, nor a row, nor a popup.
  for (const { prints = [] } of bodies) {
    expect(prints.map(({ block }) => block)).toEqual(NAMES);
    for (const { template } of prints) {
      expect(JSON.parse(template).operationalLayers).toContainEqual(
        expect.objectContaining({ url: ADDRESSES.zones }),
      );
      expect(template).not.toMatch(/"token"|token=|"features"|popupInfo/i);
    }
  }
  await expect(pictures(page)).toHaveCount(3);
});

test('a page that was never shown is exported with its maps, and lets them go', async ({
  page,
  service,
  maps,
}) => {
  const [first, second] = [map(WEBMAPS.simple, 0), map(WEBMAPS.simple, 1)];
  service.seed(ID, {
    ...pageOf(),
    pages: [
      { id: 'page-1', grid: null, blocks: [first] },
      { id: 'page-2', grid: null, blocks: [second] },
    ],
  });
  const bodies = await bodiesOf(page);
  await open(page, 1);
  await exportAs(page);
  expect(maps.prints).toHaveLength(2);
  const { pages, files } = bodies[0]?.document ?? { pages: [], files: [] };
  expect(files.map(({ id }) => id)).toEqual(['map-1', 'map-2']);
  const fileIn = (blocks: (typeof pages)[number]['blocks'] = []) =>
    blocks.flatMap(({ content }) => (content.kind === 'map' ? [content.files.pdf] : []));
  expect(pages.map(({ blocks }) => fileIn(blocks))).toEqual([['map-1'], ['map-2']]);
  // Its credits are there too, as on the screen.
  expect(pages[1]?.blocks.map(({ id }) => id)).toContain('centre-decor');
  await inside(page, 'Fermer').click();
  await expect(page.locator('[data-map]')).toHaveCount(1);
  // The page shown from the dialog, which had its maps: they stay.
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  await expect(page.locator('[data-map="picture"]')).toHaveCount(2, { timeout: 60_000 });
  await page.getByRole('region', { name: 'Pages', exact: true }).getByRole('option').nth(1).click();
  await expect(page.locator('[data-block="centre"] [data-map="picture"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-map="picture"]')).toHaveCount(2, { timeout: 60_000 });
});

test('a failed map is named, and another try prints the page', async ({ page, service, maps }) => {
  service.seed(ID, pageOf(WEBMAPS.simple, WEBMAPS.simple));
  const bodies = await bodiesOf(page);
  await open(page, 2);
  maps.fail.add('print');
  await inside(page, 'Exporter').click();
  const alert = dialog(page).getByRole('alert');
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(dialog(page).getByRole('button', { name: /^Sélectionner/ })).toBeVisible();
  await expectAccessible(page);
  expect(bodies).toEqual([]);
  maps.fail.clear();
  const file = page.waitForEvent('download', { timeout: 60_000 });
  await inside(page, 'Réessayer').click();
  await file;
  expect(maps.prints).toHaveLength(2);
});

const centerOf = (job: Maps['prints'][number] | undefined) => {
  const { extent } = (job?.webMap.mapOptions ?? {}) as { extent?: Record<string, number> };
  return Math.round(((extent?.xmin ?? Number.NaN) + (extent?.xmax ?? Number.NaN)) / 2);
};
test('a map moved during its print, then put back, is always the one of the page', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(WEBMAPS.simple));
  const bodies = await bodiesOf(page);
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(pictures(page)).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Bloc Carte nord', exact: true }).click();
  await page.getByRole('button', { name: 'Déplacer la carte', exact: true }).click();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  const gate = Promise.withResolvers<void>();
  let held = 0;
  maps.before = (url) => {
    if (!/GPServer.*(execute|submitJob)$/.test(url.pathname)) return;
    held++;
    return gate.promise;
  };
  const file = page.waitForEvent('download', { timeout: 90_000 });
  await inside(page, 'Exporter').click();
  await expect.poll(() => held, { timeout: 60_000 }).toBe(1);
  const box = await page.locator('[data-map="live"]').boundingBox();
  if (!box) throw new Error('no map');
  await page.mouse.move(box.x + 60, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 80, { steps: 6 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  const undo = page.getByRole('button', { name: /^Annuler \(/ });
  await expect(undo).toBeEnabled();
  await page.waitForTimeout(500);
  gate.resolve();
  await file;
  // The one that it left, then the one of the file.
  await expect.poll(() => maps.prints.length).toBe(2);
  const [first, moved] = maps.prints.map(centerOf);
  expect(moved).not.toBe(first);
  await undo.click();
  await exportAs(page);
  expect(maps.prints.map(centerOf)).toEqual([first, moved, first]);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]?.document.files).not.toEqual(bodies[0]?.document.files);
});

test('a web map saved at another place is not printed before the page shows it', async ({
  page,
  service,
  maps,
}) => {
  const at = (x: number) => ({
    ...{ xmin: x - 5000, xmax: x + 5000, ymin: CENTER[1] - 5000, ymax: CENTER[1] + 5000 },
    spatialReference: { wkid: 102100, latestWkid: 3857 },
  });
  const viewpoint = { targetGeometry: at(CENTER[0]) };
  service.seed(ID, pageOf(maps.addWebMap('Moved', { initialState: { viewpoint } })));
  const bodies = await bodiesOf(page);
  await open(page, 1);
  viewpoint.targetGeometry = at(CENTER[0] + 200_000);
  await inside(page, 'Exporter').click();
  await expect(dialog(page).getByRole('alert')).toContainText('a changé dans le Portal', { timeout: 30_000 });
  expect([maps.prints, bodies]).toEqual([[], []]);
  await expect(pictures(page)).toHaveCount(1, { timeout: 60_000 });
  const file = page.waitForEvent('download', { timeout: 60_000 });
  await inside(page, 'Réessayer').click();
  await file;
  expect(maps.prints.map(centerOf)).toEqual([Math.round(CENTER[0] + 200_000)]);
});

test('a web map that does not name its layers is printed, with their settings', async ({
  page,
  service,
  maps,
}) => {
  const zones = { title: 'Zones', url: ADDRESSES.zones, layerType: 'ArcGISFeatureLayer' };
  const ground = { layerType: 'ArcGISTiledMapServiceLayer', url: IMAGE_TILES };
  const baseMap = { title: 'Plain', baseMapLayers: [ground] };
  const webmap = maps.addWebMap('No names', { baseMap, operationalLayers: [zones] });
  const extent = { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 };
  // As the application names it.
  const known = { id: '19b-layer-0', type: 'feature', url: ADDRESSES.zones };
  nameLayers([known as unknown as AnyLayer], []);
  const layers = [{ ...neutralLayer(known.id, ADDRESSES.zones), opacity: 0.4 }];
  const one = {
    ...pageOf(webmap),
    pages: [{ id: 'page-1', grid: null, blocks: [{ ...map(webmap, 0), extent, layers }] }],
  };
  service.seed(ID, one as ReturnType<typeof pageOf>);
  const bodies = await bodiesOf(page);
  await open(page, 1);
  await exportAs(page);
  expect(bodies).toHaveLength(1);
  const { operationalLayers } = maps.prints[0]?.webMap ?? {};
  // Over its background.
  expect(operationalLayers?.at(-1)).toMatchObject({ id: known.id, url: ADDRESSES.zones, opacity: 0.4 });
});

test('who only reads a shared page exports it with its maps, linked and filtered', async ({
  page,
  service,
  maps,
}) => {
  const during = (year: number) => ({
    ...neutralLayer('zones', ADDRESSES.zones),
    filters: [
      { field: 'surveyed_on', test: { is: 'period' as const, period: { kind: 'year' as const, year } } },
    ],
  });
  const [before, after] = [map(WEBMAPS.simple, 0), map(WEBMAPS.simple, 1)];
  const extent = { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 300_000 };
  const blocks = [
    { ...before, extent, layers: [during(2024)] },
    { ...after, link: { block: before.id, as: 'same' }, layers: [during(2025)] },
  ] as Block[];
  service.seed(ID, { ...pageOf(), pages: [{ id: 'page-1', grid: null, blocks }] });
  Object.assign(service.find(ID), { owner: 'amber', access: 'read', shared: true });
  const bodies = await bodiesOf(page);
  await open(page, 2);
  await expect(page.getByText('Lecture seule : infographie de amber.')).toBeVisible();
  await exportAs(page);
  expect(bodies[0]?.document.files).toHaveLength(2);
  expect(maps.prints.map(centerOf)).toEqual([Math.round(CENTER[0]), Math.round(CENTER[0])]);
  const filters = maps.prints.map(({ webMap }) => JSON.stringify(webMap.operationalLayers));
  expect(filters[0]).toContain("surveyed_on >= TIMESTAMP '2024");
  expect(filters[1]).toContain("surveyed_on >= TIMESTAMP '2025");
  expect(service.find(ID)).toMatchObject({ revision: 1, lock: null });
});

test('cancelled during a print, nothing more is asked and the dialog is ready', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(WEBMAPS.simple, WEBMAPS.simple));
  const bodies = await bodiesOf(page);
  await open(page, 2);
  const gate = Promise.withResolvers<void>();
  const asked: string[] = [];
  maps.before = (url) => {
    if (!/GPServer.*(execute|submitJob)$/.test(url.pathname)) return;
    asked.push(url.pathname);
    return gate.promise;
  };
  await inside(page, 'Exporter').click();
  await expect(said(page)).toContainText('impression des cartes, 1 sur 2', { timeout: 30_000 });
  await expect.poll(() => asked.length).toBe(1);
  await inside(page, 'Annuler l’export').click();
  gate.resolve();
  await expect(inside(page, 'Exporter')).toBeVisible();
  // A second print would start within this time.
  await page.waitForTimeout(1500);
  expect([asked.length, bodies]).toEqual([1, []]);
});

test('a blend that the print does not know stops the export, until its layer is hidden', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(WEBMAPS.blend));
  await bodiesOf(page);
  await open(page, 1);
  await expect(dialog(page)).toContainText('mélange de couleurs que l’impression ne connaît pas');
  await inside(page, 'Exporter').click();
  expect(maps.prints).toEqual([]);
  await dialog(page)
    .getByRole('button', { name: /^Masquer la couche/ })
    .click();
  await expect(dialog(page)).not.toContainText('mélange de couleurs', { timeout: 30_000 });
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect
    .poll(() => service.find(ID).definition.pages[0]?.blocks[0])
    .toMatchObject({ layers: [{ visible: false }] });
});
