// The maps of the editor, against the fake services: live or a picture, moved, chosen, and what is said when one fails.
import {
  type Block,
  type BlockOf,
  type Definition,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
  type SlotId,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ maps: Maps; sdk: string[] }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
  // The files of the maps that the page asked for.
  sdk: [
    async ({ context }, use) => {
      const asked: string[] = [];
      context.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/sdk/')) asked.push(pathname);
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
test.describe.configure({ timeout: 90_000 });
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

const map = (name: string, webmap: string | null, order: number, slot: SlotId = 'main'): Block => ({
  ...newMapBlock(name.toLowerCase(), { mode: 'grid', slot, order, span: null }, webmap),
  alt: name,
});
const NOTE: Block = {
  ...{ id: 'note', type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'À côté' }] }],
  placement: { mode: 'grid', slot: 'side', order: 0, span: null },
};
const pageOf = (...blocks: Block[]) => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', grid: null, blocks }],
});
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const warnings = (page: Page) => settings(page).getByRole('status').first();
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const mapIn = (page: Page, name: string) => page.locator(`[data-block="${name.toLowerCase()}"] [data-map]`);
const frame = (page: Page, name: string) => button(page, `Bloc ${name}`);
const inState = (page: Page, state: string) => page.locator(`[data-map="${state}"]`);

/** How many maps of the SDK the page holds, and the most that it ever held. */
async function watchViews(page: Page) {
  await page.addInitScript(() => {
    const views = { now: 0, most: 0 };
    Object.assign(window, { views });
    new MutationObserver(() => {
      views.now = document.querySelectorAll('.esri-view-surface').length;
      views.most = Math.max(views.most, views.now);
    }).observe(document, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { views: { now: number; most: number } }).views);
}
/** How many times a web map was read. */
const opened = async (maps: Maps) =>
  maps.requests.filter(({ url }) => /\/content\/items\/\w+\/data$/.test(url)).length;
/** Holds a block, or its handle, and moves it. */
async function grab(page: Page, name: string, by: { x: number; y: number }, part = '') {
  if (part) await frame(page, name).click();
  const box = await (part ? page.locator(part) : frame(page, name)).boundingBox();
  if (!box) throw new Error(`No ${name}`);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by.x, y + by.y, { steps: 5 });
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
  await expect(button(page, 'Carte')).toBeVisible();
}

test('four maps become pictures one after the other, and the two chosen last are live', async ({
  page,
  service,
  maps,
}) => {
  service.seed(
    ID,
    pageOf(
      map('Zones', WEBMAPS.simple, 0),
      map('Rondes', WEBMAPS.groups, 1),
      map('Ateliers', WEBMAPS.cluster, 2),
      map('Fond', null, 3),
      NOTE,
    ),
  );
  const views = await watchViews(page);
  await open(page);
  // The person begins to drag a block while the maps are being prepared: the one that has begun ends, no other begins.
  await expect(inState(page, 'picture')).not.toHaveCount(0, { timeout: 30_000 });
  await grab(page, 'À côté', { x: 60, y: 20 });
  const begun = await opened(maps);
  await page.waitForTimeout(1500);
  expect(await opened(maps)).toBe(begun);
  expect(begun).toBeLessThan(3);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await expect(inState(page, 'picture')).toHaveCount(4, { timeout: 60_000 });
  expect((await views()).now).toBe(0);
  await expect(settings(page)).toContainText('Quatre cartes au plus');
  await expect(button(page, 'Carte')).toBeDisabled();
  await expect(warnings(page)).toHaveText('');

  for (const name of ['Zones', 'Rondes', 'Ateliers']) {
    await frame(page, name).click();
    await expect(mapIn(page, name)).toHaveAttribute('data-map', 'live', { timeout: 30_000 });
  }
  await expect(mapIn(page, 'Zones')).toHaveAttribute('data-map', 'picture');
  await expect(inState(page, 'live')).toHaveCount(2);
  expect(await views()).toEqual({ now: 2, most: 2 });

  // The size of a live map changes once the person has let go.
  const surface = mapIn(page, 'Ateliers').locator('.esri-view-surface');
  const sizeOf = async () => (await surface.boundingBox())?.height ?? 0;
  const before = await sizeOf();
  await grab(page, 'Ateliers', { x: 0, y: 60 }, '[data-handle]');
  await page.waitForTimeout(300);
  expect(await sizeOf()).toBeCloseTo(before, 0);
  await page.mouse.up();
  await expect.poll(sizeOf).toBeGreaterThan(before + 20);
});

