// The preview of a page with maps, against the fake services, then against the file of the real export engine.
import {
  type Block,
  convert,
  type ExportRequest,
  FORMATS,
  neutralLayer,
  newDefinition,
  newMapBlock,
} from '@mapstudio/core';
import { ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { exportPdf } from '../../render/src/export-pdf.ts';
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

const FAR = 8;
/**
 * How far the second picture is from the first one, in pixels: the shift that makes them the most alike, and what
 * still differs then, from 0 to 1. `moved`: a shift added to the second one, to see that the measure sees it.
 */
const shiftOf = (page: Page, first: string, second: string, moved = 0) =>
  page.evaluate(
    async ([first, second, moved, far]) => {
      const greyOf = async (base64: string) => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
        const { width, height } = image;
        const pen = new OffscreenCanvas(width, height).getContext('2d') as OffscreenCanvasRenderingContext2D;
        pen.fillStyle = '#ffffff';
        pen.fillRect(0, 0, width, height);
        pen.drawImage(image, 0, 0);
        const { data } = pen.getImageData(0, 0, width, height);
        const at = (x: number, y: number) => {
          const i = 4 * (y * width + x);
          return ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)) / 765;
        };
        return { width, height, at };
      };
      const [a, b] = [await greyOf(first), await greyOf(second)];
      const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
      let best = { x: Number.NaN, y: Number.NaN, differs: Number.POSITIVE_INFINITY };
      for (let dx = -far; dx <= far; dx++)
        for (let dy = -far; dy <= far; dy++) {
          let [sum, count] = [0, 0];
          for (let y = 2 * far; y < height - 2 * far; y += 2)
            for (let x = 2 * far; x < width - 2 * far; x += 2) {
              sum += Math.abs(a.at(x, y) - b.at(x + dx - moved, y + dy));
              count++;
            }
          if (sum / count < best.differs) best = { x: dx, y: dy, differs: sum / count };
        }
      return best;
    },
    [first, second, moved, FAR] as const,
  );
const HALF_MM = convert(0.5, 'mm', 'px');

test('the preview, the screen and the file of the export engine show the same map at the same place', async ({
  page,
  context,
  service,
}, info) => {
  service.seed(ID, pageOf(map(WEBMAPS.simple), OVER));
  await open(page);
  // Of the size of the frame, whatever the zoom of the page.
  const pictureOf = (selector: string) =>
    page.locator(`${selector} img`).evaluate(
      async (image: HTMLImageElement, [width, height]) => {
        await image.decode();
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d')?.drawImage(image, 0, 0, width, height);
        return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
      },
      [RECT.width, RECT.height].map((mm) => Math.round(convert(mm, 'mm', 'px'))) as [number, number],
    );
  const screen = await pictureOf('[data-map="picture"]');

  await openPreview(page);
  await expect(inState(page, 'printed')).toBeVisible({ timeout: 30_000 });
  const printed = await pictureOf('[data-print="printed"]');
  const sheet = preview(page).getByRole('region', { name: 'Page imprimée' }).locator('> div > div');
  const { x, y } = (await sheet.boundingBox()) ?? { x: 0, y: 0 };
  const { width, height } = FORMATS['a4-portrait'];
  const clip = { x, y, width: convert(width, 'mm', 'px'), height: convert(height, 'mm', 'px') };
  const seen = await page.screenshot({ clip });
  await page.keyboard.press('Escape');

  // What the application sends goes to the engine itself, in place of the service.
  let sent: ExportRequest | null = null;
  await page.route('**/api/definitions/*/exports', (route) => {
    sent = route.request().postDataJSON() as ExportRequest;
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  const file = page.waitForEvent('download', { timeout: 60_000 });
  await page
    .getByRole('dialog', { name: 'Exporter la page' })
    .getByRole('button', { name: 'Exporter', exact: true })
    .click();
  await file;
  const { document } = sent as unknown as ExportRequest;
  expect(document.files).toHaveLength(1);
  const engine = await context.newPage();
  await engine.goto('/render');
  const { signal } = new AbortController();
  const pdf = await exportPdf({ signal, open: (use) => use(engine) }, document, 'standard');
  // Written in JavaScript, without types.
  const reader = new URL('../../../scripts/pdf-checks/fidelity.mjs', import.meta.url).href;
  const { drawPdf } = await import(reader);
  const drawn: Buffer = await drawPdf(pdf, 96);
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
