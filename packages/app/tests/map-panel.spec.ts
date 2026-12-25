// The panel of a selected map, against the fake services: a style in one click, its settings, and what it refuses.
import {
  type BlockOf,
  type Indicator,
  type LayerPolicy,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type Renderer,
  type StyleSpec,
} from '@mapstudio/core';
import { REPAIRS, WAIT_TIME } from '@mapstudio/data/testing';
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
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

// The catalogue is what knows that this field is a ratio.
const RATIO: Indicator = {
  ...WAIT_TIME,
  ...{ id: 'ratio', measure: { kind: 'mean', field: 'ratio' } },
  source: { layerUrl: ADDRESSES.zones, label: 'Zones' },
};
test.beforeEach(({ portal }) => {
  portal.settings = () => ({ indicators: [RATIO] });
});

type Service = Parameters<Parameters<typeof test>[2]>[0]['service'];
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const button = (page: Page, name: string | RegExp) =>
  settings(page).getByRole('button', { name, exact: true });
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const slider = (page: Page, i: number) => settings(page).getByRole('slider', { name: `Limite ${i}` });
const select = (page: Page, label: string) =>
  settings(page).getByRole('button', { name: new RegExp(`(^| )${label}$`) });
async function pick(page: Page, label: string, option: string) {
  await select(page, label).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
const mapOf = (service: Service) =>
  service.definitions
    .get(ID)
    ?.definition.pages[0]?.blocks.find((block): block is BlockOf<'map'> => block.type === 'map');
const styleOf = (service: Service, key = 'zones') =>
  mapOf(service)?.layers.find((layer) => layer.key === key)?.style ?? null;
/** What the service keeps, once the page has sent what waits. */
const poll = <T>(page: Page, read: () => T) =>
  expect.poll(async () => {
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    return read();
  });
const kept = (page: Page, service: Service, key?: string) =>
  poll(page, () => styleOf(service, key)?.spec ?? null);

const block = (changes: Partial<BlockOf<'map'>> = {}, webmap = WEBMAPS.simple) => ({
  ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, webmap),
  ...{ alt: 'Zones', ...changes },
});
const pageOf = (map: BlockOf<'map'>) => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', blocks: [map] }],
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
}
const styled = (spec: StyleSpec, renderer: Renderer, edited = false) =>
  block({
    layers: [{ ...neutralLayer('zones', ADDRESSES.zones), style: { from: null, spec, renderer, edited } }],
  });
const FILL: Extract<Renderer, { type: 'simple' }>['symbol'] = {
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color: [214, 40, 40, 255],
};
const policy = (changes: Partial<LayerPolicy>): LayerPolicy => ({
  ...{ id: 'zones', version: 1, layer: ADDRESSES.zones, types: null, palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: true, showsProtected: [], ...changes },
});

test('nothing of the panel is asked for before a map is selected', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  const asked: string[] = [];
  page.on('request', (request) => void asked.push(request.url()));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(1, { timeout: 30_000 });
  const ofPanel = () => asked.filter((url) => /MapPanel/.test(url)).length;
  expect(ofPanel()).toBe(0);
  await page.getByRole('button', { name: 'Bloc Zones', exact: true }).click();
  await expect.poll(ofPanel).toBeGreaterThan(0);
});

test('a map selected before it is drawn: the panel says so, then comes without another click', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(block()));
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  maps.before = ({ pathname }) => (/\/content\/items\/\w+\/data$/.test(pathname) ? held : undefined);
  await page.goto(`/e/${ID}`);
  await signIn(page);
  const frame = page.getByRole('button', { name: 'Bloc Zones', exact: true });
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await frame.click();
  await expect(frame).toHaveAttribute('aria-pressed', 'true');
  await expect(settings(page)).toContainText('La carte arrive…', { timeout: 30_000 });
  await expect(select(page, 'Couche')).toHaveCount(0);
  release();
  await expect(select(page, 'Couche')).toBeVisible({ timeout: 30_000 });
});

