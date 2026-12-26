// The editions of an infographic, against the fake services: frozen from its editor, then seen again as they were.
import { type Block, type Definition, newDefinition, newMapBlock, pageOf } from '@mapstudio/core';
import { type LayerRow, REPAIRS } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { addSources, dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { pageThemeOf } from '../src/theme.ts';
import { type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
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
const LAYER = REPAIRS.source.layerUrl;
const rows = (count: number): LayerRow[] =>
  Array.from({ length: count }, (_, i) => ({
    ...{ OBJECTID: i + 1, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
    repaired_on: Date.UTC(2024, 5, 1 + (i % 28)),
  }));
test.beforeEach(({ portal }) => {
  portal.indicators = [REPAIRS];
  portal.tables = { [LAYER]: rows(1310) };
});
test.afterEach(async ({ page, portal, maps }) => {
  await expectNoLeak(page, portal);
  expect(maps.requests.filter(({ token }) => token === 'address')).toEqual([]);
});

const free = (y: number, height: number): Block['placement'] => ({
  mode: 'free',
  slot: null,
  density: null,
  ...{ rect: { x: 15, y, width: 100, height }, rotation: 0, z: 1 },
});
const map = (id: string, y: number): Block => ({
  ...newMapBlock(id, free(y, 70), WEBMAPS.simple),
  alt: `Carte ${id}`,
});
/** A figure, and what a page needs to be exported. `more`: on a second page. */
function report(blocks: Block[] = [], more: Block[] = []): Definition {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'auto', text: 'Bilan des ateliers' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  const title: Block = {
    ...{ id: 'title', type: 'text', role: 'title', mode: 'locked', alt: null, group: null },
    text: [{ kind: 'body', align: 'left', runs: [{ text: 'Bilan' }] }],
    placement: { mode: 'grid', slot: 'banner', order: 0, span: null },
  };
  const figure = { ...dataBlock('kpi', 'kpi', REPAIRS), placement: free(50, 40) };
  pageOf(definition).blocks.push(title, figure, ...blocks);
  addSources(definition, 'sources');
  if (more.length > 0) definition.pages.push({ ...definition.pages[0], id: 'page-2', blocks: more } as never);
  return definition;
}
/** Kept already, with one shape of its own: nothing that the page of today holds. */
function keep(service: FakeService, name: string, pages = 1) {
  const { definition, access } = service.find(ID);
  service.find(ID).access = 'own';
  const shape = {
    ...{ rect: { x: 20, y: 20, width: 60, height: 30 }, rotation: 0, alt: 'Ancien bilan' },
    content: { kind: 'shape' as const, shape: 'rectangle' as const, fill: '#336699' },
  };
  const document = {
    ...{ version: 2 as const, title: 'Bilan', language: 'fr' as const, bleed: 0, files: [] },
    theme: pageThemeOf(definition).theme,
    pages: Array.from({ length: pages }, (_, i) => ({
      ...{ title: 'Page', format: 'a4-portrait' as const, blocks: [{ ...shape, id: `old-${i}` }] },
    })),
    metadata: {
      ...{ author: 'demo', date: '2025-01-15T09:00:00.000Z', revision: 1 },
      ...{ sources: [], dataDate: null },
    },
  };
  const edition = service.freeze(ID, { name, document, results: [] });
  service.find(ID).access = access;
  return edition;
}

const button = (at: Page | Locator, name: string | RegExp) => at.getByRole('button', { name, exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Éditions' });
const items = (page: Page) => panel(page).getByRole('listitem');
const freezing = (page: Page) => page.getByRole('dialog', { name: 'Figer une édition' });
const nameField = (page: Page) => freezing(page).getByRole('textbox', { name: 'Nom de l’édition' });
const start = (page: Page) => button(freezing(page), 'Figer');
const frozen = (page: Page, name: string) => page.getByText(`L’édition « ${name} » est figée.`);
const posts = (service: FakeService) => service.names().filter((name) => name === 'POST editions');
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
const small = (at: Locator) =>
  at.evaluateAll((all) =>
    all
      .map((one) => ({ text: one.textContent, box: one.getBoundingClientRect() }))
      .filter(({ box }) => box.height < 44 || box.width < 44)
      .map(({ text }) => text),
  );
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('img', { name: /^Réparations : / }).first()).toBeVisible();
}
async function openPanel(page: Page) {
  await button(page, 'Actions').press('Enter');
  await page.getByRole('menuitem', { name: 'Éditions' }).press('Enter');
  await expect(panel(page)).toBeVisible();
}
async function openFreeze(page: Page, name: string) {
  await openPanel(page);
  await button(panel(page), 'Figer une édition').press('Enter');
  await expect(freezing(page)).toBeVisible();
  await expect(freezing(page).getByRole('heading', { level: 2 })).toBeFocused();
  await nameField(page).fill(name);
}

test('frozen with the keyboard alone, it is seen again without asking the layers for anything', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, report());
  const scripts: string[] = [];
  page.on('request', (request) => scripts.push(new URL(request.url()).pathname));
  await open(page);
  expect(scripts.filter((path) => /EditionsPanel|FreezeDialog/.test(path))).toEqual([]);
  await openPanel(page);
  await expect(panel(page).getByText('Aucune édition pour l’instant.')).toBeVisible();
  await expectAccessible(page);
  await button(panel(page), 'Figer une édition').press('Enter');
  await expect(freezing(page)).toBeVisible();
  await expect(nameField(page)).toHaveValue(/^Année 2024, au \d/);
  await expect(freezing(page)).toContainText(
    'Les personnes avec qui vous partagez verront ces chiffres, même si la couche leur montre moins de lignes.',
  );
  await expectAccessible(page);
  await shoot(page, 'freeze');
  await nameField(page).fill(' ');
  await start(page).press('Enter');
  await expect(freezing(page).getByRole('alert')).toContainText('Donnez un nom à l’édition');
  expect(posts(service)).toEqual([]);
  await nameField(page).fill('Bilan 2024');
  const download = page.waitForEvent('download');
  await start(page).press('Enter');
  expect((await download).suggestedFilename()).toBe('Bilan.pdf');
  await expect(frozen(page, 'Bilan 2024')).toBeVisible();
  await expect(freezing(page)).toHaveCount(0);
  await expect(button(page, 'Actions')).toBeFocused();
  expect(service.editions[0]).toMatchObject({ name: 'Bilan 2024', revision: 1 });
  expect(service.editions[0]?.results.map(({ result }) => result.total)).toEqual([1310]);

  // The layer is closed: the edition keeps its pages.
  await page.context().route(`${LAYER}/**`, (route) => route.abort());
  const asked = portal.queries.length;
  await openPanel(page);
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText('par demo');
  const view = button(items(page), /^Voir l’édition « Bilan 2024 »/);
  expect(await small(panel(page).getByRole('button'))).toEqual([]);
  await view.press('Enter');
  await expect(panel(page).getByRole('img', { name: 'Réparations : 1 310, année 2024.' })).toBeVisible();
  await expect(panel(page).getByRole('status')).toContainText('telle qu’elle a été figée');
  await expectAccessible(page);
  await shoot(page, 'view');
  expect(portal.queries).toHaveLength(asked);
  await button(panel(page), 'Revenir à la liste').press('Enter');
  await expect(view).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page, 'Actions')).toBeFocused();
});