test('a map stored by version 2 is drawn as before, and one of version 3 with its own drawing', async ({
  page,
  service,
}) => {
  const own = map('Style', WEBMAPS.simple, 0) as BlockOf<'map'>;
  const renderer: Renderer = {
    type: 'simple',
    symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [214, 40, 40, 255] },
  };
  own.basemap.source = { from: 'none' };
  own.layers = [
    {
      ...neutralLayer('zones', ADDRESSES.zones),
      style: { from: null, spec: neutralSpec('single'), renderer, edited: false },
    },
  ];
  // As the first application with maps wrote it.
  const { id, type, mode, alt, webmap, extent, placement } = own;
  const old = { ...{ id, type, mode, alt, webmap, extent, placement }, style: null } as unknown as Block;
  /** The share of the picture that is in the red of the style, and its mean colour. */
  const look = async (name: string) => {
    const picture = mapIn(page, name).locator('img');
    await expect(picture).toBeVisible({ timeout: 60_000 });
    return picture.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
      const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const sum = [0, 0, 0];
      let red = 0;
      for (let at = 0; at < data.length; at += 4) {
        const [r = 0, g = 0, b = 0] = data.subarray(at, at + 3);
        for (const [i, one] of [r, g, b].entries()) sum[i] = (sum[i] ?? 0) + one;
        if (Math.abs(r - 214) + Math.abs(g - 40) + Math.abs(b - 40) < 30) red++;
      }
      const pixels = data.length / 4;
      return { red: red / pixels, mean: sum.map((one) => Math.round(one / pixels)) };
    });
  };
  const looks = [];
  // An older map has nothing around it, but its credits.
  const decor = { legend: 'none', scaleBar: false, north: false, locator: false } as const;
  const bare: Block = { ...(map('Style', WEBMAPS.simple, 0) as BlockOf<'map'>), decor };
  for (const definition of [
    pageOf(bare),
    { ...pageOf(old), schemaVersion: 2 } as unknown as Definition,
    pageOf(own),
  ]) {
    service.seed(ID, definition);
    if (looks.length === 0) await open(page);
    else await page.reload();
    looks.push(await look('Style'));
  }
  const [now, before, styled] = looks;
  expect(before).toEqual(now);
  expect(before?.red).toBe(0);
  expect(styled?.red).toBeGreaterThan(0.1);
});

test('a map is chosen, moved with the keyboard, and undone in one step', async ({
  page,
  service,
  maps,
  sdk,
}) => {
  // A name without a space stays in its frame.
  maps.addWebMap(`simple_${'without_a_space_'.repeat(5)}`, {});
  service.seed(ID, pageOf());
  await open(page);
  await button(page, 'Texte').click();
  await page.keyboard.press('Escape');
  expect(sdk).toEqual([]);

  await button(page, 'Carte').click();
  await expect(page.getByRole('heading', { name: 'Carte' })).toBeFocused();
  await expect(button(page, 'Synthetic map: simple')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('textbox', { name: 'Chercher une carte du Portal' }).fill('nothing like it');
  await expect(settings(page)).toContainText('Aucune carte trouvée');
  await page.getByRole('textbox', { name: 'Chercher une carte du Portal' }).fill('simple');
  await expect(settings(page).getByText('without_a_space')).toBeVisible();
  expect(await settings(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
  await button(page, 'Synthetic map: simple').press('Enter');
  await expect(announced(page)).toHaveText('Bloc Synthetic map: simple inséré');
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
  await expect(settings(page).getByRole('textbox', { name: 'Texte alternatif' })).toHaveValue(
    'Synthetic map: simple',
  );

  await button(page, 'Déplacer la carte').press('Enter');
  await expect(page.locator('[data-moving]')).toBeVisible();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1);
  await expectAccessible(page);
  await page.keyboard.press('+');
  await expect(announced(page)).toContainText('Carte déplacée, échelle 1 : ');
  // Held down: one move, so one step.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  for (const label of ['déplacer la carte', 'déplacer la carte', 'insérer un bloc']) {
    await page.keyboard.press('Control+z');
    await expect(announced(page)).toContainText(`Annulé : ${label}`);
  }
  await page.keyboard.press('Control+Shift+z');
  await frame(page, 'Synthetic map: simple').click();
  await button(page, 'Déplacer la carte').press('Enter');
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-moving]')).toHaveCount(0);
  await expect(frame(page, 'Synthetic map: simple')).toBeFocused();
});

test('an undo that brings back a map while another one is chosen: never five', async ({ page, service }) => {
  service.seed(
    ID,
    pageOf(map('Un', null, 0), map('Deux', null, 1), map('Trois', null, 2), map('Quatre', null, 3)),
  );
  await open(page);
  await frame(page, 'Quatre').click();
  await page.keyboard.press('Delete');
  await button(page, 'Carte').click();
  await expect(button(page, 'Synthetic map: simple')).toBeVisible();
  await button(page, 'Annuler (Ctrl+Z)').click();
  await expect(page.locator('[data-map]')).toHaveCount(4);
  await button(page, 'Synthetic map: simple').click();
  await expect(announced(page)).toContainText('Quatre cartes au plus');
  await expect(page.locator('[data-map]')).toHaveCount(4);
});

