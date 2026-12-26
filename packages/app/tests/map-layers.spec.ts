// The background and the layers of a selected map, against the fake services.
import { type BlockOf, type LayerSetting, neutralLayer, newDefinition, newMapBlock } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { layerAt } from './arcgis/layers.ts';
import { ADDRESSES, BASEMAPS, type Maps, mapServices, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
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

type Service = Parameters<Parameters<typeof test>[2]>[0]['service'];
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const button = (page: Page, name: string | RegExp) =>
  settings(page).getByRole('button', { name, exact: true });
const box = (page: Page, name: string) => settings(page).getByRole('checkbox', { name, exact: true });
const textbox = (page: Page, name: string) => settings(page).getByRole('textbox', { name, exact: true });
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const unfold = (page: Page, name: string) =>
  settings(page).locator('summary').filter({ hasText: name }).click();
const select = (page: Page, label: string) =>
  settings(page).getByRole('combobox', { name: new RegExp(`(^| )${label}$`) });
const mapOf = (service: Service) =>
  service.definitions
    .get(ID)
    ?.definition.pages[0]?.blocks.find((block): block is BlockOf<'map'> => block.type === 'map');
/** What the service keeps, once the page has sent what waits. */
const poll = <T>(page: Page, read: () => T) =>
  expect.poll(async () => {
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    return read();
  });
const block = (changes: Partial<BlockOf<'map'>> = {}, webmap: string | null = WEBMAPS.simple) => ({
  ...newMapBlock('map', { mode: 'grid', slot: 'main', order: 0, span: null }, webmap),
  ...{ alt: 'Zones', ...changes },
});
const pageOf = (map: BlockOf<'map'>) => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', grid: null, blocks: [map] }],
});
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  const frame = page.getByRole('button', { name: 'Bloc Zones', exact: true });
  await expect(frame).toBeVisible({ timeout: 30_000 });
  await frame.click();
  await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(settings(page).getByRole('heading', { name: 'Couches', exact: true })).toBeVisible({
    timeout: 30_000,
  });
}
const rows = (page: Page) => settings(page).getByRole('button', { name: /^Afficher «/ });
const added = (key: string, url: string): LayerSetting => ({ ...neutralLayer(key, url), added: true });

test('a background of the gallery, then none, says how it is printed', async ({ page, service, maps }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  const searches = () => maps.requests.filter(({ url }) => url.includes('/search')).length;
  expect(searches()).toBe(0);
  await unfold(page, 'Fond de carte');
  await expect(button(page, 'Fond de la carte du Portal')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Plain').click();
  await poll(page, () => mapOf(service)?.basemap.source).toEqual({ from: 'item', item: BASEMAPS.image });
  await expect(button(page, 'Plain')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings(page)).toContainText('Ce fond sera imprimé en image.', { timeout: 15_000 });
  await button(page, 'Aucun fond').click();
  await poll(page, () => mapOf(service)?.basemap.source).toEqual({ from: 'none' });
  await expect(settings(page)).not.toContainText('Ce fond sera imprimé en image.');
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toHaveText('Annulé : changer le fond de carte');
  await expect(button(page, 'Plain')).toHaveAttribute('aria-pressed', 'true');
});

test('grey and transparency: grey is printed as an image, and refused on a turned map', async ({
  page,
  service,
}) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await unfold(page, 'Fond de carte');
  await unfold(page, 'Autres réglages du fond');
  await box(page, 'Fond en gris').check();
  await poll(page, () => mapOf(service)?.basemap.grey).toBe(true);
  await expect(settings(page)).toContainText('Ce fond sera imprimé en image.');
  await textbox(page, 'Transparence du fond (%)').fill('40');
  await textbox(page, 'Transparence du fond (%)').press('Enter');
  await poll(page, () => mapOf(service)?.basemap.opacity).toBe(0.6);
});

test('on a turned map, grey says why it cannot be chosen', async ({ page, service }) => {
  service.seed(ID, pageOf(block({ rotation: 30 })));
  await open(page);
  await unfold(page, 'Fond de carte');
  await unfold(page, 'Autres réglages du fond');
  await expect(box(page, 'Fond en gris')).toBeDisabled();
  await expect(settings(page)).toContainText('Un fond gris ne s’imprime pas sur une carte tournée.');
  // An image can be turned.
  await button(page, 'Plain').click();
  await expect(box(page, 'Fond en gris')).toBeEnabled({ timeout: 15_000 });
});

