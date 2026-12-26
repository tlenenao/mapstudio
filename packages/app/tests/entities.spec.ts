import {
  type Block,
  blockSchema,
  type ChartKind,
  type ChartOptions,
  chartKindSchema,
  type Definition,
  type Indicator,
  neutralRequest,
  newDefinition,
  newMapBlock,
  pageOf,
} from '@mapstudio/core';
import { LOCATED, PARTS, repairsIn, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { DataBlock } from '../src/data/bindings.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { texts } from '../src/texts.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { draftsOf, type Portal, signIn } from './portal.ts';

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
    pageOf(definition).blocks.push({
      ...block,
      placement: { mode: 'free', slot: null, density: null, rect, rotation: 0, z: i },
    });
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
/** By the end of its name, which starts with what is chosen: « Second regroupement » is another list. */
const list = (page: Page, name: string) =>
  settings(page).getByRole('combobox', { name: new RegExp(`${name}$`) });
async function choose(page: Page, name: string, option: string) {
  await list(page, name).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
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

test('a zone without a code is not in the list, which says so', async ({ page, portal, service }) => {
  const nameless = { OBJECTID: 99, code: ' ', name: 'Perdue', sector_code: 'S1', residents: 10 };
  portal.tables[ZONES.source.layerUrl] = [...ZONE_ROWS, nameless];
  service.seed(ID, pageWith({}));
  await open(page);
  await choose(page, 'Territoire', 'Un territoire choisi');
  await choose(page, 'Découpage', 'Zone');
  await expect(settings(page).getByText('1 zone sans code n’est pas affichée.')).toBeVisible();
  const field = page.getByRole('combobox', { name: 'Zone' });
  await field.fill('perdue');
  await expect(page.getByText('Aucun territoire ne correspond.')).toBeVisible();
  await field.fill('emer');
  await expect(page.getByRole('option')).toHaveText(['Émeraude']);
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
  await expect(listbox(page).getByRole('option')).toHaveText(['Émeraude']);
  await listbox(page).getByRole('option').click();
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
  await expect(list(page, 'Territoire').locator('option:checked')).toHaveText('Comme la page');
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
  // The focus brings the field into view, and a scroll closes an open list: nobody presses a key before the next frame.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.keyboard.press('ArrowDown');
  await expect(listbox(page).getByRole('option')).toHaveCount(100);
  await expect(settings(page).getByText(/^100 territoires affichés sur 5000\./)).toBeAttached();
  await page.keyboard.type('éme');
  await expect(listbox(page).getByRole('option')).toHaveText(['Émeraude']);
  // React gives an element a new object of properties at each render of what holds it.
  // The open list hides them from a screen reader.
  const around = [
    ...['Annuler (Ctrl+Z)', 'Chiffre clé'].map((name) =>
      page.getByRole('button', { name, includeHidden: true }).last(),
    ),
    ...['Territoire', 'Découpage'].map((name) =>
      page.getByRole('combobox', { name, includeHidden: true }).last(),
    ),
  ];
  const propertiesOf = (one: Locator) =>
    one.evaluateHandle((element) => {
      const key = Object.keys(element).find((name) => name.startsWith('__reactProps$'));
      if (!key) throw new Error('not rendered by React');
      return (element as unknown as Record<string, unknown>)[key];
    });
  const before = await Promise.all(around.map(propertiesOf));
  // From the press to the next frame, in the page. The best of five: another program may hold the machine.
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    times.push(
      await field.evaluate(async (input: HTMLInputElement) => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        const start = performance.now();
        set?.call(input, 'quart');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
        return performance.now() - start;
      }),
    );
    await expect(listbox(page).getByRole('option')).toHaveCount(100);
    await field.fill('éme');
    await expect(listbox(page).getByRole('option')).toHaveText(['Émeraude']);
  }
  expect(Math.min(...times)).toBeLessThan(100);
  // What is typed renders the field and its list, and nothing around them.
  const after = await Promise.all(around.map(propertiesOf));
  for (const [i, one] of before.entries())
    expect.soft(await page.evaluate(([a, b]) => a === b, [one, after[i]]), `${around[i]}`).toBe(true);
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
// With the keys, as a person does: `fill` writes all at once.
for (const [how, keys] of Object.entries({
  'all at once': ['Control+a', 'Backspace'],
  'letter by letter': ['End', ...Array(8).fill('Backspace')],
  'from its start': ['Home', 'Shift+End', 'Delete'],
}))
  test(`the name of a territory is erased ${how}, and another one typed`, async ({ page, service }) => {
    const definition = pageWith({});
    definition.parameters.entity = EMERALD;
    service.seed(ID, definition);
    await open(page);
    const field = page.getByRole('combobox', { name: 'Zone' });
    await expect(field).toHaveValue('Émeraude');
    await field.click();
    for (const key of keys) await page.keyboard.press(key);
    await expect(field).toHaveValue('');
    await page.keyboard.type('indi', { delay: 30 });
    await expect(field).toHaveValue('indi');
    await expect(listbox(page).getByRole('option')).toHaveText(['Indigo']);
    // The panel scrolls under the list: what is typed stays.
    await field.evaluate(
      (input) =>
        new Promise((done) => {
          window.addEventListener('scroll', () => requestAnimationFrame(done), { once: true, capture: true });
          input.closest('aside')?.scrollBy(0, 30);
        }),
    );
    await expect(field).toHaveValue('indi');
    await expect(listbox(page).getByRole('option')).toHaveText(['Indigo']);
    // Left there, it is still the one that was chosen.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(field).toHaveValue('Émeraude');
    await expect(figure(page, 20)).toHaveCount(1);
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
  await listbox(page).getByRole('option', { name: 'Émeraude' }).click();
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
test('a saved page that asks too much of a layer with a threshold loses nothing, and says why', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [{ ...REPAIRS, disclosureThreshold: 11 }];
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z01', 9],
    ['Z04', 12],
  ]);
  const saved = pageWith({ entity: { level: 'zone', code: 'Z01' }, reference: 'sector' });
  service.seed(ID, saved);
  await open(page);
  await expect(
    sheet(page)
      .getByText(/Ces données protègent les petits effectifs/)
      .first(),
  ).toBeAttached();
  expect(await sheet(page).innerText()).not.toMatch(/\b9\b/);
  expect(asked(portal).filter(({ where = '' }) => where.includes("'Z01'"))).toEqual([]);
  expect(service.find(ID).definition).toEqual(saved);
});
test('a second indicator, under the groups of the first', async ({ page, service }) => {
  service.seed(ID, pageWith({ type: 'chart' }));
  await open(page);
  await select(page, 0);
  await choose(page, 'Deuxième indicateur', 'Pièces changées');
  await expect(list(page, 'Troisième indicateur')).toHaveCount(0);
  await settings(page).getByText('Autres formes', { exact: true }).click();
  await press(page, 'Haltères');
  await expect(sheet(page).getByRole('img', { name: /Pièces changées/ })).toBeVisible();
  await press(page, 'Annuler (Ctrl+Z)');
  await press(page, 'Annuler (Ctrl+Z)');
  await expect(list(page, 'Deuxième indicateur').locator('option:checked')).toHaveText('Aucun');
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
test('no zoning: the focus stays on the list, for the page and for a block', async ({ page, service }) => {
  const definition = pageWith({ entity: EMERALD });
  definition.parameters.entity = EMERALD;
  service.seed(ID, definition);
  await open(page);
  for (const place of ['page', 'block']) {
    if (place === 'block') await select(page, 0);
    await expect(page.getByRole('combobox', { name: 'Zone' })).toHaveValue('Émeraude');
    await list(page, 'Découpage').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox', { name: 'Zone' })).toHaveCount(0);
    await expect(list(page, 'Découpage')).toBeFocused();
  }
  await expect(figure(page, 47)).toHaveCount(1);
  await press(page, 'Annuler (Ctrl+Z)');
  await expect(figure(page, 20)).toHaveCount(1);
});
test('a territory that is gone gives no figure, and stops the export. One without a row keeps its zero', async ({
  page,
  service,
}) => {
  const own = { entity: { level: 'zone', code: 'Z05' } };
  const definition = pageWith({}, own, { type: 'chart' });
  definition.parameters.entity = { level: 'zone', code: 'Z99' };
  service.seed(ID, definition);
  await open(page);
  await expect(figure(page, 0)).toHaveCount(1);
  const gone = 'Ce territoire est introuvable : il a été supprimé, ou son code a changé.';
  for (const i of [0, 2]) {
    await expect(page.locator(`[data-block="block-${i}"]`)).toContainText(gone);
    expect(await page.locator(`[data-block="block-${i}"]`).innerText()).not.toMatch(/\d/);
  }
  await expect(
    settings(page)
      .getByText(new RegExp(`^Bloc .+ : ${gone}`))
      .first(),
  ).toBeVisible();
  // Another try would find nothing more.
  await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole('button', { name: /^Exporter/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Choisissez un autre territoire, ou retirez le bloc.');
});
test('another indicator is offered only if it knows the groups of the block', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [REPAIRS, { ...LOCATED_PARTS, dimensions: [] }];
  service.seed(ID, pageWith({ type: 'chart' }, { type: 'chart', with: ['parts@1'] }));
  await open(page);
  await select(page, 0);
  await expect(list(page, 'Regroupement')).toBeVisible();
  await expect(list(page, 'Deuxième indicateur')).toHaveCount(0);
  await choose(page, 'Regroupement', 'mois');
  await expect(list(page, 'Deuxième indicateur')).toBeVisible();
  // Already there: said once, with its name, and without a try that would change nothing.
  await select(page, 1);
  await expect(list(page, 'Deuxième indicateur').locator('option:checked')).toHaveText('Pièces changées');
  await expect(
    settings(page).getByText(
      'L’indicateur « Pièces changées » n’est pas affiché. Ce regroupement n’existe pas pour cet indicateur.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0);
  await choose(page, 'Deuxième indicateur', 'Aucun');
  await expect(settings(page).getByText(/n’est pas affiché/)).toHaveCount(0);
});
const at = (i: number) => ({
  ...({ id: `other-${i}`, mode: 'locked', alt: 'Dit', group: null } as const),
  placement: {
    ...({ mode: 'free', slot: null, density: null, rotation: 0, z: 30 + i } as const),
    rect: { x: 15 + 20 * i, y: 230, width: 18, height: 18 },
  },
});
const written = (): Block => ({
  ...at(0),
  ...{ type: 'text', role: 'body' },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'Écrit' }] }] as never,
});
const removable = (): Block => ({
  ...at(6),
  ...{ type: 'shape', shape: 'rectangle', paint: { kind: 'solid', color: null } },
});
/** Once it is changed, a page that has the two blocks above keeps none of these values. */
async function expectNoneSaved(page: Page, service: FakeService, values: RegExp) {
  const wordsOf = (kept: unknown): string[] => {
    if (typeof kept === 'string') return [kept];
    return kept && typeof kept === 'object' ? Object.values(kept).flatMap(wordsOf) : [];
  };
  service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
  await page.locator('[data-frame="other-6"]').press('Delete');
  await expect.poll(async () => wordsOf(await draftsOf(page))).toContain('Écrit');
  await expect.poll(async () => JSON.stringify(await draftsOf(page))).toContain('"paragraphs"');
  expect(wordsOf(await draftsOf(page)).filter((text) => values.test(text))).toEqual([]);
  service.fate = () => 'served';
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect.poll(() => wordsOf(service.find(ID).layout)).toContain('Écrit');
  expect(wordsOf(service.find(ID)).filter((text) => values.test(text))).toEqual([]);
}
test('no value of the data is saved, neither by the service nor on this device', async ({
  page,
  context,
  portal,
  service,
}) => {
  // The services of the maps are not here: the map says so, and the rest of the page is whole.
  await context.route('**/sharing/rest/portals/self?*', (route) => route.fulfill({ status: 503 }));
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z01', 137],
    ['Z02', 211],
    ['Z03', 3],
    ['Z04', 313],
  ]);
  const own = { ...LOCATED_PARTS.source, layerUrl: LOCATED_PARTS.source.layerUrl.replace(/0$/, '9') };
  portal.tables[own.layerUrl] = portal.tables[REPAIRS.source.layerUrl] ?? null;
  const protectedParts = {
    ...{ ...LOCATED_PARTS, id: 'few', name: 'Peu de cas' },
    ...{ source: own, disclosureThreshold: 5 },
  };
  portal.indicators = [
    REPAIRS,
    LOCATED_PARTS,
    protectedParts,
    { ...LOCATED_PARTS, id: 'plain', dimensions: [] },
  ];
  const by = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
  const definition = pageWith(
    { reference: 'sector' },
    { type: 'chart', entity: null, groupBy: by, with: ['parts@1'] },
    // Refused, partly missing, and gone.
    { type: 'chart', entity: null, groupBy: by, indicator: 'few@1' },
    { type: 'chart', entity: null, groupBy: by, with: ['plain@1'] },
    { entity: { level: 'zone', code: 'Z99' } },
    { type: 'chart', entity: null, groupBy: by, compare: 'previous-year' },
  );
  definition.parameters.entity = EMERALD;
  const request = {
    ...{ ...neutralRequest(), indicator: 'repairs@1', groupBy: by, compare: 'none' as const },
    entity: null,
  };
  const others: Block[] = [
    written(),
    { ...at(1), type: 'text', role: 'sources', mode: 'auto', text: [] },
    { ...newMapBlock('', at(2).placement), ...at(2) },
    {
      ...{ ...at(3), type: 'table', title: null, data: { from: 'catalogue', request } },
      placement: { ...at(3).placement, rect: { x: 15, y: 250, width: 80, height: 40 } },
      decor: { bars: true, arrows: false, heat: false, sparkline: false },
    },
    { ...at(4), type: 'pictogram', icon: 'wrench', tint: 'text' },
    {
      ...{ ...at(5), type: 'image', asset: null, tone: 'original' },
      crop: { x: 0, y: 0, width: 1, height: 1 },
    },
    removable(),
    { ...at(7), type: 'qr', url: 'https://example.org/' },
  ];
  const { blocks } = pageOf(definition);
  blocks.push(...others);
  // A new kind of block comes here too.
  const kinds = blockSchema.options.map(({ shape }) => shape.type.value);
  expect(new Set(blocks.map(({ type }) => type))).toEqual(new Set(kinds));
  service.seed(ID, definition);
  await open(page);
  // 137 + 211 + 3 in the sector, and 664 in all.
  await expect(mention(page, 'Son secteur : 351')).toBeVisible();
  await expect(sheet(page).getByText('Écrit').first()).toBeVisible();
  await expect(
    sheet(page)
      .getByText(/introuvable/)
      .first(),
  ).toBeVisible();
  const values =
    /(?<![\w.,-])(137|211|313|351|664|3)(?![\w.,-])|Slate|Émeraude|Indigo|Ochre|introuvable|secteur/;
  // The table is drawn, and not only its frame.
  await expect(
    page.locator('[data-block="other-3"]').getByText('313', { exact: true }).first(),
  ).toBeVisible();
  // It sees them where they are.
  expect(await sheet(page).innerText()).toMatch(values);
  await expectNoneSaved(page, service, values);
});

