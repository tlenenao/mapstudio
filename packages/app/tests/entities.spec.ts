import { type Definition, type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, PARTS, repairsIn, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { type DataBlock, dataBlock } from '../src/blocks/data-blocks.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const WIDER = `${LOCATED.source.layerUrl}7`;
const REPAIRS: Indicator = {
  ...LOCATED,
  references: [
    ...LOCATED.references,
    { id: 'other', label: 'Tous les ateliers', level: null, source: { layerUrl: WIDER, label: 'Suivi' } },
  ],
};
const LOCATED_PARTS: Indicator = { ...REPAIRS, ...PARTS, entityFields: REPAIRS.entityFields };
// 35 in the first sector, 47 in all.
const ROWS = repairsIn([
  ['Z01', 10],
  ['Z02', 20],
  ['Z03', 5],
  ['Z04', 12],
]);
const EMERALD = { level: 'zone', code: 'Z02' };

type Request = Extract<DataBlock['data'], { from: 'catalogue' }>['request'];
function pageWith(...requests: (Partial<Request> & { type?: DataBlock['type'] })[]): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  requests.forEach(({ type = 'kpi', ...request }, i) => {
    const block = dataBlock(type, `block-${i}`, REPAIRS);
    if (block.data.from === 'catalogue') Object.assign(block.data.request, request);
    const rect = { x: 15 + 90 * (i % 2), y: 15 + 70 * Math.floor(i / 2), width: 80, height: 60 };
    pageOf(definition).blocks.push({ ...block, placement: { mode: 'free', rect, rotation: 0, z: i } });
  });
  return definition;
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(sheet(page)).toBeVisible();
}
const sheet = (page: Page) => page.getByRole('region', { name: 'Page' });
/** Beside a value. Each text is there twice: to copy, and as it is drawn. */
const mention = (page: Page, text: string) => sheet(page).getByText(text).first();
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const figure = (page: Page, value: number) =>
  sheet(page).getByRole('img', { name: `Réparations : ${value}, année 2024.` });
