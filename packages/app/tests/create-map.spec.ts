// The creation with a map of the Portal, against the fake services.
import { LOCATED, SETTINGS, ZONES } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';
import { openWorkshop, WORKSHOP } from './workshop.ts';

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
  openWorkshop(portal, new Date());
  const given = portal.settings;
  portal.settings = () => ({
    ...given(),
    // The only one that the synthetic layers know.
    projection: SETTINGS.projection,
    zonings: [
      {
        ...ZONES,
        parent: null,
        denominators: [],
        hasShapes: true,
        source: { layerUrl: ADDRESSES.zones, label: 'Zones' },
      },
    ],
  });
});
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

const cards = (page: Page) => page.locator('main li [inert]');
const pictures = (page: Page) => page.locator('main li [data-map="picture"]');
const at = (format: string, webmap = '') =>
  `/new?subject=${WORKSHOP}&level=zone&code=Z01&period=month&format=${format}${webmap && `&webmap=${webmap}`}`;
async function open(page: Page, address: string) {
  await page.goto(address);
  await signIn(page);
}
/** What the browser asked for: the SDK, and the reading of a web map. */
const heavy = (addresses: readonly string[]) =>
  addresses.filter((url) => /\/sdk\/|\/glyphs\/|\/webmap-|sharing\/rest\/content\/items/.test(url));

test('without a web map, the drawn map stays, and nothing of the SDK is loaded', async ({
  page,
  portal,
  service,
}) => {
  await open(page, at('a4-portrait'));
  await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
  await page.waitForTimeout(1000);
  await expect(page.locator('[data-map]')).toHaveCount(0);
  expect(heavy(portal.addresses)).toEqual([]);
  await page
    .getByRole('button', { name: /^Choisir/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/e\/[^/]+$/);
  const [stored] = [...service.definitions.values()];
  expect(stored?.definition.template.ref).toMatch(/@1$/);
  expect(JSON.stringify(stored?.definition)).not.toContain('webmap');
});

test('a web map chosen with the subject is in its place, on the entity, and nothing blocks the export', async ({
  page,
  portal,
  service,
}) => {
  await open(page, '/new?level=zone&code=Z01');
  await page.getByRole('button', { name: 'Choisir une carte' }).click();
  await expect(page.getByRole('button', { name: 'Carte vierge' })).toHaveCount(0);
  await page.getByRole('button', { name: /Synthetic map: simple/ }).click();
  await expect(page.getByText('Carte choisie : Synthetic map: simple.')).toBeVisible();
  await expectAccessible(page);
  expect(portal.addresses.filter((url) => url.includes('/sdk/'))).toEqual([]);
  await page.getByRole('link', { name: /Atelier vélo/ }).click();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await page.getByRole('link', { name: 'Suivant' }).click();
  await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
  await expect(pictures(page).first()).toBeVisible({ timeout: 60_000 });
  await expect(
    cards(page)
      .first()
      .getByRole('img', { name: /Zone 1\. Carte\. Échelle/, includeHidden: true })
      .first(),
  ).toBeAttached({ timeout: 30_000 });
  await page
    .getByRole('button', { name: /^Choisir/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/e\/[^/]+$/);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(1, { timeout: 60_000 });
  const [stored] = [...service.definitions.values()];
  const maps = stored?.definition.pages[0]?.blocks.filter(({ type }) => type === 'map');
  expect(maps).toMatchObject([{ webmap: WEBMAPS.simple, extent: 'auto' }]);
  await page.getByRole('button', { name: 'Exporter…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // No map can be in a file yet, wherever it comes from. Nothing else is to correct.
  const others = dialog
    .getByRole('list', { name: 'À corriger avant l’export' })
    .getByRole('listitem')
    .filter({ hasNotText: 'ne peut pas être exportée' });
  await expect(others).toHaveCount(0);
});

test('a web map with a protected layer is not taken, from the list or from an address', async ({
  page,
  portal,
}) => {
  const hidden = { ...LOCATED, id: 'hidden', subject: 'library', disclosureThreshold: 5 };
  portal.indicators.push({ ...hidden, source: { ...LOCATED.source, layerUrl: ADDRESSES.zones } });
  await open(page, at('a4-portrait', WEBMAPS.simple));
  await expect(page.getByText(/Cette carte n’est pas reprise : elle montre une couche/)).toBeVisible();
  await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
  await page.waitForTimeout(1000);
  await expect(page.locator('[data-map]')).toHaveCount(0);
  expect(portal.addresses.filter((url) => url.includes('/sdk/'))).toEqual([]);
});

// A directory: writes what the pages look like, for a person to judge.
const { SHOTS } = process.env;
for (const format of ['a4-portrait', 'a4-landscape', 'a3-portrait', 'a3-landscape'])
  test(`${format}: every map of the pages is drawn in its frame`, async ({ page }) => {
    await page.setViewportSize(SHOTS ? { width: 700, height: 2000 } : { width: 1400, height: 1000 });
    await open(page, at(format, WEBMAPS.simple));
    await expect(cards(page)).toHaveCount(3, { timeout: 30_000 });
    await expect(page.locator('main li [data-map]').first()).toBeAttached({ timeout: 60_000 });
    await expect(page.locator('main li [data-map="waiting"]')).toHaveCount(0, { timeout: 60_000 });
    await expect(page.locator('main li [data-map="failed"]')).toHaveCount(0);
    expect(await pictures(page).count()).toBeGreaterThan(0);
    // The map takes its place only: the rest of the page stays, with the legend and the credits of the map.
    const [first] = await cards(page).all();
    await expect(first as Locator).toContainText(/Zone 1/);
    await expect(first as Locator).toContainText(/Cartes\s: /);
    await expect(first as Locator).toContainText('de 15 à 30');
    if (!SHOTS) return;
    await page.waitForTimeout(1500);
    for (const [i, card] of (
      await page
        .locator('main li')
        .filter({ has: page.locator('[inert]') })
        .all()
    ).entries())
      await card.screenshot({ path: `${SHOTS}/${format}-${i + 1}.png` });
  });
