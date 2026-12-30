// The preview of a page with maps, against the fake services, then against the file of the real export engine.
import { type Block, convert, neutralLayer, newDefinition, newMapBlock } from '@mapstudio/core';
import { ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';
import { fileOf, HALF_MM, pictureOf, previewOf, shiftOf } from './printed.ts';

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

const RECT = { x: 20, y: 40, width: 150, height: 110 };
const map = (webmap: string): Block => ({
  ...newMapBlock('nord', { mode: 'free', slot: null, density: null, rect: RECT, rotation: 0, z: 1 }, webmap),
  alt: 'Carte du nord',
});
// Laid over the map: in the file, it comes from another print than the page below.
const OVER: Block = {
  ...{ id: 'note', type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'Une note sur la carte' }] }],
  placement: {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x: 30, y: 60, width: 60, height: 12 },
    rotation: 0,
    z: 2,
  },
};
const pageOf = (...blocks: Block[]) => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked' as const, text: 'Bilan' },
  pages: [{ id: 'page-1', grid: null, blocks }],
});
const opener = (page: Page) => page.getByRole('button', { name: 'Aperçu…', exact: true });
const preview = (page: Page) => page.getByRole('dialog', { name: 'Aperçu avant impression' });
const inState = (page: Page, state: string) => preview(page).locator(`[data-print="${state}"]`);
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(1, { timeout: 60_000 });
}
async function openPreview(page: Page) {
  await opener(page).focus();
  await page.keyboard.press('Enter');
  await expect(preview(page)).toBeVisible();
}

test('the printed map takes the place of its picture, once for each opening', async ({
  page,
  service,
  maps,
}, info) => {
  const note: Block = {
    ...OVER,
    text: [{ kind: 'body', align: 'left', runs: [{ text: 'Une note près de la carte' }] }],
    placement: {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 30, y: 200, width: 60, height: 12 },
      rotation: 0,
      z: 2,
    },
  };
  service.seed(ID, pageOf(map(WEBMAPS.simple), note));
  await open(page);
  const gate = Promise.withResolvers<void>();
  maps.before = (url) => (/GPServer.*(execute|submitJob)$/.test(url.pathname) ? gate.promise : undefined);
  await openPreview(page);
  await expect(inState(page, 'waiting')).toContainText('Aperçu en cours');
  await expect(inState(page, 'waiting').getByRole('img', { name: /^Carte du nord/ })).toBeVisible();
  gate.resolve();
  await expect(inState(page, 'printed')).toBeVisible({ timeout: 30_000 });
  await expect(preview(page).getByRole('status')).toHaveText('L’aperçu est prêt.');
  expect(maps.prints.map(({ format, webMap }) => [format, webMap.exportOptions.dpi])).toEqual([
    ['PNG32', 96],
  ]);
  await expectAccessible(page);
  await info.attach('preview', { body: await page.screenshot(), contentType: 'image/png' });

  // From the keyboard: the grey, then the sheet of a printer.
  const sheet = preview(page).getByRole('region', { name: 'Page imprimée' });
  await preview(page).getByRole('checkbox', { name: 'En gris' }).press('Space');
  await expect(sheet.locator('> div')).toHaveCSS('filter', 'grayscale(1)');
  // Of the crop marks only.
  const marks = sheet.locator('svg path[stroke-width="0.09"]');
  await expect(marks).toHaveCount(0);
  const before = await sheet.locator('> div').evaluate((element) => element.clientWidth);
  await preview(page)
    .getByRole('checkbox', { name: /^Avec les fonds perdus/ })
    .press('Space');
  await expect(marks).toHaveCount(1);
  // Still read by a screen reader.
  await expect(sheet.locator('[data-copy]', { hasText: 'Une note près de la carte' })).toHaveCount(1);
  // At least the band of the marks, on both sides.
  const added = (await sheet.locator('> div').evaluate((element) => element.clientWidth)) - before;
  expect(added).toBeGreaterThanOrEqual(Math.floor(convert(14, 'mm', 'px')));
  await expectAccessible(page);
  await info.attach('printer', { body: await page.screenshot(), contentType: 'image/png' });

  await page.keyboard.press('Escape');
  await expect(preview(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
  await openPreview(page);
  await expect(inState(page, 'printed')).toBeVisible();
  // Its data may have changed.
  expect(maps.prints).toHaveLength(2);
});

test('what would fail in the file is read in the frame, before any export', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(map(WEBMAPS.blend)));
  await open(page);
  await openPreview(page);
  await expect(inState(page, 'failed')).toContainText('mélange de couleurs que l’impression ne connaît pas', {
    timeout: 30_000,
  });
  await expect(preview(page).getByRole('status')).toContainText('mélange de couleurs');
  await expect(inState(page, 'failed').getByRole('img')).toHaveCount(0);
  expect(maps.prints).toEqual([]);
  await expectAccessible(page);
});