test('a field, a suggestion: the map is styled, in one step of undo', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  const map = page.locator('[data-map]');
  const before = await map.screenshot();
  await expect(button(page, 'Rendu d’origine')).toHaveAttribute('aria-pressed', 'true');
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  await expect(settings(page)).toContainText('valeurs inventées');
  await button(page, 'Classes de couleurs 1').click();
  await expect(announced(page)).toHaveText('Style appliqué : Classes de couleurs 1', { timeout: 15_000 });
  await kept(page, service).toMatchObject({ type: 'classes', field: 'ratio' });
  // The hidden layer over this one keeps its place.
  expect(mapOf(service)?.layers.map(({ key }) => key)).toEqual(['zones', 'repairs']);
  await expect.poll(async () => (await map.screenshot()).equals(before)).toBe(false);
  await expect(button(page, 'Classes de couleurs 1')).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('Control+z');
  await expect(announced(page)).toHaveText('Annulé : changer le style d’une couche');
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Rien à annuler');

  await page.keyboard.press('Control+Shift+z');
  await button(page, 'Rendu d’origine').click();
  await poll(page, () => styleOf(service)).toBeNull();
});

test('the eight types one after the other: each is drawn, without a setting that it does not use', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs');
  await button(page, 'Symboles proportionnels 1').click();
  await kept(page, service).toMatchObject({ type: 'size' });
  const labels = ['Méthode', 'Nombre de classes', 'Champ de la couleur', 'Diviser par'];
  const shown = async () => {
    const found = [];
    for (const label of labels) if (await select(page, label).count()) found.push(label);
    return found;
  };
  expect(await shown()).toEqual(['Diviser par']);
  for (const [name, type, renderer, uses] of [
    ['Classes de couleurs', 'classes', 'classBreaks', ['Méthode', 'Nombre de classes', 'Diviser par']],
    ['Dégradé de couleurs', 'gradient', 'classBreaks', ['Diviser par']],
    ['Taille et couleur', 'color-size', 'classBreaks', ['Champ de la couleur', 'Diviser par']],
    ['Densité de points', 'dot-density', 'dotDensity', []],
    ['Catégories', 'categories', 'uniqueValue', []],
    ['Symbole unique', 'single', 'simple', []],
  ] as const) {
    await pick(page, 'Type', name);
    await kept(page, service).toMatchObject({ type });
    expect(styleOf(service)?.renderer.type, type).toBe(renderer);
    expect(await shown(), type).toEqual(uses);
    await expect(settings(page).getByRole('alert')).toHaveCount(0);
  }
  // Points only.
  await pick(page, 'Couche', 'Repairs');
  await pick(page, 'Champ à montrer', 'Parts');
  await button(page, /^Symboles proportionnels/)
    .first()
    .click();
  await kept(page, service, 'repairs').toMatchObject({ type: 'size' });
  await pick(page, 'Type', 'Carte de chaleur');
  await kept(page, service, 'repairs').toMatchObject({ type: 'heatmap' });
  expect(styleOf(service, 'repairs')?.renderer.type).toBe('heatmap');
  expect(await shown()).toEqual([]);
});

test('a count in filled areas is told under its setting, and a button puts it right', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs');
  await button(page, 'Symboles proportionnels 1').click();
  await kept(page, service).toMatchObject({ type: 'size' });
  await pick(page, 'Type', 'Classes de couleurs');
  await expect(settings(page)).toContainText('Un nombre dans des zones remplies trompe');
  await expect(button(page, 'Diviser par « Area »')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await settings(page).getByRole('note').getByRole('button', { name: 'Symboles proportionnels' }).click();
  await kept(page, service).toMatchObject({ type: 'size', normalise: null });
  await expect(settings(page)).not.toContainText('Un nombre dans des zones remplies trompe');
});

