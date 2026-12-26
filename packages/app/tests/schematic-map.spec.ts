import {
  type ChartKind,
  type DataRequest,
  type Definition,
  type ExportRequest,
  type Indicator,
  newDefinition,
  pageOf,
  type SvgNode,
} from '@mapstudio/core';
import {
  drawn,
  LOCATED,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  SHAPE,
  ZONE_ROWS,
  ZONES,
} from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { texts } from '../src/texts.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { type Portal, signIn } from './portal.ts';

const GROUPED = /zones regroupées/;
const ID = '00000000-0000-4000-8000-000000000001';
const REPAIRS: Indicator = { ...LOCATED, disclosureThreshold: 5 };
const AREAS = { ...ZONES, hasShapes: true };
// The fifth zone has no repairs, the seventh too few to be shown alone.
const ROWS = repairsIn([
  ['Z01', 10],
  ['Z02', 20],
  ['Z03', 35],
  ['Z04', 12],
  ['Z06', 8],
  ['Z07', 2],
]);

function pageWith(...blocks: [ChartKind, Partial<DataRequest>?][]): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  blocks.forEach(([kind, request], i) => {
    const block = dataBlock('chart', `block-${i}`, REPAIRS);
    if (block.data.from !== 'catalogue') return;
    const groupBy = { kind: 'dimension', dimension: 'zone', limit: 50 } as const;
    Object.assign(block.data.request, { groupBy, compare: 'none', ...request });
    const rect = { x: 12 + 94 * (i % 2), y: 15 + 100 * Math.floor(i / 2), width: 90, height: 95 };
    Object.assign(block, {
      kind,
      placement: { mode: 'free', slot: null, density: null, rect, rotation: 0, z: i },
    });
    pageOf(definition).blocks.push(block);
  });
  return definition;
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(sheet(page)).toBeVisible();
}
const sheet = (page: Page) => page.getByRole('region', { name: 'Page' });
const map = (page: Page, says: string | RegExp) => sheet(page).getByRole('img', { name: says });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const select = (page: Page, i = 0) => page.locator(`[data-frame="block-${i}"]`).click();
const contours = ({ queries }: Portal) => queries.filter(({ returnGeometry }) => returnGeometry === 'true');
const figures = ({ queries }: Portal) => queries.filter(({ where = '' }) => where.includes('repaired_on'));

test.beforeEach(({ portal }) => {
  portal.indicators = [REPAIRS];
  portal.settings = () => ({ zonings: [AREAS, SECTORS], projection: 3035 });
  portal.tables = {
    [REPAIRS.source.layerUrl]: ROWS,
    [ZONES.source.layerUrl]: drawn(ZONE_ROWS),
    [SECTORS.source.layerUrl]: SECTOR_ROWS,
  };
});