test('every page is there, and what stops a page that was never shown is told with its number', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, {
    ...pageOf(),
    pages: [
      { id: 'page-1', grid: null, blocks: [map(WEBMAPS.simple)] },
      { id: 'page-2', grid: null, blocks: [{ ...map(WEBMAPS.blend), id: 'sud', alt: 'Carte du sud' }] },
    ],
  });
  await open(page);
  await openPreview(page);
  await expect(preview(page).getByRole('group', { name: /^Page \d sur 2$/ })).toHaveCount(2);
  await expect(inState(page, 'printed')).toHaveCount(1, { timeout: 60_000 });
  await expect(inState(page, 'failed')).toHaveCount(1, { timeout: 60_000 });
  await expect(preview(page).getByRole('status')).toContainText(/Page 2\. .*mélange de couleurs/);
  await expect(preview(page).getByRole('status')).not.toContainText('Page 1.');
  expect(maps.prints).toHaveLength(1);
  await expectAccessible(page);
});

test('a map that comes late to another page does not have the first one printed again', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, {
    ...pageOf(),
    pages: [
      { id: 'page-1', grid: null, blocks: [map(WEBMAPS.simple)] },
      { id: 'page-2', grid: null, blocks: [{ ...map(WEBMAPS.blend), id: 'sud', alt: 'Carte du sud' }] },
    ],
  });
  const [asked, late, slow] = [0, 1, 2].map(() => Promise.withResolvers<void>());
  let sent = 0;
  maps.before = ({ pathname }) => {
    if (pathname.includes(WEBMAPS.blend)) return late?.promise;
    if (!/GPServer.*(execute|submitJob)$/.test(pathname)) return;
    sent++;
    asked?.resolve();
    return slow?.promise;
  };
  await open(page);
  await openPreview(page);
  await asked?.promise;
  // The page is composed again with the second map, while the first one is being printed.
  late?.resolve();
  await expect(inState(page, 'failed')).toHaveCount(1, { timeout: 60_000 });
  await expect(inState(page, 'waiting')).toHaveCount(1);
  slow?.resolve();
  await expect(inState(page, 'printed')).toHaveCount(1, { timeout: 60_000 });
  expect(sent).toBe(1);
  expect(maps.prints).toHaveLength(1);
});

test('what stops the export is told, though every map is printed', async ({ page, service }) => {
  const test = { is: 'period', period: { kind: 'year', year: 2024 } } as const;
  const layers = [{ ...neutralLayer('zones', ADDRESSES.zones), filters: [{ field: 'gone', test }] }];
  service.seed(ID, pageOf({ ...map(WEBMAPS.simple), layers } as Block));
  await open(page);
  await openPreview(page);
  await expect(inState(page, 'waiting')).toHaveCount(0, { timeout: 30_000 });
  const status = preview(page).getByRole('status');
  await expect(status).toContainText('Cette page ne peut pas être exportée ainsi.');
  await expect(status).toContainText('Zones');
  await expect(status).not.toContainText('est prêt');
  await expectAccessible(page);
});

test('a text under a map stops the export, and the preview says it', async ({ page, service }) => {
  const above = { ...map(WEBMAPS.simple), id: 'sud' };
  const placement = { mode: 'free', slot: null, density: null, rect: RECT, rotation: 0, z: 3 } as const;
  service.seed(ID, pageOf(map(WEBMAPS.simple), OVER, { ...above, placement }));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(2, { timeout: 60_000 });
  await openPreview(page);
  await expect(inState(page, 'printed')).toHaveCount(2, { timeout: 60_000 });
  await expect(preview(page).getByRole('status')).toContainText(
    'Cette page ne peut pas être exportée ainsi.',
  );
});

test('a print that fails is told, and asked again at the next opening', async ({ page, service, maps }) => {
  service.seed(ID, pageOf(map(WEBMAPS.simple)));
  await open(page);
  maps.fail.add('print');
  await openPreview(page);
  await expect(inState(page, 'failed')).toContainText('Cette carte ne sera pas imprimée', {
    timeout: 30_000,
  });
  maps.fail.clear();
  await page.keyboard.press('Escape');
  await openPreview(page);
  await expect(inState(page, 'printed')).toBeVisible({ timeout: 30_000 });
});

test('the preview, the screen and the file of the export engine show the same map at the same place', async ({
  page,
  context,
  service,
}, info) => {
  service.seed(ID, pageOf(map(WEBMAPS.simple), OVER));
  await open(page);
  const screen = await pictureOf(page, '[data-map="picture"]', RECT);

  await openPreview(page);
  await expect(inState(page, 'printed')).toBeVisible({ timeout: 30_000 });
  const printed = await pictureOf(page, '[data-print="printed"]', RECT);
  const seen = await previewOf(page);
  await page.keyboard.press('Escape');

  const engine = await context.newPage();
  const { pdf, drawn } = await fileOf(page, engine);
  for (const [name, body, contentType] of [
    ['file.pdf', Buffer.from(pdf), 'application/pdf'],
    ['file.png', drawn, 'image/png'],
    ['preview.png', seen, 'image/png'],
    ['screen.png', Buffer.from(screen, 'base64'), 'image/png'],
  ] as const)
    await info.attach(name, { body, contentType });

  const [one, two] = [seen.toString('base64'), drawn.toString('base64')];
  const pages = await shiftOf(engine, one, two);
  const maps = await shiftOf(engine, screen, printed);
  await info.attach('shifts', { body: JSON.stringify({ pages, maps }), contentType: 'application/json' });
  for (const shift of [pages, maps]) expect(Math.hypot(shift.x, shift.y)).toBeLessThan(HALF_MM);
  // The same drawing, but for the edges of its shapes.
  expect(pages.differs).toBeLessThan(0.02);
  // The measure sees one millimetre.
  for (const pair of [
    [one, two],
    [screen, printed],
  ] as const) {
    const { x } = await shiftOf(engine, ...pair, 4);
    expect(x).toBeGreaterThan(HALF_MM);
  }
});