test('other formats come from the kept pages, once, and only those that fit', async ({ page, service }) => {
  service.seed(ID, report());
  keep(service, 'Deux pages', 2);
  keep(service, 'Janvier');
  await open(page);
  await openPanel(page);
  await expect(items(page)).toHaveCount(2);
  await shoot(page, 'list');
  await button(items(page).last(), /^Voir/).click();
  await expect(panel(page).getByRole('group')).toHaveCount(2);
  await expect(button(panel(page), 'Produire en PDF')).toBeVisible();
  await expect(button(panel(page), 'Produire en PNG')).toHaveCount(0);
  await button(panel(page), 'Revenir à la liste').click();
  await button(items(page).first(), /^Voir/).click();
  await expect(panel(page).getByRole('img', { name: 'Ancien bilan' })).toBeVisible();
  // Nothing comes back: another try finds the file already made.
  let left = 1;
  service.fate = ({ name }) => (name === 'POST edition files' && left-- > 0 ? 'lost' : 'served');
  await button(panel(page), 'Produire en PNG').press('Enter');
  await expect(panel(page).getByRole('alert')).toBeVisible();
  const download = page.waitForEvent('download');
  await button(panel(page), 'Produire en PNG').press('Enter');
  expect((await download).suggestedFilename()).toBe('Janvier.png');
  await expect(panel(page).getByRole('status')).toContainText('Le fichier PNG est gardé avec l’édition');
  await expect(button(panel(page), 'Produire en PNG')).toHaveCount(0);
  expect(service.editions[0]?.files.map(({ output }) => output)).toEqual([
    'document',
    'pdf-accessible',
    'png',
  ]);
  await expectAccessible(page);
  const again = page.waitForEvent('download');
  await button(panel(page), /^PNG .*télécharger, édition « Janvier »/).click();
  expect((await again).suggestedFilename()).toBe('Janvier.png');
});

test('a figure that did not come stops it, and names its block', async ({ page, context, service }) => {
  service.seed(ID, report());
  await context.route(`${LAYER}/query`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { code: 403, message: 'no', details: [] } },
    }),
  );
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await openFreeze(page, 'Bilan');
  await start(page).press('Enter');
  await expect(freezing(page).getByRole('status')).toContainText('Export non lancé');
  await expect(button(freezing(page), /^Sélectionner le bloc .*chiffre clé/)).toBeVisible();
  expect(posts(service)).toEqual([]);
});