test('no value is saved with a key figure and its drawing, nor by a choice in the settings', async ({
  page,
  portal,
  service,
}) => {
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z01', 137],
    ['Z02', 211],
    ['Z03', 81],
    ['Z04', 313],
  ]);
  const by = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
  const definition = pageWith(
    { type: 'chart', groupBy: by },
    { groupBy: { kind: 'time', unit: 'month' } },
    ...[{}, {}],
  );
  const { blocks } = pageOf(definition);
  (['sparkline', 'gauge', 'progress'] as const).forEach((kind, i) => {
    const block = blocks[i + 1];
    if (block?.type !== 'kpi') throw new Error('a key figure is expected');
    block.kind = kind;
    if (kind !== 'sparkline') block.target = { value: 900, label: 'But' };
  });
  blocks.push(written(), removable());
  service.seed(ID, definition);
  await open(page);
  await expect(sheet(page).getByRole('img', { name: /^Réparations : 742.*But : 900/ })).toHaveCount(2);
  await select(page, 0);
  await choose(page, 'Mettre en avant', 'Indigo');
  for (const name of ['moyenne', 'ligne'])
    await press(page, `Ajouter ${name === 'ligne' ? 'une' : 'la'} ${name}`);
  await press(page, 'Ajouter ce repère');
  await press(page, 'Ajouter un commentaire');
  await choose(page, 'Emplacement', 'Émeraude');
  await expect(sheet(page).getByText('Commentaire').first()).toBeVisible();
  await expect(
    sheet(page)
      .getByText(/Moyenne simple/)
      .first(),
  ).toBeVisible();
  const values =
    /(?<![\w.,-])(137|211|81|313|742|185,5|64|60)(?![\w.,-])|Slate|Émeraude|Ochre|Indigo|Moyenne simple/;
  expect(await sheet(page).innerText()).toMatch(values);
  await expectNoneSaved(page, service, values);
});