test('a background whose server is not trusted: it is said that it cannot be printed', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => ({
    trustedUrls: [
      'https://portal.example/server/rest/services/Atlas/FeatureServer',
      'https://portal.example/server/rest/services/Atlas/Print/GPServer',
    ],
  });
  service.seed(ID, pageOf(block()));
  await open(page);
  await unfold(page, 'Fond de carte');
  await expect(settings(page)).toContainText('Ce fond ne pourra pas être imprimé : son serveur');
});

test('any shared map can give its background', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await unfold(page, 'Fond de carte');
  await unfold(page, 'Autres réglages du fond');
  await unfold(page, 'Prendre le fond d’une carte partagée');
  await textbox(page, 'Chercher une carte du Portal').fill('groups');
  await button(page, 'Synthetic map: groups').click();
  await poll(page, () => mapOf(service)?.basemap.source).toEqual({ from: 'item', item: WEBMAPS.groups });
  await expect(settings(page)).toContainText('Le fond a été choisi parmi les cartes du Portal.');
});

test('the local projection is refused with tiles made for another one, and draws without them', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => ({ projection: 3035 });
  service.seed(ID, pageOf(block({}, null)));
  await open(page);
  await unfold(page, 'Fond de carte');
  await unfold(page, 'Autres réglages du fond');
  await expect(box(page, 'Projection locale')).toBeDisabled({ timeout: 15_000 });
  await expect(settings(page)).toContainText('découpées dans une autre projection');
  await button(page, 'Aucun fond').click();
  await expect(box(page, 'Projection locale')).toBeEnabled({ timeout: 15_000 });
  await box(page, 'Projection locale').check();
  await poll(page, () => mapOf(service)?.projection).toBe('local');
  await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 30_000 });
  await button(page, 'Plain').click();
  await expect(settings(page)).toContainText('Ce fond ne s’affiche pas dans la projection locale.', {
    timeout: 15_000,
  });
  // One that is chosen can be taken off.
  await box(page, 'Projection locale').uncheck();
  await poll(page, () => mapOf(service)?.projection).toBe('web-map');
});

test('without a local projection in the deployment, none is offered', async ({ page, portal, service }) => {
  portal.settings = () => ({ projection: null });
  service.seed(ID, pageOf(block()));
  await open(page);
  await unfold(page, 'Fond de carte');
  await unfold(page, 'Autres réglages du fond');
  await expect(box(page, 'Fond en gris')).toBeVisible();
  await expect(box(page, 'Projection locale')).toHaveCount(0);
});

test('a layer hidden, then back in one step', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  const map = page.locator('[data-map]');
  const eye = button(page, 'Afficher « Zones »');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Afficher « Repairs »')).toHaveAttribute('aria-pressed', 'false');
  const before = await map.screenshot();
  await eye.click();
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await poll(page, () => mapOf(service)?.layers.find(({ key }) => key === 'zones')?.visible).toBe(false);
  await expect.poll(async () => (await map.screenshot()).equals(before), { timeout: 15_000 }).toBe(false);
  await page.keyboard.press('Control+z');
  await expect(announced(page)).toHaveText('Annulé : masquer une couche');
  await expect(eye).toHaveAttribute('aria-pressed', 'true');
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
});

