// What is around a map on the page, against the fake services: its place, legend, credits, and what is missing.
import { type Block, newDefinition } from '@mapstudio/core';
import { ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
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
  ...{ id: 'zones', type: 'map', mode: 'locked', alt: 'Zones', webmap, style: null, extent: 'auto' },
  placement: { mode: 'free', rect: { x: 15, y: 40, width: 120, height: 120 }, rotation: 0, z: 1 },
});
const SOURCES: Block = {
  ...{ id: 'sources', type: 'text', role: 'sources', mode: 'locked', alt: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'Relevé de la main de l’auteur' }] }],
  placement: { mode: 'free', rect: { x: 15, y: 180, width: 150, height: 25 }, rotation: 0, z: 2 },
};
function pageOf(code: string | null, ...blocks: Block[]) {
  const definition = newDefinition('page-1');
  definition.parameters.entity = code ? { level: 'zone', code } : null;
  return { ...definition, pages: [{ id: 'page-1', blocks }] };
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(inState(page, 'picture')).toHaveCount(1, { timeout: 60_000 });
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
  await page.getByRole('option', { name: 'Zone 25', exact: true }).click();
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