test('a limit moves with the keyboard up to its neighbour, and with the pointer', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  await button(page, 'Classes de couleurs 1').click();
  await expect(slider(page, 4)).toBeVisible({ timeout: 15_000 });
  const values = () =>
    settings(page)
      .getByRole('slider')
      .evaluateAll((all) => all.map((one) => Number(one.getAttribute('aria-valuenow'))));
  const [first = 0, second = 0] = await values();
  await slider(page, 1).focus();
  await page.keyboard.press('End');
  const [stopped = 0] = await values();
  expect(stopped).toBeGreaterThan(first);
  expect(stopped).toBeLessThan(second);
  await expect(slider(page, 1)).toHaveAttribute('aria-valuetext', `${stopped}`.replace('.', ','));
  await page.keyboard.press('ArrowRight');
  expect((await values())[0]).toBe(stopped);
  await kept(page, service).toMatchObject({ method: 'manual', classes: 5 });
  expect(styleOf(service)?.spec?.limits?.[0]).toBe(stopped);
  await expect(select(page, 'Méthode')).toContainText('Manuelle');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await values())[0]).toBe(first);

  const box = await slider(page, 4).boundingBox();
  if (!box) throw new Error('No cursor');
  const [before = 0] = (await values()).slice(3);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await values())[3]).toBeGreaterThan(before);
  await kept(page, service).toMatchObject({ method: 'manual' });
  // One gesture, one step.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await values())[3]).toBe(before);

  const field = settings(page).getByRole('textbox', { name: 'Limite 1' });
  await field.fill(`${second + 1}`.replace('.', ','));
  await expect(settings(page)).toContainText('sans les atteindre');
  await field.fill(`${second - 0.5}`.replace('.', ','));
  await field.press('Enter');
  await poll(page, () => styleOf(service)?.spec?.limits?.[0]).toBe(second - 0.5);
});

