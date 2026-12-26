// The panel of a selected map, against the fake services: a style in one click, its settings, and what it refuses.
import {
  type BlockOf,
  type Indicator,
  type LayerPolicy,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  type PageTheme,
  type Renderer,
  resolve,
  SKINS,
  type Statistics,
  type StyleSpec,
  themeOf,
} from '@mapstudio/core';
import { REPAIRS, WAIT_TIME } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { layerAt } from './arcgis/layers.ts';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, flick, listbox } from './fixtures.ts';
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
  settings(page).getByRole('combobox', { name: new RegExp(`(^| )${label}$`) });
async function pick(page: Page, label: string, option: string) {
  await select(page, label).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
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
  pages: [{ id: 'page-1', grid: null, blocks: [map] }],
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
  // The hidden layer over this one gets no setting.
  expect(mapOf(service)?.layers.map(({ key }) => key)).toEqual(['zones']);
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

test('a style chosen in the panel is the one of the exported file', async ({ page, service, maps }) => {
  service.seed(ID, pageOf(block()));
  await page.route('**/api/definitions/*/exports', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
  );
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  await button(page, 'Classes de couleurs 1').click();
  await expect(announced(page)).toHaveText('Style appliqué : Classes de couleurs 1', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  const file = page.waitForEvent('download', { timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
  await file;
  const chosen = styleOf(service)?.renderer;
  if (chosen?.type !== 'classBreaks') throw new Error('No classes');
  const printed = maps.prints.at(-1)?.webMap.operationalLayers.find(({ id }) => id === 'zones');
  const { renderer } = printed?.layerDefinition?.drawingInfo ?? {};
  const classesOf = ({ classBreakInfos }: typeof chosen) =>
    classBreakInfos.map(({ classMaxValue, symbol }) => [classMaxValue, symbol.color]);
  expect(classesOf(renderer as typeof chosen)).toEqual(classesOf(chosen));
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
  // Released before the screen has drawn the move.
  await flick(slider(page, 4), [0.5, 0.5], [0.5 + 25 / box.width, 0.5]);
  await expect.poll(async () => (await values())[3]).toBeGreaterThan(before);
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

test('the colours of the page follow its skin; a palette that was chosen stays, and may be taken again', async ({
  page,
  service,
}) => {
  const drawn = (spec: StyleSpec, statistics: Statistics, theme: string) =>
    resolve(spec, statistics, { geometry: 'polygon', fields: [] }, themeOf(theme, SKINS) as PageTheme);
  const single = neutralSpec('single');
  const classes: StyleSpec = { ...neutralSpec('classes'), field: 'ratio', breaks: 'fixed' };
  const found: Statistics = { kind: 'classes', limits: [11, 27, 60], min: 1, max: 99 };
  const layer = (key: 'zones' | 'repairs', spec: StyleSpec, statistics: Statistics) => ({
    ...neutralLayer(key, ADDRESSES[key]),
    style: { from: null, spec, renderer: drawn(spec, statistics, 'editorial@1'), edited: false },
  });
  service.seed(
    ID,
    pageOf(block({ layers: [layer('zones', classes, found), layer('repairs', single, { kind: 'none' })] })),
  );
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Bloc Zones', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page
    .getByRole('radiogroup', { name: 'Habillage' })
    .getByRole('radio', { name: 'Institutionnel', exact: true })
    .click();
  await poll(page, () => styleOf(service, 'repairs')?.renderer).toEqual(
    drawn(single, { kind: 'none' }, 'institutional@1'),
  );
  expect(styleOf(service)?.renderer).toEqual(drawn(classes, found, 'editorial@1'));

  await page.getByRole('button', { name: 'Bloc Zones', exact: true }).click();
  await expect(select(page, 'Couche')).toBeVisible({ timeout: 30_000 });
  await expect(settings(page)).toContainText('n’a pas les couleurs de l’habillage');
  await expectAccessible(page);
  await button(page, 'Prendre les couleurs de l’habillage').click();
  await poll(page, () => styleOf(service)?.renderer).toEqual(drawn(classes, found, 'institutional@1'));
  expect(styleOf(service)?.spec).toEqual(classes);
  await expect(button(page, 'Prendre les couleurs de l’habillage')).toHaveCount(0);

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await poll(page, () => styleOf(service, 'repairs')?.renderer).toEqual(
    drawn(single, { kind: 'none' }, 'editorial@1'),
  );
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
  await expect(listbox(page).getByRole('option')).toHaveText(['Symbole unique', 'Classes de couleurs']);
  await page.keyboard.press('Escape');
  await select(page, 'Couleurs').click();
  await expect(listbox(page).getByRole('option')).toHaveText(['Du clair au foncé', 'Du foncé au clair']);
  await page.keyboard.press('Escape');
  await pick(page, 'Couche', 'Repairs');
  await expect(settings(page)).toContainText('masque les petits nombres de cette couche');
  await expect(select(page, 'Champ à montrer')).toHaveCount(0);
});

test('a layer that only an old version protects: neither its limits, its labels nor its numbers', async ({
  page,
  portal,
  service,
  maps,
}) => {
  const source = { layerUrl: ADDRESSES.zones, label: 'Zones' };
  portal.versions = [{ content: { ...REPAIRS, id: 'old', source, disclosureThreshold: 5 }, retired: true }];
  // Styled before the threshold: the panel would count what each class holds.
  service.seed(ID, pageOf(styled(CLASSES, drawn('ratio'))));
  await open(page);
  await expect(settings(page)).toContainText('masque les petits nombres de cette couche');
  await expect(settings(page).getByRole('slider')).toHaveCount(0);
  await expect(select(page, 'Champ à montrer')).toHaveCount(0);
  await expect(settings(page).getByText('Étiquettes')).toHaveCount(0);
  // Another layer of the map can be read, once the panel has had the time to ask.
  await pick(page, 'Couche', 'Repairs');
  await expect(select(page, 'Champ à montrer')).toBeVisible();
  const isCount = ({ url, params }: (typeof maps.requests)[number]) =>
    url.endsWith('/generateRenderer') || !!params.outStatistics;
  expect(maps.requests.filter(isCount)).toEqual([]);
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
  await pick(page, 'Étiquettes montrées', 'Sans étiquettes');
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
  for (const name of ['Filtres de la couche', 'Rendu', 'Étiquettes'])
    await settings(page).locator('details details > summary').filter({ hasText: name }).click();
  await settings(page).locator('summary').filter({ hasText: 'Fond de carte' }).click();
  await expectAccessible(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await expectAccessible(page);
  expect(await settings(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
});

const textbox = (page: Page, name: string) => settings(page).getByRole('textbox', { name, exact: true });
const tool = (page: Page, name: RegExp) =>
  page.getByRole('toolbar', { name: 'Outils de la page' }).getByRole('button', { name });
const CLASSES: StyleSpec = { ...neutralSpec('classes'), field: 'ratio' };
const drawn = (field: string): Renderer => ({
  ...{ type: 'classBreaks', field, minValue: 0 },
  classBreakInfos: [15, 30, 40, 50, 60].map((classMaxValue) => ({ classMaxValue, label: '', symbol: FILL })),
});
/** The questions asked from now on about the values of the zones wait, until `free`. `release` lets them go. */
function holdZones(maps: Maps) {
  const { promise, resolve } = Promise.withResolvers<void>();
  maps.before = ({ pathname }) =>
    /FeatureServer\/0\/(query|generateRenderer)/.test(pathname) ? promise : undefined;
  return {
    free: () => {
      maps.before = () => undefined;
    },
    release: () => {
      maps.before = () => undefined;
      resolve();
    },
  };
}

test('what the person does next gives up the style that is being computed', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  const original = holdZones(maps);
  await button(page, 'Classes de couleurs 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  await button(page, 'Rendu d’origine').click();
  await expect(settings(page)).not.toContainText('Calcul…');
  await expect(settings(page)).not.toContainText('n’a pas été appliqué');
  original.release();
  await page.waitForTimeout(1500);
  await expect(button(page, 'Rendu d’origine')).toHaveAttribute('aria-pressed', 'true');
  expect(styleOf(service)).toBeNull();

  // Elsewhere than in the styles: it is said.
  const legend = holdZones(maps);
  await pick(page, 'Champ à montrer', 'Repairs');
  await button(page, 'Symboles proportionnels 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  await pick(page, 'Légende', 'Sans légende');
  await expect(settings(page)).toContainText('Le style demandé n’a pas été appliqué');
  legend.release();
  await page.waitForTimeout(1500);
  await poll(page, () => mapOf(service)?.decor.legend).toBe('none');
  expect(styleOf(service)).toBeNull();
});

test('another field, or the labels, while a style is computed: the style is said to be lost', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await settings(page).getByText('Réglages avancés').click();
  await settings(page).locator('summary').filter({ hasText: 'Étiquettes' }).click();
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  const answers = holdZones(maps);
  const lost = 'Le style demandé n’a pas été appliqué';
  await button(page, 'Classes de couleurs 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  await pick(page, 'Étiquettes montrées', 'Sans étiquettes');
  await expect(settings(page)).toContainText(lost);
  await button(page, 'Classes de couleurs 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  await expect(settings(page)).not.toContainText(lost);
  await pick(page, 'Champ à montrer', 'Repairs');
  await expect(settings(page)).toContainText(lost);
  answers.release();
  await poll(page, () => mapOf(service)?.layers.find(({ key }) => key === 'zones')?.labels).toBe('none');
  expect(styleOf(service)).toBeNull();
});

test('two styles whose answers come in the wrong order: the last one chosen stays', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await pick(page, 'Champ à montrer', 'Repairs per 100 bicycles');
  const first = holdZones(maps);
  await button(page, 'Classes de couleurs 1').click();
  await expect(settings(page)).toContainText('Calcul…');
  first.free();
  await button(page, 'Classes de couleurs 2').click();
  await expect(announced(page)).toHaveText('Style appliqué : Classes de couleurs 2', { timeout: 15_000 });
  first.release();
  await page.waitForTimeout(1500);
  await kept(page, service).toMatchObject({ method: 'quantile', classes: 4 });
  await expect(announced(page)).toHaveText('Style appliqué : Classes de couleurs 2');
  await expect(settings(page)).not.toContainText('n’a pas été appliqué');
  // One step, taken back and made again.
  await tool(page, /^Annuler/).click();
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
  await tool(page, /^Rétablir/).click();
  await kept(page, service).toMatchObject({ method: 'quantile', classes: 4 });
  await expect(button(page, 'Classes de couleurs 2')).toHaveAttribute('aria-pressed', 'true');
});

test('what is typed follows an undo and a redo', async ({ page, service }) => {
  service.seed(ID, pageOf(styled(CLASSES, drawn('ratio'))));
  await open(page);
  const [title, transparency] = [textbox(page, 'Titre de la légende'), textbox(page, 'Transparence (%)')];
  await title.fill('Mon titre');
  await title.press('Enter');
  await transparency.fill('50');
  await transparency.press('Enter');
  await kept(page, service).toMatchObject({ title: 'Mon titre', opacity: 0.5 });
  for (const [name, titled, percent] of [
    [/^Annuler/, 'Mon titre', '0'],
    [/^Annuler/, '', '0'],
    [/^Rétablir/, 'Mon titre', '0'],
    [/^Rétablir/, 'Mon titre', '50'],
  ] as const) {
    await tool(page, name).click();
    await expect(title).toHaveValue(titled);
    await expect(transparency).toHaveValue(percent);
  }
});

test('the title and the unit of a measure do not go to another one', async ({ page, service }) => {
  const named = { ...CLASSES, title: 'Repairs per 100', unit: '%' };
  service.seed(ID, pageOf(styled(named, drawn('ratio'))));
  await open(page);
  await pick(page, 'Diviser par', 'Area');
  await kept(page, service).toMatchObject({ normalise: { field: 'area_km2' }, title: null, unit: null });
  await tool(page, /^Annuler/).click();
  await kept(page, service).toMatchObject({ title: 'Repairs per 100', unit: '%' });
  await pick(page, 'Champ à montrer', 'Area');
  await pick(page, 'Type', 'Dégradé de couleurs');
  await kept(page, service).toMatchObject({ field: 'area_km2', title: null, unit: null });
});

test('what comes later does not move the list that the person has open', async ({ page, service, maps }) => {
  // The idle moments wait until they are let go: the suggestions come in one of them.
  await page.addInitScript(() => {
    const waiting = new Map<number, IdleRequestCallback>();
    const real = window.requestIdleCallback.bind(window);
    const state = { isHeld: false, last: 1e6 };
    window.requestIdleCallback = (draw, options) => {
      if (!state.isHeld) return real(draw, options);
      waiting.set(++state.last, draw);
      return state.last;
    };
    const cancel = window.cancelIdleCallback.bind(window);
    window.cancelIdleCallback = (id) => void (waiting.delete(id) || cancel(id));
    addEventListener('hold-idle', () => {
      state.isHeld = true;
    });
    addEventListener('free-idle', () => {
      state.isHeld = false;
      for (const draw of waiting.values()) real(draw);
      waiting.clear();
    });
  });
  const idle = (name: 'hold-idle' | 'free-idle') =>
    page.evaluate((name) => void dispatchEvent(new Event(name)), name);
  const topOf = async (label: string) => (await select(page, label).boundingBox())?.y;
  service.seed(ID, pageOf(styled(CLASSES, drawn('ratio'))));
  await open(page);
  await expect(slider(page, 4)).toBeVisible({ timeout: 20_000 });
  await idle('hold-idle');
  await pick(page, 'Champ à montrer', 'Area');
  await expect(settings(page)).toContainText('Préparation des suggestions…');
  await select(page, 'Type').click();
  const type = await topOf('Type');
  await idle('free-idle');
  await expect(settings(page)).not.toContainText('Préparation des suggestions…');
  await page.waitForTimeout(300);
  expect(await topOf('Type')).toBe(type);
  const answers = holdZones(maps);
  await listbox(page).getByRole('option', { name: 'Dégradé de couleurs', exact: true }).click();
  // The wait is told once it lasts.
  await select(page, 'Couleurs').click();
  const palette = await topOf('Couleurs');
  await expect(settings(page)).toContainText('Calcul…');
  expect(await topOf('Couleurs')).toBe(palette);
  answers.release();
  await expect(settings(page)).not.toContainText('Calcul…');
  await page.keyboard.press('Escape');

  // The limits of the classes, and their counts.
  const counts = holdZones(maps);
  await pick(page, 'Type', 'Classes de couleurs');
  await select(page, 'Couleurs').click();
  const under = await topOf('Couleurs');
  counts.release();
  await expect(slider(page, 1)).toBeAttached({ timeout: 20_000 });
  expect(await topOf('Couleurs')).toBe(under);
});

test('the counts of the values are read again with « Actualiser »', async ({ page, service }) => {
  service.seed(ID, pageOf(styled({ ...CLASSES, field: 'repairs' }, drawn('repairs'))));
  const rows = layerAt(ADDRESSES.zones).features.map(({ attributes }) => attributes);
  const before = rows.map(({ repairs }) => repairs as number);
  try {
    await open(page);
    await expect(slider(page, 4)).toBeVisible({ timeout: 20_000 });
    rows.forEach((row, i) => {
      row.repairs = (before[i] as number) * 100;
    });
    await button(page, 'Actualiser').click();
    await expect(announced(page)).toHaveText('Style actualisé', { timeout: 20_000 });
    await expect
      .poll(async () => Number(await slider(page, 4).getAttribute('aria-valuemax')), { timeout: 20_000 })
      .toBeGreaterThan(1000);
    const places = await settings(page)
      .getByRole('slider')
      .evaluateAll((all) => all.map((one) => Number.parseFloat((one as HTMLElement).style.left)));
    expect(places).toHaveLength(4);
    expect(new Set(places).size).toBe(4);
    expect(Math.max(...places)).toBeLessThan(100);
  } finally {
    rows.forEach((row, i) => {
      row.repairs = before[i] as number;
    });
  }
});

test('a web map that no longer comes: no layer of the one before it is offered', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await button(page, 'Choisir une autre carte').click();
  await button(page, 'Synthetic map: changed').click({ timeout: 20_000 });
  await expect(settings(page)).toContainText('Champs changés', { timeout: 30_000 });
  maps.fail.add('webmap');
  await tool(page, /^Annuler/).click();
  await expect(settings(page)).toContainText('Le style se choisit une fois la carte affichée', {
    timeout: 30_000,
  });
  await expect(select(page, 'Couche')).toHaveCount(0);
  await poll(page, () => mapOf(service)?.webmap).toBe(WEBMAPS.simple);
  expect(mapOf(service)?.layers).toEqual([]);
});

test('too many layers, or none of its fields to filter: the true reason is said', async ({
  page,
  service,
  maps,
}) => {
  const bare = maps.addLayer({ ...layerAt(ADDRESSES.zones), name: 'Bare', fields: [], nameField: '' });
  const operationalLayers = Array.from({ length: 32 }, (_, i) => ({
    ...{ id: `l${i}`, title: `Layer ${i}`, url: i === 31 ? bare : ADDRESSES.zones },
    ...{ layerType: 'ArcGISFeatureLayer', visibility: i === 0, opacity: 1 },
  }));
  const layers = operationalLayers.slice(1, 31).map(({ id }) => neutralLayer(id, ADDRESSES.zones));
  service.seed(ID, pageOf(block({ layers }, maps.addWebMap('Many', { operationalLayers }))));
  await open(page);
  await pick(page, 'Couche', 'Layer 0');
  await button(page, /^Symbole unique/)
    .first()
    .click();
  await expect(settings(page).getByRole('alert')).toContainText('30 couches au plus par carte');
  await pick(page, 'Couche', 'Layer 31');
  await settings(page).getByText('Réglages avancés').click();
  await settings(page).getByText('Filtres de la couche').click();
  await expect(settings(page)).toContainText('Cette couche n’a pas de champ à filtrer.');
  await expect(settings(page)).not.toContainText('politique');
});

test('at 200 %, a limit moves with the pointer and with the keyboard', async ({ page, service }) => {
  service.seed(ID, pageOf(styled(CLASSES, drawn('ratio'))));
  await open(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await expect(slider(page, 2)).toBeVisible({ timeout: 20_000 });
  await slider(page, 2).scrollIntoViewIfNeeded();
  const box = await slider(page, 2).boundingBox();
  if (!box) throw new Error('No cursor');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.mouse.up();
  const limits = () => styleOf(service)?.spec?.limits ?? [];
  await poll(page, () => limits()[1]).toBeGreaterThan(30);
  expect(limits()[1]).toBeLessThan(40);
  // Under the pointer.
  const now = await slider(page, 2).boundingBox();
  expect(Math.abs((now?.x ?? 0) + (now?.width ?? 0) / 2 - (x + 40))).toBeLessThan(6);
  const [, moved = 0] = limits();
  await slider(page, 2).press('ArrowRight');
  await poll(page, () => limits()[1]).toBeGreaterThan(moved);
  await expect(slider(page, 2)).toBeFocused();
  expect(await settings(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
});