test('two maps of one zoning: one reading of the contours, which a bar chart never asks for', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [LOCATED];
  service.seed(
    ID,
    pageWith(
      ['schematic-map'],
      ['bar'],
      ['locator-map', { entity: { level: 'zone', code: 'Z04' } }],
      ['schematic-map'],
    ),
  );
  await open(page);
  await expect(map(page, /^Carte schématique\. .* 1 zone non disponible\. Total : 87\.$/)).toHaveCount(2);
  await expect(map(page, /^Carte de localisation\. .*Indigo, parmi 4 zones\.$/)).toBeVisible();
  // A zone without data is neither a zero nor a blank.
  await expect(
    sheet(page)
      .getByText(/^Non disponible/)
      .first(),
  ).toBeVisible();
  for (const params of contours(portal))
    expect(params).toMatchObject({ outSR: '3035', outFields: 'OBJECTID,code,name' });
  // The two maps of everything, then the one of a zone among its neighbours.
  expect(contours(portal).map(({ where }) => where)).toHaveLength(2);
  for (const { returnGeometry } of figures(portal)) expect(returnGeometry).toBe('false');
  await expectAccessible(page);
});
test('a zone with too few cases is shown with its neighbour, and the map says so', async ({
  page,
  service,
}) => {
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await expect(
    map(page, /^Carte schématique\. .* 2 zones regroupées, une valeur par groupe\. Total : 87\.$/),
  ).toBeVisible();
  await expect(sheet(page).getByText(GROUPED).first()).toBeVisible();
  // Nothing says the 2 repairs of the seventh zone.
  await expect(sheet(page).getByText('2', { exact: true })).toHaveCount(0);
  await expectAccessible(page);
});
test('a page without a map reads no contours', async ({ page, portal, service }) => {
  service.seed(ID, pageWith(['bar']));
  await open(page);
  await expect(map(page, /Réparations/)).toBeVisible();
  expect(contours(portal)).toEqual([]);
  expect(portal.queries.filter(({ returnExtentOnly }) => returnExtentOnly)).toEqual([]);
});
test('contours that did not come: the block says so, and a new try reads only them', async ({
  page,
  portal,
  service,
}) => {
  const table = portal.tables[ZONES.source.layerUrl] ?? null;
  portal.tables[ZONES.source.layerUrl] = null;
  // The list of zones is the public list of a threshold: without one, only the contours fail.
  portal.indicators = [LOCATED];
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await select(page);
  await expect(
    settings(page).getByText(texts.data.noShapes(texts.data.errors.unreachable)).first(),
  ).toBeVisible();
  await expect(
    sheet(page)
      .getByText(/contour des zones/)
      .first(),
  ).toBeVisible();
  await expectAccessible(page);
  const before = figures(portal).length;
  portal.tables[ZONES.source.layerUrl] = table;
  await press(page, 'Réessayer');
  await expect(map(page, /^Carte schématique\. .* 1 zone non disponible/)).toBeVisible();
  expect(contours(portal)).toHaveLength(1);
  expect(figures(portal)).toHaveLength(before);
});
test('another entity: never its figures over the contours of the one before', async ({
  page,
  portal,
  service,
}) => {
  const definition = pageWith(['schematic-map']);
  definition.parameters.entity = { level: 'sector', code: 'S1' };
  service.seed(ID, definition);
  await open(page);
  await expect(sheet(page).getByText('Ochre').first()).toBeVisible();
  expect(contours(portal).at(-1)?.where).toBe("(sector_code = 'S1')");
  const late = Promise.withResolvers<void>();
  portal.before = (_url, params) => (params.returnGeometry === 'true' ? late.promise : undefined);
  const list = (name: string) => settings(page).getByRole('combobox', { name });
  await list('Secteur').fill('Sud');
  await listbox(page).getByRole('option', { name: 'Sud' }).click();
  await expect.poll(() => figures(portal).some(({ where = '' }) => where.includes("'S2'"))).toBe(true);
  await expect(sheet(page).getByText('Ochre').first()).toBeAttached();
  await expect(sheet(page).getByText('Indigo')).toHaveCount(0);
  late.resolve();
  await expect(sheet(page).getByText('Indigo').first()).toBeVisible();
  await expect(sheet(page).getByText('Ochre')).toHaveCount(0);
});
/** As many zones as in a real zoning, in uneven rows. The first ones have too few repairs to be shown alone. */
function manyZones(portal: Portal, count: number, few: number) {
  const width = Math.ceil(Math.sqrt(count * 1.4));
  const corner = (x: number, y: number) => [
    4_000_000 + 1000 * x + 330 * Math.sin(12.9 * x + 7.2 * y),
    3_000_000 - 1000 * y - 330 * Math.sin(5.3 * x + 11.7 * y),
  ];
  const codeOf = (i: number) => `C${String(i + 1).padStart(3, '0')}`;
  portal.tables[ZONES.source.layerUrl] = Array.from({ length: count }, (_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    const ring = [corner(x, y), corner(x + 1, y), corner(x + 1, y + 1), corner(x, y + 1), corner(x, y)];
    const own = {
      OBJECTID: i + 1,
      code: codeOf(i),
      name: `Zone ${i + 1}`,
      sector_code: 'S1',
      residents: 900,
    };
    return { ...own, [SHAPE]: { rings: [ring] } };
  });
  portal.tables[REPAIRS.source.layerUrl] = repairsIn(
    Array.from(
      { length: count },
      (_, i) => [codeOf(i), i < few ? 3 : 5 + ((i * 13) % 23)] as [string, number],
    ),
  );
}
const form = (page: Page, name: string) =>
  settings(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
test('« Où ? »: from the question to a map, to bars, and back without undoing', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith());
  await open(page);
  await press(page, 'Graphique');
  await expect(page.getByRole('button', { name: 'Où ?', exact: true })).toHaveAccessibleDescription(
    'Sur une carte.',
  );
  expect(contours(portal)).toEqual([]);
  await press(page, 'Où ?');
  const drawn = map(page, /^Carte schématique\. Réparations par zone, .* 2 zones regroupées/);
  await expect(drawn).toBeVisible();
  const choice = (name: string) => form(page, name).getByRole('button', { name, exact: true });
  await expect(choice('Carte schématique')).toHaveAttribute('aria-pressed', 'true');
  await expect(choice('Carte de situation')).toHaveAttribute('aria-disabled', 'true');
  await expect(choice('Carte de situation')).toHaveAccessibleDescription(/Mettre en avant/);
  await expectAccessible(page);
  const ask = async (question: string) => {
    await settings(page)
      .getByRole('combobox', { name: /Question$/ })
      .click();
    await listbox(page).getByRole('option', { name: question, exact: true }).click();
  };
  await ask('Qui est devant ?');
  const bars = map(page, /^Graphique en barres\. /);
  await expect(bars).toBeVisible();
  // Among the other forms, a map is offered before its contours are read again.
  await settings(page).getByText('Autres formes', { exact: true }).click();
  await expect(choice('Carte schématique')).not.toHaveAttribute('aria-disabled', 'true');
  await choice('Carte schématique').click();
  await expect(drawn).toBeVisible();
  await ask('Qui est devant ?');
  await expect(bars).toBeVisible();
  await ask('Où ?');
  await expect(drawn).toBeVisible();
  await expect(choice('Carte schématique')).toHaveAttribute('aria-pressed', 'true');
  // By another grouping, there is no zone: it says why, and what to do.
  await ask('Comment ça évolue ?');
  await expect(map(page, /^Courbe\. /)).toBeVisible();
  await settings(page).getByText('Formes impossibles avec ces données', { exact: true }).click();
  await expect(choice('Carte schématique')).toHaveAttribute('aria-disabled', 'true');
  await expect(choice('Carte schématique')).toHaveAccessibleDescription(
    /^Une carte se dessine à partir de zones\. Choisissez un autre «.Regroupement.», par territoire\.$/,
  );
  expect(contours(portal)).toHaveLength(1);
});
for (const count of [300, 800])
  test(`${count} zones: each has its value, in one short text, and the bars keep their limit`, async ({
    page,
    portal,
    service,
  }) => {
    manyZones(portal, count, 4);
    service.seed(ID, pageWith(['schematic-map']));
    await open(page);
    const says = new RegExp(
      `^Carte schématique\\. .* ${count}.valeurs\\. .* 8.zones regroupées, une valeur par groupe\\. Total : [\\d\\s]+\\.$`,
    );
    await expect(map(page, says)).toBeVisible();
    const alt = (await map(page, says).getAttribute('aria-label')) ?? '';
    expect(alt).not.toMatch(/Autres|non disponible|protégée/);
    expect(alt.length).toBeLessThan(400);
    await expectAccessible(page);
    await select(page);
    const limit = settings(page).getByRole('textbox', { name: 'Nombre de groupes, « Autres » compris' });
    const question = settings(page).getByRole('combobox', { name: /Question$/ });
    await expect(question).toBeVisible();
    await expect(limit).toHaveCount(0);
    // The picture of a form, not one of its zones.
    expect(await form(page, 'Carte schématique').locator('path').count()).toBeLessThan(5);
    await question.click();
    await listbox(page).getByRole('option', { name: 'Qui est devant ?', exact: true }).click();
    await expect(limit).toHaveValue('50');
    await expect(map(page, /^Graphique en barres\. .* 49.valeurs\. .*Autres : /)).toBeVisible();
  });