test('a value under the threshold is kept hidden: the service never receives it', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [{ ...REPAIRS, disclosureThreshold: 5 }];
  portal.tables = { [LAYER]: rows(3) };
  service.seed(ID, report());
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toContainText('Donnée protégée');
  await openFreeze(page, 'Bilan');
  const download = page.waitForEvent('download');
  await start(page).press('Enter');
  await download;
  expect(service.editions[0]?.results[0]?.result).toMatchObject({ total: null, totalMasked: true });
});

test('an answer that is lost never makes two editions', async ({ page, service }) => {
  service.seed(ID, report());
  await open(page);
  let isDown = false;
  service.fate = ({ name }) => {
    isDown ||= name === 'POST editions';
    return isDown ? 'lost' : 'served';
  };
  await openFreeze(page, 'Bilan');
  await start(page).press('Enter');
  await expect(freezing(page).getByRole('alert')).toContainText('elle existe peut-être déjà');
  await expectAccessible(page);
  await shoot(page, 'unsure');
  service.fate = () => 'served';
  const download = page.waitForEvent('download');
  await button(freezing(page), 'Réessayer').press('Enter');
  await download;
  await expect(page.getByText(/^L’édition « Bilan » avait déjà été faite/)).toBeVisible();
  // Asked twice with one identifier.
  expect(posts(service)).toHaveLength(2);
  expect(service.editions).toHaveLength(1);
});

test('two pages with their maps: the steps are told, and another try does not print them again', async ({
  page,
  service,
  maps,
}) => {
  service.seed(ID, report([map('nord', 100)], [map('sud', 15)]));
  await open(page);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(1, { timeout: 60_000 });
  await openFreeze(page, 'Cartes');
  await page.evaluate(() => {
    const seen = new Set<string>();
    Object.assign(window, { seen });
    const status = document.querySelector('dialog [role="status"]') as Element;
    new MutationObserver(() => seen.add(status.textContent ?? '')).observe(status, {
      ...{ childList: true, characterData: true, subtree: true },
    });
  });
  service.fate = ({ name }) => (name === 'POST editions' ? 503 : 'served');
  const begun = Date.now();
  await start(page).press('Enter');
  await expect(freezing(page).getByRole('alert')).toBeVisible({ timeout: 60_000 });
  expect(service.editions).toEqual([]);
  expect(maps.prints).toHaveLength(2);
  service.fate = () => 'served';
  const download = page.waitForEvent('download');
  const freeze = page.waitForRequest(
    (request) => /editions\?id=/.test(request.url()) && request.method() === 'POST',
  );
  await button(freezing(page), 'Réessayer').press('Enter');
  // As for an export: the service judges what its maps were printed from.
  const { prints } = (await freeze).postDataJSON() as { prints?: { block: string }[] };
  expect(prints?.map(({ block }) => block)).toEqual(['nord', 'sud']);
  await download;
  expect(Date.now() - begun).toBeLessThan(20_000);
  expect(maps.prints).toHaveLength(2);
  const steps = await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen].join('\n'));
  // The others may be too short to be seen.
  for (const step of [2, 4]) expect(steps).toContain(`Étape ${step} sur 4`);
  const asked = maps.requests.length;
  await openPanel(page);
  await button(items(page), /^Voir/).click();
  await expect(panel(page).getByRole('group')).toHaveCount(2);
  await expect(
    panel(page)
      .getByRole('img', { name: /^Carte sud/ })
      .first(),
  ).toBeVisible();
  await expect.poll(() => panel(page).locator('img[src^="data:"]').count()).toBe(2);
  expect(maps.requests).toHaveLength(asked);
  await shoot(page, 'view-maps');
});

test('a person who only reads sees the same list, and why one is closed', async ({ page, service }) => {
  service.seed(ID, report());
  Object.assign(service.find(ID), { owner: 'amber', access: 'read', shared: true });
  const [refused, unknown] = [keep(service, 'Fermée'), keep(service, 'À vérifier')];
  keep(service, 'Ouverte');
  service.closed.set(refused.id, 'refused').set(unknown.id, 'unknown');
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await button(page, 'Éditions').press('Enter');
  await expect(items(page)).toHaveCount(3);
  await expect(button(panel(page), 'Figer une édition')).toHaveCount(0);
  await expect(items(page).nth(2)).toContainText('Vous ne pouvez pas ouvrir cette édition');
  await expect(button(items(page).nth(2), /./)).toHaveCount(0);
  await expect(items(page).nth(1)).toContainText('n’a pas pu vérifier');
  expect(await small(panel(page).getByRole('button'))).toEqual([]);
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await shoot(page, 'reader-320');
  service.closed.delete(unknown.id);
  await button(items(page).nth(1), 'Réessayer').press('Enter');
  await expect(button(items(page).nth(1), /^Voir/)).toBeVisible();
  await button(items(page).first(), /^Voir/).press('Enter');
  await expect(panel(page).getByRole('img', { name: 'Ancien bilan' })).toBeVisible();
  await expect(button(panel(page), /^Produire/)).toHaveCount(0);
  await expectAccessible(page);
  await shoot(page, 'reader-view-320');
  await button(panel(page), 'Fermer').press('Enter');
  await expect(button(page, 'Éditions')).toBeFocused();
});