const list = (page: Page, name: string) => settings(page).getByRole('button', { name });
async function choose(page: Page, name: string, option: string) {
  await list(page, name).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const select = (page: Page, i: number) => page.locator(`[data-frame="block-${i}"]`).click();
/** Those of the figures: the tables of the zonings have no such field. */
const asked = ({ queries }: Portal) => queries.filter(({ where = '' }) => where.includes('repaired_on'));

test.beforeEach(({ portal }) => {
  portal.indicators = [REPAIRS, LOCATED_PARTS];
  portal.settings = () => ({ zonings: [ZONES, SECTORS] });
  portal.tables = {
    [REPAIRS.source.layerUrl]: ROWS,
    [WIDER]: ROWS,
    [ZONES.source.layerUrl]: ZONE_ROWS,
    [SECTORS.source.layerUrl]: SECTOR_ROWS,
  };
});

test('the territory of the page: the blocks that follow it change together, with one question', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith({}, {}, {}, { entity: { level: 'zone', code: 'Z04' } }));
  await open(page);
  await expect(figure(page, 47)).toHaveCount(3);
  await expect(figure(page, 12)).toHaveCount(1);
  const before = asked(portal).length;
  await choose(page, 'Territoire', 'Un territoire choisi');
  await choose(page, 'Découpage', 'Zone');
  const field = page.getByRole('combobox', { name: 'Zone' });
  await field.fill('emer');
  await expect(page.getByRole('option')).toHaveText(['Émeraude']);
  await page.getByRole('option').click();
  await expect(figure(page, 20)).toHaveCount(3);
  await expect(figure(page, 12)).toHaveCount(1);
  expect(asked(portal).length - before).toBe(1);
  await expect(field).toHaveValue('Émeraude');
  await expectAccessible(page);
  // One step.
  await press(page, 'Annuler (Ctrl+Z)');
  await expect(figure(page, 47)).toHaveCount(3);
  await press(page, 'Rétablir (Ctrl+Maj+Z)');
  await expect(figure(page, 20)).toHaveCount(3);
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect.poll(() => service.find(ID).definition.parameters.entity).toEqual(EMERALD);
  // A block may leave it, and come back.
  await select(page, 0);
  await expect(list(page, 'Territoire')).toContainText('Comme la page');
  await choose(page, 'Territoire', 'Aucun, toute l’étendue');
  await expect(figure(page, 47)).toHaveCount(1);
  await choose(page, 'Territoire', 'Comme la page');
  await expect(figure(page, 20)).toHaveCount(3);
});
test('five thousand territories: found from the keyboard, a hundred at most in the page', async ({
  page,
  portal,
  service,
}) => {
  portal.tables[ZONES.source.layerUrl] = Array.from({ length: 5000 }, (_, i) => ({
    ...{ OBJECTID: i + 1, code: `C${i}`, name: `Quartier ${i}`, sector_code: 'S1', residents: 10 },
    ...(i === 4321 && { code: 'Z02', name: 'Émeraude' }),
  }));
  const definition = pageWith({});
  definition.parameters.entity = { level: 'zone', code: 'Z01' };
  service.seed(ID, definition);
  await open(page);
  const field = page.getByRole('combobox', { name: 'Zone' });
  // One that the table no longer has.
  await expect(settings(page).getByText('Le territoire « Z01 » n’est plus dans cette liste.')).toBeVisible();
  await field.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option')).toHaveCount(100);
  await expect(settings(page).getByText(/^100 territoires affichés sur 5000\./)).toBeAttached();
  await page.keyboard.type('éme');
  await expect(page.getByRole('option')).toHaveText(['Émeraude']);
  // From the press to the next frame, in the page.
  const took = await field.evaluate(async (input: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const start = performance.now();
    set?.call(input, 'quart');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return performance.now() - start;
  });
  await expect(page.getByRole('option')).toHaveCount(100);
  // About 60 alone, for 100 wanted: the rest is for a busy machine.
  expect(took).toBeLessThan(400);
  await field.fill('éme');
  await expect(page.getByRole('option')).toHaveText(['Émeraude']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(figure(page, 20)).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Émeraude');
  // What matches nothing changes nothing.
  await field.fill('zzz');
  await expect(page.getByText('Aucun territoire ne correspond.')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(field).toHaveValue('Émeraude');
});
test('a reference beside a figure: its value, that it is masked, or that it is missing', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith({}));
  await open(page);
  await expect(figure(page, 47)).toHaveCount(1);
  await select(page, 0);
  const reference = 'Comparer à une référence';
  await expect(
    settings(page).getByText('Choisissez un territoire : la référence est plus large'),
  ).toBeVisible();
  await choose(page, 'Territoire', 'Un territoire choisi');
  await choose(page, 'Découpage', 'Zone');
  await page.getByRole('combobox', { name: 'Zone' }).fill('emer');
  await page.getByRole('option', { name: 'Émeraude' }).click();
  await choose(page, reference, 'Son secteur');
  await expect(mention(page, 'Son secteur : 35')).toBeVisible();
  await expectAccessible(page);

  portal.tables[WIDER] = null;
  await choose(page, reference, 'Tous les ateliers');
  const notice = settings(page).getByText(/La référence n’a pas pu être calculée\./);
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(figure(page, 20)).toHaveCount(1);
  portal.tables[WIDER] = ROWS;
  const before = asked(portal).length;
  await press(page, 'Réessayer');
  await expect(mention(page, 'Tous les ateliers : 47')).toBeVisible();
  await expect(notice).toHaveCount(0);
  // The figure itself is not asked again.
  expect(
    asked(portal)
      .slice(before)
      .filter(({ where = '' }) => where.includes("'Z02'")),
  ).toEqual([]);
});
test('a protected reference is said to be masked', async ({ page, portal, service }) => {
  portal.indicators = [{ ...REPAIRS, disclosureThreshold: 11 }];
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z01', 9],
    ['Z04', 12],
  ]);
  service.seed(ID, pageWith({ entity: { level: 'zone', code: 'Z01' }, reference: 'sector' }));
  await open(page);
  await expect(mention(page, 'Référence masquée')).toBeVisible();
  expect(await sheet(page).innerText()).not.toMatch(/\b9\b/);
});
test('a second indicator, under the groups of the first', async ({ page, service }) => {
  service.seed(ID, pageWith({ type: 'chart' }));
  await open(page);
  await select(page, 0);
  await choose(page, 'Deuxième indicateur', 'Pièces changées');
  await expect(list(page, 'Troisième indicateur')).toHaveCount(0);
  await choose(page, 'Forme', 'Haltères');
  await expect(sheet(page).getByRole('img', { name: /Pièces changées/ })).toBeVisible();
  await press(page, 'Annuler (Ctrl+Z)');
  await press(page, 'Annuler (Ctrl+Z)');
  await expect(list(page, 'Deuxième indicateur')).toContainText('Aucun');
});
test('a zoning that is gone, and a newer version: said, and changed only when asked', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [{ ...REPAIRS, version: 2, name: 'Réparations finies' }];
  portal.versions = [{ content: REPAIRS, retired: false }];
  portal.settings = () => ({ zonings: [SECTORS] });
  const definition = pageWith({ entity: null });
  definition.parameters.entity = EMERALD;
  service.seed(ID, definition);
  await open(page);
  await expect(figure(page, 47)).toHaveCount(1);
  await expect(settings(page).getByText('Ce découpage n’est plus disponible.')).toBeVisible();
  await expectAccessible(page);
  await select(page, 0);
  await expect(settings(page).getByText('Une version plus récente existe.')).toBeVisible();
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  expect(service.find(ID).definition).toEqual(definition);
  await press(page, 'Mettre à jour');
  await expect(page.getByRole('heading', { level: 2, name: 'Chiffre clé' })).toBeFocused();
  await expect(sheet(page).getByRole('img', { name: /^Réparations finies : 47/ })).toBeVisible();
  await expect(settings(page).getByText('Une version plus récente existe.')).toHaveCount(0);
  await press(page, 'Annuler (Ctrl+Z)');
  await expect(figure(page, 47)).toHaveCount(1);
});
test('a choice, or a list, that did not load is asked for again', async ({ page, portal, service }) => {
  const file = /\/assets\/EntityPicker-.*\.js/;
  await page.route(file, (route) => route.abort());
  portal.tables[ZONES.source.layerUrl] = null;
  service.seed(ID, pageWith({}));
  await open(page);
  await choose(page, 'Territoire', 'Un territoire choisi');
  await expect(page.getByRole('alert')).toHaveText('Le choix du territoire n’a pas pu être chargé.');
  await page.unroute(file);
  await press(page, 'Réessayer');
  await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
  await choose(page, 'Découpage', 'Zone');
  await expect(page.getByRole('alert')).toHaveText('La liste des territoires n’a pas pu être lue.');
  portal.tables[ZONES.source.layerUrl] = ZONE_ROWS;
  await press(page, 'Réessayer');
  await expect(page.getByRole('combobox', { name: 'Zone' })).toBeVisible();
});