test('a background undone, then two other maps chosen at once: the preview ends', async ({
  page,
  service,
}) => {
  const names = ['Un', 'Deux', 'Trois'];
  const maps = names.map((alt, i): Block => {
    const rect = { x: 20, y: 30 + i * 80, width: 100, height: 70 };
    return {
      ...newMapBlock(
        `m${i}`,
        { mode: 'free', rect, rotation: 0, z: i + 1, slot: null, density: null },
        WEBMAPS.simple,
      ),
      alt,
    };
  });
  service.seed(ID, pageOf(...maps));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(3, { timeout: 60_000 });
  const block = (name: string) => page.getByRole('button', { name: `Bloc ${name}`, exact: true });
  await block('Un').click();
  await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 60_000 });
  const settings = page.getByRole('complementary', { name: 'Réglages' });
  await settings.locator('summary', { hasText: 'Fond de carte' }).click();
  const none = settings.getByRole('button', { name: 'Aucun fond', exact: true });
  await none.click();
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(3000); // The live map is drawn without its background.
  await page.keyboard.press('Control+z');
  await block('Deux').click();
  await block('Trois').click();
  await openPreview(page);
  await expect(inState(page, 'printed')).toHaveCount(3, { timeout: 60_000 });
});

test.describe('a map that never comes', () => {
  const release = (page: Page) =>
    page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 77 })));
  test.beforeEach(async ({ page, service }) => {
    service.seed(ID, pageOf(map(WEBMAPS.simple)));
    // While a button is down, no map is drawn. Pressed as soon as the page listens: later, one may be opening already.
    await page.addInitScript(() => {
      const listen: (...given: Parameters<typeof document.addEventListener>) => void =
        document.addEventListener.bind(document);
      let isDown = true;
      listen('pointerup', () => {
        isDown = false;
      });
      document.addEventListener = (...given: Parameters<typeof listen>) => {
        listen(...given);
        if (isDown && given[0] === 'pointerdown')
          document.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77 }));
      };
    });
    await page.clock.install();
    await page.goto(`/e/${ID}`);
    await signIn(page);
  });
  const LATE = 'cette carte met trop de temps à se dessiner';

  test('the preview says it, and tries again', async ({ page }) => {
    await openPreview(page);
    await expect(inState(page, 'waiting')).toBeVisible();
    await page.clock.fastForward(90_000);
    await expect(inState(page, 'failed')).toContainText(LATE);
    await expectAccessible(page);
    await release(page);
    await preview(page).getByRole('button', { name: 'Réessayer', exact: true }).press('Enter');
    await expect(preview(page).getByRole('region', { name: 'Page imprimée' })).toBeFocused();
    await expect(inState(page, 'printed')).toBeVisible({ timeout: 60_000 });
  });
  test('an opening still under way then does not fail the next try', async ({ page }) => {
    let asked = 0;
    // The first time, the portal never answers.
    await page.route(`**/content/items/${WEBMAPS.simple}/data*`, (route) => {
      if (++asked > 1) return route.fallback();
    });
    await openPreview(page);
    await expect(inState(page, 'waiting')).toBeVisible();
    // The map begins to open late: its own time is not over when that of the preview is.
    await page.clock.fastForward(60_000);
    expect(asked).toBe(0);
    await release(page);
    await expect.poll(() => asked).toBe(1);
    await page.clock.fastForward(25_000);
    await expect(inState(page, 'failed')).toContainText(LATE);
    await page.clock.fastForward(20_000);
    await preview(page).getByRole('button', { name: 'Réessayer', exact: true }).press('Enter');
    await expect(inState(page, 'printed')).toBeVisible({ timeout: 60_000 });
  });
  test('the export says it, and tries again', async ({ page }) => {
    await page.route('**/api/definitions/*/exports', (route) =>
      route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
    );
    await page.getByRole('button', { name: 'Exporter…', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
    await dialog.getByRole('button', { name: 'Exporter', exact: true }).press('Enter');
    await expect(dialog.getByRole('status')).toContainText('Étape 2 sur 4');
    await page.clock.fastForward(90_000);
    await expect(dialog.getByRole('alert')).toContainText(LATE);
    await release(page);
    const file = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Réessayer', exact: true }).press('Enter');
    await file;
  });
});