test('bars that become a map, with slow contours: a wait, and never a lack', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith(['bar']));
  await open(page);
  await expect(map(page, /^Graphique en barres\. /)).toBeVisible();
  const late = Promise.withResolvers<void>();
  let isAsked = false;
  portal.before = (_url, params) => {
    if (params.returnGeometry !== 'true') return undefined;
    isAsked = true;
    return late.promise;
  };
  await select(page);
  await settings(page)
    .getByRole('combobox', { name: /Question$/ })
    .click();
  await listbox(page).getByRole('option', { name: 'Où ?', exact: true }).click();
  await expect.poll(() => isAsked).toBe(true);
  await expect(map(page, /^Graphique en barres\. /)).toHaveCount(0);
  await expect(page.getByText(/contour des zones/)).toHaveCount(0);
  late.resolve();
  await expect(map(page, /^Carte schématique\. .* 2 zones regroupées/)).toBeVisible();
});
test('one small map for each series of 2,000 zones: refused at once, without reading the figures', async ({
  page,
  portal,
  service,
}) => {
  // With a threshold, its second grouping is refused before.
  portal.indicators = [LOCATED];
  manyZones(portal, 2000, 4);
  const definition = pageWith([
    'schematic-map',
    { splitBy: { kind: 'dimension', dimension: 'outcome', limit: 5 } },
  ]);
  const [block] = pageOf(definition).blocks;
  if (block?.type === 'chart') block.options.multiples = true;
  service.seed(ID, definition);
  await open(page);
  await select(page);
  await expect(settings(page).getByText(texts.data.tooManyMaps).first()).toBeVisible();
  await expect(
    sheet(page)
      .getByText(/trop de zones/)
      .first(),
  ).toBeVisible();
  expect(figures(portal)).toEqual([]);
  // What to do is there.
  const box = settings(page).getByRole('checkbox', { name: 'Un petit graphique par série' });
  await expect(box).toBeChecked();
  await expectAccessible(page);
  // Followed: one map, which asks for its zones only. The second grouping stays for another form.
  await settings(page).getByText('Un petit graphique par série', { exact: true }).click();
  await expect(map(page, /^Carte schématique\. .* 2.?000.valeurs\./)).toBeVisible();
  expect(figures(portal).length).toBeGreaterThan(0);
  expect(JSON.stringify(figures(portal))).not.toContain('outcome');
  await expect(
    settings(page)
      .getByRole('combobox', { name: /Second regroupement$/ })
      .locator('option:checked'),
  ).toHaveText('Issue');
});
test('a map of one zone, before it is chosen: the setting that it names is there', async ({
  page,
  service,
}) => {
  service.seed(ID, pageWith(['locator-map']));
  await open(page);
  await expect(map(page, /Il faut choisir l’entité à montrer/)).toBeVisible();
  await select(page);
  await settings(page)
    .getByRole('combobox', { name: /Mettre en avant$/ })
    .click();
  await listbox(page).getByRole('option', { name: 'Indigo', exact: true }).click();
  await expect(map(page, /Indigo, parmi \d zones\.$/)).toBeVisible();
});
test('contours that failed: the setting that the map of one zone names is there', async ({
  page,
  portal,
  service,
}) => {
  portal.tables[ZONES.source.layerUrl] = null;
  portal.indicators = [LOCATED];
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await select(page);
  await expect(
    form(page, 'Carte de situation').getByRole('button', { name: 'Carte de situation' }),
  ).toHaveAccessibleDescription(/Mettre en avant/);
  await expect(settings(page).getByRole('combobox', { name: /Mettre en avant$/ })).toBeVisible();
});
test('too many zones: a sentence, and no part of a map', async ({ page, portal, service }) => {
  portal.tables[ZONES.source.layerUrl] = Array.from({ length: 2001 }, (_, i) => ({
    ...{ OBJECTID: i + 1, code: `C${i}`, name: `Zone ${i}`, sector_code: 'S1', residents: 1 },
  }));
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await select(page);
  await expect(
    settings(page)
      .getByText(/Ce découpage est trop détaillé pour une carte schématique\./)
      .first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Réessayer', exact: true })).toHaveCount(0);
  expect(contours(portal)).toEqual([]);
});
test('a zoning without contours: the block says why, and nothing is asked', async ({
  page,
  portal,
  service,
}) => {
  portal.settings = () => ({ zonings: [ZONES, SECTORS] });
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await select(page);
  await expect(settings(page).getByText(texts.data.askContours).first()).toBeVisible();
  expect(contours(portal)).toEqual([]);
});
test('codes written in another way: the map says so, with one of each side', async ({
  page,
  portal,
  service,
}) => {
  const table = drawn(ZONE_ROWS).map((row) => ({ ...row, code: String(row.code).replace('Z0', '') }));
  portal.tables[ZONES.source.layerUrl] = table;
  portal.indicators = [LOCATED];
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await expect(
    map(page, /Aucune donnée n’a le code d’une zone de la carte\. Données : « Z\d+ »\. Carte : « \d »\.$/),
  ).toBeVisible();
});
test('with a threshold too, no zone is said to have zero', async ({ page, portal, service }) => {
  const table = drawn(ZONE_ROWS).map((row) => ({ ...row, code: String(row.code).replace('Z0', '') }));
  portal.tables[ZONES.source.layerUrl] = table;
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  // Without the code of the data, that the public list does not have.
  await expect(map(page, /Aucune donnée n’a le code d’une zone de la carte\.$/)).toBeVisible();
});
test('a contour that cannot be read, and figures of a zone without contour, are counted', async ({
  page,
  portal,
  service,
}) => {
  portal.tables[ZONES.source.layerUrl] = drawn(ZONE_ROWS)
    .slice(0, 5)
    .map((row, i) =>
      i === 1
        ? {
            ...row,
            [SHAPE]: {
              rings: [
                [
                  [0, 0],
                  [1, 1],
                  [2, 0],
                ],
              ],
            },
          }
        : row,
    );
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await expect(
    sheet(page)
      .getByText(/contours? illisible/)
      .first(),
  ).toBeVisible();
  await expect(
    sheet(page)
      .getByText(/hors de la carte/)
      .first(),
  ).toBeVisible();
});

const tagsIn = (node: SvgNode): string[] => [
  node.tag,
  ...node.children.flatMap((child) => (typeof child === 'string' ? [] : tagsIn(child))),
];
test('exported, a map is made of contours and of words, without any image', async ({ page, service }) => {
  service.seed(ID, pageWith(['schematic-map']));
  await open(page);
  await expect(sheet(page).getByText(GROUPED).first()).toBeVisible();
  await press(page, 'Ajouter les sources');
  const asked = page.waitForRequest((request) => request.url().endsWith('/exports'));
  await page.route('**/api/definitions/*/exports', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
  );
  await press(page, 'Exporter…');
  await page.getByRole('dialog').getByRole('button', { name: 'Exporter', exact: true }).click();
  const { document } = (await asked).postDataJSON() as ExportRequest;
  const contents = document.pages[0]?.blocks.map(({ content }) => content) ?? [];
  const map = contents.find((content) => content.kind === 'drawing');
  if (!map) throw new Error('no drawing');
  const tags = new Set(tagsIn(map.drawing));
  expect([...tags]).toEqual(expect.arrayContaining(['path', 'text']));
  expect(tags).not.toContain('image');
  // As the renderer prints it.
  await page.goto('/render');
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(async (document) => {
    window.mapstudioRender?.(document);
    await window.mapstudioReady;
  }, document);
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  expect(pdf).toMatch(/\/Type\s*\/Font\b/);
  expect(pdf).toContain('/ToUnicode');
  expect(pdf).not.toMatch(/\/Subtype\s*\/Image/);
});