test('the order changes with the keyboard and by dragging, within a group', async ({ page, service }) => {
  service.seed(ID, pageOf(block({}, WEBMAPS.groups)));
  await open(page);
  const names = () => rows(page).evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
  const wanted = (...titles: string[]) => titles.map((title) => `Afficher « ${title} »`);
  expect(await names()).toEqual(wanted('Movement', 'Places', 'Workshops', 'Rounds', 'Zones'));
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Monter « Zones »').focus();
  await page.keyboard.press('Enter');
  await expect(announced(page)).toHaveText('Zones : place 1 sur 2');
  await expect.poll(names).toEqual(wanted('Zones', 'Movement', 'Places', 'Workshops', 'Rounds'));
  await expect(button(page, 'Monter « Zones »')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(announced(page)).toHaveText('Zones est déjà tout en haut.');
  await button(page, 'Descendre « Zones »').focus();
  await page.keyboard.press('Enter');
  await expect.poll(names).toEqual(wanted('Movement', 'Places', 'Workshops', 'Rounds', 'Zones'));
  await expect(button(page, 'Descendre « Zones »')).toBeFocused();

  const row = (name: string) => settings(page).getByRole('listitem').filter({ hasText: name }).first();
  await row('Rounds').dragTo(row('Places'));
  await expect.poll(names).toEqual(wanted('Movement', 'Rounds', 'Places', 'Workshops', 'Zones'));
  // Not out of its group.
  await row('Rounds').dragTo(row('Zones'));
  expect(await names()).toEqual(wanted('Movement', 'Rounds', 'Places', 'Workshops', 'Zones'));
  // Only the order inside of each group tells something.
  const isUnder = () => {
    const keys = mapOf(service)?.layers.map(({ key }) => key) ?? [];
    return keys.includes('places') && keys.indexOf('places') < keys.indexOf('rounds');
  };
  await poll(page, isUnder).toBe(true);
  await button(page, 'Afficher « Movement »').click();
  await expect(settings(page)).toContainText('Le groupe « Movement » est masqué');
});

// Its web map hides it, over the zones.
const PROTECTED = {
  indicators: [
    { ...REPAIRS, disclosureThreshold: 5, source: { layerUrl: ADDRESSES.repairs, label: 'Repairs' } },
  ],
};
test('beside a protected layer, another one is hidden without a setting for it', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => PROTECTED;
  service.seed(ID, pageOf(block()));
  await open(page);
  await button(page, 'Afficher « Zones »').click();
  await poll(page, () => mapOf(service)?.layers).toEqual([
    { ...neutralLayer('zones', ADDRESSES.zones), visible: false },
  ]);
  await expect(settings(page).getByRole('alert')).toHaveCount(0);
  // To pass over it would need one.
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Monter « Zones »').click();
  await expect(settings(page).getByRole('alert')).toContainText('les petits nombres de « Repairs »');
  await expect(rows(page).first()).toHaveAccessibleName('Afficher « Repairs »');
  await poll(page, () => mapOf(service)?.layers.length).toBe(1);
});

test('a protected layer that the web map hides is not shown, and its rows are not asked for', async ({
  page,
  portal,
  service,
  maps,
}) => {
  portal.settings = () => PROTECTED;
  service.seed(ID, pageOf(block()));
  await open(page);
  const queries = () =>
    maps.requests.filter(({ url }) => url.startsWith(`${ADDRESSES.repairs}/query`)).length;
  const before = queries();
  const eye = button(page, 'Afficher « Repairs »');
  await eye.click();
  await expect(settings(page).getByRole('alert')).toContainText('les petits nombres de « Repairs »');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
  expect(queries()).toBe(before);
});

test('a layer that became protected once it was shown can still be hidden', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => PROTECTED;
  const shown = { ...neutralLayer('repairs', ADDRESSES.repairs), visible: true };
  service.seed(ID, pageOf(block({ layers: [shown] })));
  await open(page);
  await button(page, 'Afficher « Repairs »').click();
  await poll(page, () => mapOf(service)?.layers).toEqual([{ ...shown, visible: false }]);
  await button(page, 'Afficher « Repairs »').click();
  await expect(settings(page).getByRole('alert')).toContainText('les petits nombres de « Repairs »');
  await poll(page, () => mapOf(service)?.layers).toEqual([{ ...shown, visible: false }]);
});