test('a map that fails says why, keeps the page usable, and opens again', async ({ page, service, maps }) => {
  service.seed(ID, pageOf(map('Zones', WEBMAPS.simple, 0), map('Rondes', WEBMAPS.foreign, 1)));
  maps.fail.add('webmap');
  await open(page);
  await expect(inState(page, 'failed')).toHaveCount(2, { timeout: 30_000 });
  await expect(warnings(page)).toContainText('Bloc Zones : La carte ne répond pas. Réessayez');
  await expectAccessible(page);
  maps.fail.delete('webmap');
  await button(page, 'Réessayer').click();
  await expect(inState(page, 'picture')).toHaveCount(2, { timeout: 30_000 });
  // One layer comes from a server that MapStudio does not know.
  await expect(warnings(page)).toContainText('Bloc Rondes : La couche');
  await expect(warnings(page)).not.toContainText('Zones');
  await expect(button(page, 'Réessayer')).toBeVisible();
});

test('a map that takes long says so after ten seconds, while the page is still edited', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(map('Zones', WEBMAPS.simple, 0), NOTE));
  const held = Promise.withResolvers<void>();
  maps.before = (url) => (/FeatureServer/.test(url.pathname) ? held.promise : undefined);
  await open(page);
  await expect(mapIn(page, 'Zones')).toHaveText('La carte arrive…');
  await expect(mapIn(page, 'Zones')).toHaveText(/charge encore/, { timeout: 15_000 });
  await frame(page, 'À côté').press('Delete');
  await expect(page.locator('[data-block="note"]')).toHaveCount(0);
  await expect(mapIn(page, 'Zones')).toHaveAttribute('data-map', 'waiting');
  held.resolve();
  // The block that is left is the one selected.
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
});

test('what a drag still does after an undo is no step of its own', async ({ page, service }) => {
  service.seed(ID, pageOf(map('Zones', WEBMAPS.simple, 0)));
  await open(page);
  await frame(page, 'Zones').click();
  await button(page, 'Déplacer la carte').click();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  const box = await mapIn(page, 'Zones').boundingBox();
  if (!box) throw new Error('No map');
  // As on a slow machine, where the map learns of the last moves after the key.
  await page.mouse.move(box.x + 60, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 50, { steps: 6 });
  await page.waitForTimeout(100);
  await page.keyboard.press('Control+z');
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(announced(page)).toContainText('Annulé : déplacer la carte');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Rien à annuler');
  // The next one counts.
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect(announced(page)).toContainText('Carte déplacée');
});

test('a drag goes on through a key that undoes nothing', async ({ page, service }) => {
  service.seed(ID, pageOf(map('Zones', WEBMAPS.simple, 0)));
  await open(page);
  await frame(page, 'Zones').click();
  await button(page, 'Déplacer la carte').click();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  const box = await mapIn(page, 'Zones').boundingBox();
  if (!box) throw new Error('No map');
  await page.mouse.move(box.x + 60, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 40, { steps: 6 });
  await page.keyboard.press('Control');
  await page.keyboard.press('Control+c');
  await page.waitForTimeout(500);
  // Still the same gesture.
  await expect(announced(page)).not.toContainText('Carte déplacée');
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(announced(page)).toContainText('Carte déplacée');
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Annulé : déplacer la carte');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Rien à annuler');
});

test('an undo right after a drag takes back that drag, and a map that the browser drops opens again', async ({
  page,
  service,
}) => {
  await page.addInitScript(() => {
    const contexts: WebGL2RenderingContext[] = [];
    const own = HTMLCanvasElement.prototype.getContext as (...given: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...given: unknown[]) {
      const context = own.apply(this, given);
      if (context instanceof WebGL2RenderingContext) contexts.push(context);
      return context;
    } as never;
    const dropAll = () => {
      for (const context of contexts) context.getExtension('WEBGL_lose_context')?.loseContext();
    };
    Object.assign(window, { dropAll });
  });
  service.seed(ID, pageOf(map('Zones', WEBMAPS.simple, 0)));
  await open(page);
  await frame(page, 'Zones').click();
  await button(page, 'Déplacer la carte').click();
  await expect(page.locator('[data-moving] :focus')).toHaveCount(1, { timeout: 30_000 });
  const box = await mapIn(page, 'Zones').boundingBox();
  if (!box) throw new Error('No map');
  const drag = async () => {
    await page.mouse.move(box.x + 60, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 100, box.y + 50, { steps: 6 });
    await page.mouse.up();
  };
  await drag();
  await expect(announced(page)).toContainText('Carte déplacée');
  // It still slides.
  await drag();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(1000);
  // Two steps, and nothing was added after the first undo.
  await expect(announced(page)).toContainText('Annulé : déplacer la carte');
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Annulé : déplacer la carte');
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Rien à annuler');

  await page.evaluate(() => (window as unknown as { dropAll: () => void }).dropAll());
  await expect(inState(page, 'failed')).toHaveCount(1);
  await expect(warnings(page)).toContainText('Bloc Zones : Le navigateur a cessé de dessiner cette carte');
  await button(page, 'Réessayer').click();
  await expect(inState(page, 'live')).toHaveCount(1, { timeout: 30_000 });
});