type Form = Partial<Request> & { options?: Partial<ChartOptions> };
const BY_ZONE = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
const BY_MONTH = { kind: 'time', unit: 'month' } as const;
const BY_OUTCOME = { kind: 'dimension', dimension: 'outcome', limit: 4 } as const;
const IN_NORTH = { reference: 'all', entity: { level: 'sector', code: 'S1' } };
// The mean and a limit are drawn with their values, and a mark with its label.
const marks: ChartOptions['annotations'] = [
  { kind: 'line', at: 'mean', label: '' },
  { kind: 'callout', key: 'Z02', label: 'Repère' },
];
// What each form needs. A new one comes here too.
const FORMS: Record<ChartKind, Form> = {
  bar: { options: { annotations: marks, highlight: 'Z02' } },
  'grouped-bar': { splitBy: BY_OUTCOME, compare: 'previous-year' },
  'stacked-bar-100': { splitBy: BY_OUTCOME },
  line: { groupBy: BY_MONTH, options: { annotations: marks.slice(0, 1) } },
  area: { groupBy: BY_MONTH, splitBy: BY_OUTCOME, options: { multiples: true } },
  donut: {},
  histogram: { groupBy: BY_MONTH },
  lollipop: { splitBy: BY_OUTCOME, options: { multiples: true } },
  dumbbell: { with: ['parts@1'] },
  ranking: {},
  'reference-bar': { ...IN_NORTH, options: { annotations: marks } },
  bullet: { ...IN_NORTH, groupBy: { kind: 'none' } },
  'stacked-area': { groupBy: BY_MONTH, splitBy: BY_OUTCOME },
  slope: { compare: 'previous-year' },
  timeline: {
    groupBy: BY_MONTH,
    options: { annotations: [{ kind: 'event', key: '2024-02', label: 'Fête' }] },
  },
  waffle: {},
  pictograms: { options: { highlight: 'Z02' } },
  'box-plot': { indicator: 'wait@1', spread: true },
  pyramid: { indicator: 'ages@1', groupBy: { ...BY_ZONE, dimension: 'age' }, splitBy: BY_OUTCOME },
  scatter: { with: ['parts@1'], options: { highlight: 'Z02' } },
  bubble: { with: ['parts@1', 'wait@1'] },
  heatmap: { splitBy: BY_OUTCOME },
  'schematic-map': { indicator: 'wait@1', ...IN_NORTH },
  'locator-map': IN_NORTH,
};
const kinds = chartKindSchema.options;
const PER_PAGE = 6;
const PROBLEM = new RegExp(`\\. (${Object.values(texts.blocks.problems).join('|')})`, 'i');
for (let first = 0; first < kinds.length; first += PER_PAGE) {
  const some = kinds.slice(first, first + PER_PAGE);
  test(`no value is saved with ${some.join(', ')}`, async ({ page, portal, service }) => {
    portal.tables[REPAIRS.source.layerUrl] = repairsIn([
      ['Z01', 137],
      ['Z02', 211],
      ['Z03', 81],
      ['Z04', 313],
    ]).map((row, i) => ({ ...row, age: ['0-4', '5-9', '10-14'][i % 3] as string }));
    const age = { id: 'age', name: 'Âge', field: 'age', zoning: null };
    portal.indicators = [
      REPAIRS,
      LOCATED_PARTS,
      { ...LOCATED_PARTS, ...{ id: 'wait', name: 'Attente', measure: { kind: 'mean', field: 'wait_min' } } },
      { ...REPAIRS, id: 'ages', dimensions: [age, ...REPAIRS.dimensions] },
    ];
    const definition = pageWith(
      ...some.map((kind) => {
        const { options: _, ...request } = FORMS[kind];
        return {
          type: 'chart' as const,
          entity: null,
          groupBy: BY_ZONE,
          compare: 'none' as const,
          ...request,
        };
      }),
    );
    const { blocks } = pageOf(definition);
    some.forEach((kind, i) => {
      const block = blocks[i];
      if (block?.type !== 'chart') throw new Error('a chart is expected');
      block.kind = kind;
      Object.assign(block.options, FORMS[kind].options);
    });
    blocks.push(written(), removable());
    service.seed(ID, definition);
    await open(page);
    // Each one is drawn, but for the maps: no screen gives them the outlines of the zones yet.
    const drawn = sheet(page).getByRole('img', { name: /année 2024/ });
    await expect(drawn).toHaveCount(some.length);
    const refused = sheet(page).getByRole('img', { name: /Il faut le contour des zones\.$/ });
    await expect(refused).toHaveCount(some.filter((kind) => kind.endsWith('-map')).length);
    await expect(sheet(page).getByRole('img', { name: PROBLEM })).toHaveCount(await refused.count());
    const values =
      /(?<![\w.,-])(137|211|81|313|429|742|143|185,5|109|168|250|247|248|64|312|210|136|42,2|28,4)(?![\w.,-])|Slate|Émeraude|Ochre|Indigo|Moyenne simple/;
    expect(await sheet(page).innerText()).toMatch(values);
    await expectNoneSaved(page, service, values);
  });
}