test('on a blank map, the order of the layers and a removal do not move the view', async ({
  page,
  service,
  maps,
}) => {
  const zones = layerAt(ADDRESSES.zones);
  const small = maps.addLayer({ ...zones, name: 'Small', features: zones.features.slice(0, 2) });
  const basemap = { source: { from: 'none' }, opacity: 1, grey: false } as const;
  const layers = [added('big', ADDRESSES.zones), added('small', small)];
  service.seed(ID, pageOf(block({ basemap, layers }, null)));
  await open(page);
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Descendre « Atlas - Small »').click();
  await poll(page, () => mapOf(service)?.layers.map(({ key }) => key)).toEqual(['small', 'big']);
  // Where it was: around the whole of the first layer, and no longer around the first one of now.
  const xs = zones.features.flatMap(({ geometry }) => ('rings' in geometry ? geometry.rings.flat() : []));
  const middle = (at: 0 | 1) => (Math.min(...xs.map((p) => p[at])) + Math.max(...xs.map((p) => p[at]))) / 2;
  const place = mapOf(service)?.extent;
  expect(place).toMatchObject({ x: expect.closeTo(middle(0), 0), y: expect.closeTo(middle(1), 0) });
  await button(page, 'Retirer « Atlas - Zones »').click();
  await poll(page, () => mapOf(service)?.layers.map(({ key }) => key)).toEqual(['small']);
  expect(mapOf(service)?.extent).toEqual(place);
  await expect(page.locator('[data-map="live"]')).toHaveCount(1);
});

test('the background that is printed as an image is told without unfolding anything', async ({
  page,
  service,
}) => {
  service.seed(
    ID,
    pageOf(block({ basemap: { source: { from: 'item', item: BASEMAPS.image }, opacity: 1, grey: false } })),
  );
  await open(page);
  await expect(settings(page).getByText('Ce fond sera imprimé en image.')).toBeVisible();
});

test('a layer is added from the Portal, filtered on the period of the page, and taken away', async ({
  page,
  service,
  maps,
}) => {
  const page1 = pageOf(block({ basemap: { source: { from: 'none' }, opacity: 1, grey: false } }, null));
  const period = { kind: 'between', from: '2025-01-01', to: '2025-03-31' } as const;
  service.seed(ID, { ...page1, parameters: { ...page1.parameters, period } });
  await open(page);
  await expect(settings(page)).toContainText('Cette carte n’a pas de couche.');
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Ajouter une couche').click();
  await button(page, 'Synthetic layers').click();
  const address = textbox(page, 'Adresse de la couche');
  await expect(address).toHaveValue(/FeatureServer\/$/);
  await button(page, 'Ajouter cette couche').click();
  await expect(settings(page)).toContainText('avec son numéro');
  await address.fill(ADDRESSES.repairs);
  await button(page, 'Ajouter cette couche').click();
  await expect(announced(page)).toContainText('Couche ajoutée');
  await expect(button(page, 'Ajouter une couche')).toBeFocused();
  await poll(page, () => mapOf(service)?.layers).toMatchObject([{ added: true, url: ADDRESSES.repairs }]);
  await expect(button(page, 'Afficher « Atlas - Repairs »')).toBeVisible({ timeout: 20_000 });
  await expect(select(page, 'Couche').locator('option:checked')).toHaveText('Atlas - Repairs');

  await settings(page).getByText('Réglages avancés').click();
  await unfold(page, 'Filtres de la couche');
  const asked = maps.requests.length;
  await select(page, 'Champ du filtre').click();
  await listbox(page).getByRole('option', { name: 'Repaired on' }).click();
  await expect(select(page, 'Garder').locator('option:checked')).toHaveText('La période de la page');
  await button(page, 'Filtrer').click();
  await poll(page, () => mapOf(service)?.layers[0]?.filters[0]?.test).toEqual({ is: 'period', period: null });
  await expect
    .poll(
      () => maps.requests.slice(asked).some(({ params }) => /repaired_on.*2025-0/.test(params.where ?? '')),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);

  await button(page, 'Retirer « Atlas - Repairs »').click();
  await poll(page, () => mapOf(service)?.layers).toEqual([]);
  await expect(settings(page)).toContainText('Cette carte n’a pas de couche.');
});

test('a layer without the right to it, or elsewhere, is not added', async ({ page, service }) => {
  service.seed(ID, pageOf(block()));
  await open(page);
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Ajouter une couche').click();
  const address = textbox(page, 'Adresse de la couche');
  await address.fill(ADDRESSES.forbidden);
  await button(page, 'Ajouter cette couche').click();
  await expect(settings(page)).toContainText('Vous n’avez pas accès à cette source.');
  await address.fill('https://maps.elsewhere.example/server/rest/services/Other/FeatureServer/0');
  await button(page, 'Ajouter cette couche').click();
  await expect(settings(page)).toContainText('ni sur un serveur de confiance');
  await button(page, 'Annuler').click();
  await expect(button(page, 'Ajouter une couche')).toBeFocused();
  expect(mapOf(service)?.layers).toEqual([]);
});