test('a panel closed while a style is computed changes nothing later', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked = 0;
  await page.route(/FeatureServer\/0\/query/, async (route) => {
    asked++;
    await held;
    await route.fallback().catch(() => {});
  });
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  await button(page, 'Classes de couleurs 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  await expect.poll(() => asked).toBeGreaterThan(0);
  // From the panel, Escape is not a deselection.
  await page.getByRole('button', { name: 'Bloc Zones', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(select(page, 'Couche')).toHaveCount(0);
  release();
  await page.waitForTimeout(1500);
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toContainText('Rien à annuler');
});

test('a layer without the field of its style says so, and offers two ways out', async ({ page, service }) => {
  service.seed(
    ID,
    pageOf(styled({ ...neutralSpec('classes'), field: 'old_ratio' }, { type: 'simple', symbol: FILL })),
  );
  await open(page);
  await expect(settings(page)).toContainText('Champs changés');
  await button(page, 'Choisir un autre champ').click();
  await expect(select(page, 'Champ à montrer')).toBeFocused();
  await settings(page).getByRole('alert').getByRole('button', { name: 'Rendu d’origine' }).click();
  await poll(page, () => styleOf(service)).toBeNull();
  await expect(settings(page)).not.toContainText('Champs changés');
});

test('« Actualiser » says that it erases what was changed by hand', async ({ page, service }) => {
  const spec: StyleSpec = { ...neutralSpec('classes'), field: 'ratio' };
  const renderer: Renderer = {
    ...{ type: 'classBreaks', field: 'ratio', minValue: 0 },
    classBreakInfos: [30, 60].map((classMaxValue) => ({ classMaxValue, label: '', symbol: FILL })),
  };
  service.seed(ID, pageOf(styled(spec, renderer, true)));
  await open(page);
  await expect(settings(page)).toContainText('retouchés à la main');
  await expect(button(page, 'Actualiser')).toHaveCount(0);
  await button(page, 'Actualiser et effacer les retouches').click();
  await expect(announced(page)).toHaveText('Style actualisé', { timeout: 15_000 });
  await poll(page, () => styleOf(service)?.edited).toBe(false);
  await expect(settings(page)).not.toContainText('retouchés à la main');
  await button(page, 'Actualiser').click();
  await expect(announced(page)).toHaveText('Rien de nouveau dans les données', { timeout: 15_000 });
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toHaveText('Annulé : actualiser le style d’une couche');
  await poll(page, () => styleOf(service)).toMatchObject({ edited: true, renderer });
});

test('what a policy refuses is not there, and a protected layer cannot be styled', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => ({
    policies: [
      policy({
        types: ['classes', 'single'],
        palettes: ['sequential'],
        filterFields: ['size'],
        expert: false,
      }),
    ],
    indicators: [
      RATIO,
      { ...REPAIRS, disclosureThreshold: 5, source: { layerUrl: ADDRESSES.repairs, label: 'Repairs' } },
    ],
  });
  service.seed(ID, pageOf(block()));
  await open(page);
  await expect(settings(page)).toContainText('La politique de cette couche limite les styles.');
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  await expect(button(page, /^Classes de couleurs/).first()).toBeVisible();
  await expect(button(page, /^Dégradé/)).toHaveCount(0);
  await button(page, /^Classes de couleurs/)
    .first()
    .click();
  await kept(page, service).toMatchObject({ type: 'classes' });
  await select(page, 'Type').click();
  await expect(page.getByRole('option')).toHaveText(['Symbole unique', 'Classes de couleurs']);
  await page.keyboard.press('Escape');
  await select(page, 'Couleurs').click();
  await expect(page.getByRole('option')).toHaveText(['Du clair au foncé', 'Du foncé au clair']);
  await page.keyboard.press('Escape');
  await pick(page, 'Couche', 'Repairs');
  await expect(settings(page)).toContainText('masque les petits nombres de cette couche');
  await expect(select(page, 'Champ à montrer')).toHaveCount(0);
});

test('a filter, the legend and the labels of a layer', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await settings(page).getByText('Réglages avancés').click();
  await settings(page).getByText('Filtres de la couche').click();
  await pick(page, 'Champ du filtre', 'Repairs per 100 bicycles');
  await pick(page, 'Garder', 'Les nombres entre deux bornes');
  await settings(page).getByRole('textbox', { name: 'À partir de' }).fill('40');
  await settings(page).getByRole('textbox', { name: 'Jusqu’à' }).fill('10');
  await button(page, 'Filtrer').click();
  await expect(settings(page)).toContainText('La première borne dépasse la seconde.');
  await settings(page).getByRole('textbox', { name: 'Jusqu’à' }).fill('50,5');
  await button(page, 'Filtrer').click();
  const filters = () => mapOf(service)?.layers.find(({ key }) => key === 'zones')?.filters;
  await poll(page, filters).toEqual([{ field: 'ratio', test: { is: 'between', from: 40, to: 50.5 } }]);
  await button(page, 'Retirer le filtre : Repairs per 100 bicycles : de 40 à 50,5').click();
  await poll(page, filters).toEqual([]);
  await pick(page, 'Légende', 'À droite de la carte');
  await poll(page, () => mapOf(service)?.decor.legend).toBe('right');
  await settings(page).locator('summary').filter({ hasText: 'Étiquettes' }).click();
  await pick(page, 'Étiquettes', 'Sans étiquettes');
  await poll(page, () => mapOf(service)?.layers.find(({ key }) => key === 'zones')?.labels).toBe('none');
});

test('is accessible, with every section unfolded, also at 200 %', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await expectAccessible(page);
  await pick(page, 'Champ à montrer', 'Repairs');
  await button(page, 'Symboles proportionnels 1').click();
  await kept(page, service).toMatchObject({ type: 'size' });
  await pick(page, 'Type', 'Classes de couleurs');
  await expect(slider(page, 1)).toBeVisible({ timeout: 15_000 });
  await settings(page).getByText('Réglages avancés').click();
  for (const name of ['Fond de carte', 'Filtres de la couche', 'Rendu', 'Étiquettes'])
    await settings(page).locator('details details > summary').filter({ hasText: name }).click();
  await expectAccessible(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await expectAccessible(page);
  expect(await settings(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
});