test('a layer of a public server is added, and its server is never told who asks', async ({
  page,
  context,
  portal,
  service,
}) => {
  const data = 'https://data.example';
  const { origin } = new URL(ADDRESSES.repairs);
  portal.settings = () => ({ publicUrls: [`${data}/server`] });
  const services = mapServices(new Set(['any']));
  const told: string[] = [];
  let count = 0;
  await context.route(`${data}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = await request.allHeaders();
    const params = Object.fromEntries([
      ...url.searchParams,
      ...new URLSearchParams(request.postData() ?? ''),
    ]);
    count += 1;
    if (
      'token' in params ||
      ['x-esri-authorization', 'authorization', 'cookie'].some((name) => name in headers)
    )
      told.push(url.pathname);
    const address = decodeURI(origin + url.pathname);
    const found = services.answer({ method: request.method(), url: address, params, token: 'any' });
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: await found?.json(),
    });
  });
  service.seed(ID, pageOf(block()));
  await open(page);
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Ajouter une couche').click();
  const url = ADDRESSES.repairs.replace(origin, data);
  await textbox(page, 'Adresse de la couche').fill(url);
  await button(page, 'Ajouter cette couche').click();
  await expect(announced(page)).toContainText('Couche ajoutée');
  await poll(page, () => mapOf(service)?.layers).toMatchObject([{ added: true, url }]);
  await expect(button(page, 'Afficher « Atlas - Repairs »')).toBeVisible({ timeout: 20_000 });
  await expect(settings(page)).not.toContainText('manque ou est incomplète');
  expect(count).toBeGreaterThan(1);
  expect(told).toEqual([]);
});
test('with 30 layers, no other one can be added, and the reason is there', async ({ page, service }) => {
  const layers = Array.from({ length: 30 }, (_, i) => ({
    ...added(`layer-${i}`, ADDRESSES.zones),
    visible: i === 0,
  }));
  service.seed(ID, pageOf(block({ layers }, null)));
  await open(page);
  await box(page, 'Modifier la liste des couches').check();
  await expect(button(page, 'Ajouter une couche')).toBeDisabled();
  await expect(settings(page)).toContainText('30 couches au plus par carte');
});

test('the values of a field are proposed, and those of a policy only', async ({ page, portal, service }) => {
  portal.settings = () => ({
    policies: [
      {
        ...{ id: 'zones', version: 1, layer: ADDRESSES.zones, types: null, palettes: null, size: null },
        ...{ labelFields: null, filterFields: ['size'], expert: true, showsProtected: [] },
      },
    ],
  });
  service.seed(ID, pageOf(block()));
  await open(page);
  await settings(page).getByText('Réglages avancés').click();
  await unfold(page, 'Filtres de la couche');
  await select(page, 'Champ du filtre').click();
  await expect(listbox(page).getByRole('option')).toHaveCount(2);
  await listbox(page).getByRole('option').nth(1).click();
  const values = settings(page).getByRole('group', { name: 'Valeurs de la couche' }).getByRole('checkbox');
  await expect(values.first()).toBeVisible({ timeout: 15_000 });
  await values.first().check();
  await button(page, 'Filtrer').click();
  await poll(page, () => mapOf(service)?.layers[0]?.filters[0]?.test).toMatchObject({ is: 'one-of' });
  const { test: kept } = mapOf(service)?.layers[0]?.filters[0] ?? {};
  expect(kept?.is === 'one-of' && kept.values).toHaveLength(1);
});

test('is accessible, all unfolded, also at 200 %', async ({ page, portal, service }) => {
  portal.settings = () => ({ projection: 3035 });
  service.seed(ID, pageOf(block({ rotation: 30 }, WEBMAPS.groups)));
  await open(page);
  for (const name of ['Fond de carte', 'Autres réglages du fond', 'Prendre le fond d’une carte partagée'])
    await unfold(page, name);
  await box(page, 'Modifier la liste des couches').check();
  await button(page, 'Ajouter une couche').click();
  await expect(button(page, 'Synthetic layers')).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await expectAccessible(page);
  expect(await settings(page).evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
});
