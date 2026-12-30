import {
  type ComputedDocument,
  type DataResult,
  type Definition,
  type Indicator,
  newDefinition,
  pageOf,
  type Refresh,
} from '@mapstudio/core';
import { type LayerRow, layerAnswer, REPAIRS } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { addSources, dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { pageThemeOf } from '../src/theme.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { enter, expectSeen, reach, withOnlyKeys } from './keyboard.ts';
import { expectNoLeak, signIn } from './portal.ts';

const idOf = (i: number) => `00000000-0000-4000-8000-00000000000${i}`;
const NAMES = ['Ateliers', 'Vélos', 'Lampes'];
const layer = (i: number) => `${REPAIRS.source.layerUrl}${i}`;
/** One layer for each infographic: a source that fails is that of one of them. */
const indicators = NAMES.map(
  (name, i): Indicator => ({
    ...REPAIRS,
    ...{ id: `figure-${i}`, name, source: { ...REPAIRS.source, layerUrl: layer(i) } },
  }),
);
const rows = (count: number): LayerRow[] =>
  Array.from({ length: count }, (_, i) => ({
    ...{ OBJECTID: i + 1, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
    repaired_on: Date.UTC(2024, 5, 1 + (i % 28)),
  }));
const resultOf = (i: number, changes: Partial<DataResult>): DataResult => ({
  ...{ indicator: `figure-${i}@1`, name: NAMES[i] as string, unit: '', decimals: 0 },
  ...{ additivity: 'sum', direction: 'neutral', compare: 'none', points: [], total: 0 },
  ...{ period: { from: '2024-01-01', to: '2024-12-31' }, grouping: { kind: 'none' } },
  source: { label: 'Suivi', updatedAt: null, queriedAt: '2025-01-15T09:00:00.000Z' },
  ...changes,
});
function definitionOf(i: number): Definition {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'auto', text: `Bilan ${NAMES[i]}` };
  definition.refresh.every = 'year';
  pageOf(definition).blocks.push({
    ...dataBlock('kpi', 'kpi', indicators[i] as Indicator),
    placement: {
      mode: 'free',
      ...{ rect: { x: 15, y: 15, width: 90, height: 40 }, rotation: 0, z: 0, slot: null, density: null },
    },
  });
  // Without a title, no accessible file. Without its sources, no file at all.
  pageOf(definition).blocks.push({
    ...{ id: 'title', mode: 'auto', alt: null, group: null, type: 'text', role: 'title' },
    placement: {
      mode: 'free',
      rect: { x: 15, y: 70, width: 150, height: 15 },
      rotation: 0,
      z: 1,
      slot: null,
      density: null,
    },
    text: [{ kind: 'body', align: 'left', runs: [{ text: `Bilan ${NAMES[i]}` }] }],
  });
  addSources(definition, 'sources');
  return definition;
}
const documentOf = (definition: Definition): ComputedDocument => ({
  ...{ version: 2, title: definition.title.text, language: 'fr', bleed: 0, files: [] },
  theme: pageThemeOf(definition).theme,
  pages: definition.pages.map(() => ({
    ...{ title: 'Page', format: 'a4-portrait' },
    blocks: [
      {
        ...{ id: 'old', rect: { x: 20, y: 20, width: 60, height: 30 }, rotation: 0, alt: 'Ancien bilan' },
        content: { kind: 'shape', shape: 'rectangle', fill: '#336699' },
      },
    ],
  })),
  metadata: {
    ...{ author: 'demo', date: '2025-01-15T09:00:00.000Z', revision: 1 },
    ...{ sources: ['Suivi'], dataDate: null },
  },
});
/** Due, with an edition of these figures, if any. */
function seed(
  service: FakeService,
  i: number,
  before: Partial<DataResult> | null,
  change: (definition: Definition) => void = () => {},
  due: Partial<Refresh> = {},
): void {
  const definition = definitionOf(i);
  change(definition);
  const id = idOf(i);
  service.seed(id, definition);
  if (before) {
    const results = [{ block: 'kpi', result: resultOf(i, before) }];
    const document = documentOf(definition);
    service.freeze(id, { name: `Édition ${NAMES[i]}`, document, results });
  }
  const [last] = service.editions;
  service.refreshes.push({
    ...{ id, title: definition.title.text, every: 'year', isRolling: true },
    lastEdition: before && last ? { id: last.id, createdAt: '2025-01-15T09:00:00.000Z' } : null,
    ...due,
  });
}
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const draft = (page: Page) => page.getByRole('region', { name: 'Brouillon du jour' });
const changes = (page: Page) =>
  page.getByRole('list', { name: 'Chiffres qui changent' }).getByRole('listitem');
const missed = (page: Page) =>
  page.getByRole('list', { name: 'Ce qui n’est pas comparé' }).getByRole('listitem');
const due = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Infographies à actualiser' }).getByRole('button', { name });
const opened = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Figer et exporter' });
const link = (page: Page) => page.getByRole('link', { name: /à actualiser$/ });
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
}
async function open(page: Page): Promise<void> {
  await page.goto('/refresh');
  await signIn(page);
}
async function freeze(page: Page): Promise<void> {
  await button(page, 'Figer et exporter').click();
  await dialog(page).getByRole('button', { name: 'Figer et exporter' }).click();
}
/** Frozen by the screen itself, whose pages are then real, and due again. */
async function round(page: Page, service: FakeService): Promise<void> {
  await open(page);
  await expect(page.getByText('Aucune édition avant celle-ci : il n’y a rien à comparer.')).toBeVisible();
  await freeze(page);
  await expect(page.getByText(/est figée/)).toBeVisible();
  service.refreshes.push({
    ...{ id: idOf(0), title: 'Bilan Ateliers', every: 'year', isRolling: true },
    lastEdition: { id: service.editions[0]?.id as string, createdAt: '2025-01-15T09:00:00.000Z' },
  });
}
/** Still signed in. */
async function reopen(page: Page): Promise<void> {
  await page.goto('/refresh');
  await expect(draft(page)).toBeVisible();
}
const noChange = (page: Page) => page.getByText(/^(Aucun chiffre ne change|Données inchangées)/);
/** Two indicators side by side, in place of the figure. */
function table(definition: Definition): void {
  const page = pageOf(definition);
  const block = dataBlock('table', 'table', indicators[0] as Indicator);
  if (block.data.from === 'catalogue') block.data.request.with = ['figure-1@1'];
  const title = page.blocks[1];
  if (title) title.placement = { mode: 'grid', slot: 'banner', order: 0, span: null };
  page.blocks.splice(0, 1, block);
}
/** Whatever writes. */
const written = (service: FakeService) =>
  service.names().filter((name) => /^(PATCH|PUT|DELETE|POST)/.test(name));

test.beforeEach(async ({ page, portal }) => {
  await page.clock.setFixedTime(new Date('2025-03-15T09:00:00.000Z'));
  portal.indicators = indicators;
  portal.tables = Object.fromEntries(indicators.map((_, i) => [layer(i), rows(1310 - i)]));
});

test('P4: three are due: counted in the library, compared, then frozen with the keyboard alone', async ({
  page,
  portal,
  service,
}) => {
  seed(service, 0, { total: 1240 });
  seed(service, 1, { total: 1309 });
  seed(service, 2, { total: null, totalMasked: true });
  await page.goto('/');
  await signIn(page);
  await expect(link(page)).toHaveText('3 à actualiser');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Nothing is computed before the person asks for it.
  expect(portal.queries).toEqual([]);
  await withOnlyKeys(page, async () => {
    const start = Date.now();
    await enter(page, link(page));
    await expect(opened(page, 'Bilan Ateliers')).toBeVisible();
    await expect(draft(page).getByRole('img', { name: 'Ateliers : 1 310, année 2024.' })).toBeVisible();
    expect(Date.now() - start).toBeLessThan(10_000);
    await expect(changes(page)).toHaveText(['Ateliers : 1 240 → 1 310']);
    await expect(page.getByRole('region', { name: /^Édition gardée/ }).getByRole('img')).toBeVisible();
    // The next ones are made ready meanwhile.
    await expect(due(page, 'Bilan Vélos')).toContainText('Prête à relire');
    await expect(due(page, 'Bilan Lampes')).toContainText('Prête à relire');
    await expectAccessible(page);
    await shoot(page, 'comparison');
    expect(written(service)).toEqual([]);

    await enter(page, button(page, 'Figer et exporter'));
    const name = dialog(page).getByRole('textbox', { name: 'Nom de l’édition' });
    await expect(name).toHaveValue('Année 2024, au 15 mars 2025');
    await expectAccessible(page);
    await shoot(page, 'freeze');
    await reach(page, name);
    await page.keyboard.press('Control+a');
    await page.keyboard.type(' ');
    const freeze = dialog(page).getByRole('button', { name: 'Figer et exporter' });
    await enter(page, freeze);
    await expect(dialog(page).getByRole('alert')).toContainText('Donnez un nom à l’édition');
    expect(written(service)).toEqual([]);
    await reach(page, name);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Bilan 2024');
    const download = page.waitForEvent('download');
    await enter(page, freeze);
    expect((await download).suggestedFilename()).toBe('Ateliers, année 2024.pdf');
    await expect(
      page.getByText('L’édition « Bilan 2024 » est figée, et son PDF est téléchargé.'),
    ).toBeVisible();
    expect(written(service)).toEqual(['POST editions']);
    const [made] = service.editions;
    expect(made).toMatchObject({ name: 'Bilan 2024', definitionId: idOf(0), revision: 1 });
    expect(made?.results.map(({ result }) => result.total)).toEqual([1310]);

    // The next one takes its place, from the cache.
    await expect(opened(page, 'Bilan Vélos')).toBeFocused();
    await expectSeen(page);
    await expect(due(page, 'Bilan Ateliers')).toBeDisabled();
    // The page of that edition does not hold this block: it is said.
    await expect(page.getByText('Aucun des chiffres comparés ne change.')).toBeVisible();
    await expect(missed(page)).toHaveText([
      'Vélos : une partie des données n’a pas pu être comparée.',
      /ce bloc n’est pas dans l’édition précédente/,
    ]);
    await enter(page, button(page, 'Plus tard'));
    await expect(changes(page)).toHaveText(['Lampes : non diffusé → 1 308']);
    await enter(page, button(page, 'Plus tard'));
    await expect(opened(page, 'Rien à actualiser pour le moment.')).toBeFocused();
    expect(written(service)).toEqual(['POST editions']);
  });
  await expectNoLeak(page, portal);
});

test('a value hidden now is not told, and that of before is not searched for', async ({
  page,
  portal,
  service,
}) => {
  portal.tables = { ...portal.tables, [layer(0)]: rows(3) };
  portal.indicators = indicators.map((one) => ({ ...one, disclosureThreshold: 5 }));
  seed(service, 0, { total: 12 });
  await open(page);
  await expect(changes(page)).toHaveText(['Ateliers : 12 → non diffusé']);
  await expect(page.getByRole('main').getByText(/\b3\b/)).toHaveCount(0);
});

test('one source that refuses stops that one alone, and says what to do', async ({
  page,
  context,
  service,
}) => {
  seed(service, 0, { total: 1240 });
  seed(service, 1, { total: 1240 });
  let isOut = true;
  await context.route(`${layer(0)}/query`, (route) =>
    isOut
      ? route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: { error: { code: 403, message: 'secret of the server', details: [] } },
        })
      : route.fallback(),
  );
  await open(page);
  await expect(page.getByText(/^Une source ne répond pas : la page est incomplète/)).toBeVisible();
  await expect(due(page, 'Bilan Vélos')).toContainText('Prête à relire');
  await expect(page.getByText('secret of the server')).toHaveCount(0);
  await expectAccessible(page);
  // The checks of an export hold here too.
  await button(page, 'Figer et exporter').click();
  await dialog(page).getByRole('button', { name: 'Figer et exporter' }).click();
  await expect(dialog(page).getByRole('status')).toContainText('Export non lancé');
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  expect(written(service)).toEqual([]);
  isOut = false;
  await button(page, 'Réessayer').click();
  await expect(changes(page)).toHaveText(['Ateliers : 1 240 → 1 310']);
});

test('a locked text that cites the figure of before is named; two pages are both shown', async ({
  page,
  service,
}) => {
  seed(service, 0, { total: 1240 }, (definition) => {
    const [first] = definition.pages;
    if (!first) return;
    definition.pages.push({
      ...first,
      id: 'page-2',
      blocks: [
        {
          ...{ id: 'note', mode: 'locked', alt: null, group: null, type: 'text', role: 'body' },
          placement: {
            mode: 'free',
            rect: { x: 15, y: 15, width: 150, height: 30 },
            rotation: 0,
            z: 0,
            slot: null,
            density: null,
          },
          text: [{ kind: 'body', align: 'left', runs: [{ text: 'Avec 1 240 réparations, un record.' }] }],
        },
      ],
    });
  });
  await open(page);
  await expect(draft(page).getByRole('group')).toHaveCount(2);
  const cited = page.getByRole('list', { name: 'Textes verrouillés à relire' }).getByRole('button');
  await expect(cited).toHaveCount(1);
  await cited.press('Enter');
  await expect(draft(page).locator('[data-block="note"]')).toBeFocused();
  await expect(draft(page).getByText('Avec 1 240 réparations, un record.').last()).toBeVisible();
  await page.getByRole('link', { name: 'Retoucher' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${idOf(0)}$`));
});

test('who leaves stops the requests, and finds the results again', async ({ page, portal, service }) => {
  seed(service, 0, { total: 1240 });
  seed(service, 1, { total: 1240 });
  await page.goto('/');
  await signIn(page);
  await link(page).click();
  await expect(due(page, 'Bilan Vélos')).toContainText('Prête à relire');
  const asked = portal.queries.length;
  expect(asked).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Bibliothèque' }).click();
  await link(page).click();
  await expect(changes(page)).toHaveText(['Ateliers : 1 240 → 1 310']);
  expect(portal.queries).toHaveLength(asked);
});

test('changed elsewhere meanwhile: nothing is frozen, and it is computed again', async ({
  page,
  service,
}) => {
  seed(service, 0, { total: 1240 });
  await open(page);
  await expect(changes(page)).toHaveCount(1);
  service.find(idOf(0)).revision = 2;
  await button(page, 'Figer et exporter').click();
  await dialog(page).getByRole('button', { name: 'Figer et exporter' }).click();
  await expect(page.getByText(/^L’infographie a été modifiée pendant ce temps/)).toBeVisible();
  await expect(page.getByText(/^La page a été modifiée depuis cette édition/)).toBeVisible();
  expect(service.editions).toHaveLength(1);
  // With the new revision, it goes.
  await button(page, 'Figer et exporter').click();
  await dialog(page).getByRole('button', { name: 'Figer et exporter' }).click();
  await expect(page.getByText(/est figée, et son PDF est téléchargé/)).toBeVisible();
  expect(service.editions[0]?.revision).toBe(2);
});

test('the second column of a table changes, then does not come', async ({
  page,
  context,
  portal,
  service,
}) => {
  seed(service, 0, null, table);
  await round(page, service);
  await reopen(page);
  await expect(noChange(page)).toBeVisible();
  portal.tables = { ...portal.tables, [layer(1)]: rows(400) };
  await reopen(page);
  await expect(changes(page).first()).toHaveText(/^Vélos : 1\s309 → 400$/);
  await expect(noChange(page)).toHaveCount(0);
  await shoot(page, 'second-column');
  await context.route(`${layer(1)}/query`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { code: 403, message: 'secret of the server', details: [] } },
    }),
  );
  await reopen(page);
  await expect(missed(page)).toHaveText(['Ateliers : une partie des données n’a pas pu être comparée.']);
  await expect(due(page, 'Bilan Ateliers')).toContainText('Une source ne répond pas');
  await expect(noChange(page)).toHaveCount(0);
  await expectAccessible(page);
  await shoot(page, 'not-compared');
});

test('the year before is corrected: what is worked out from it changes too', async ({
  page,
  portal,
  service,
}) => {
  const with2023 = (count: number) => [
    ...rows(1310),
    ...rows(count).map((row, i) => ({
      ...row,
      ...{ OBJECTID: 5000 + i, repaired_on: Date.UTC(2023, 5, 1 + (i % 28)) },
    })),
  ];
  portal.tables = { ...portal.tables, [layer(0)]: with2023(1000) };
  seed(service, 0, null, (definition) => {
    const [block] = pageOf(definition).blocks;
    if (block?.type === 'kpi' && block.data.from === 'catalogue')
      block.data.request.compare = 'previous-year';
  });
  await round(page, service);
  portal.tables = { ...portal.tables, [layer(0)]: with2023(1500) };
  await reopen(page);
  await expect(changes(page).filter({ hasText: /\+31\s%.*−12,7\s%/ })).toHaveCount(1);
  await expect(noChange(page)).toHaveCount(0);
});

test('an indicator that was replaced is not compared, and it is said', async ({ page, service }) => {
  seed(service, 0, { total: 1240 });
  const [block] = pageOf(service.find(idOf(0)).definition).blocks;
  if (block?.type === 'kpi' && block.data.from === 'catalogue') block.data.request.indicator = 'figure-1@1';
  await open(page);
  await expect(missed(page).first()).toHaveText(
    'Vélos : cet indicateur remplace « Ateliers », les chiffres ne sont pas comparés.',
  );
  await expect(noChange(page)).toHaveCount(0);
});

test('an answer that is lost, then pressed again: one edition', async ({ page, service }) => {
  seed(service, 0, { total: 1240 });
  await open(page);
  await expect(changes(page)).toHaveCount(1);
  let isDown = false;
  service.fate = ({ name }) => {
    isDown ||= name === 'POST editions';
    return isDown ? 'lost' : 'served';
  };
  await freeze(page);
  await expect(dialog(page).getByRole('alert')).toContainText('elle ne sera pas faite deux fois');
  service.fate = () => 'served';
  // Closed, then opened again: still the same one, and it is not said to be new.
  await button(dialog(page), 'Fermer').click();
  await freeze(page);
  await expect(page.getByText(/avait déjà été faite avec ces mêmes chiffres/)).toBeVisible();
  await expect(page.getByText(/est figée/)).toHaveCount(0);
  expect(service.editions).toHaveLength(2);
});

test('an answer that is lost, then other figures: another edition, with those of the page', async ({
  page,
  context,
  service,
}) => {
  seed(service, 0, { total: 1240 });
  await open(page);
  await expect(changes(page)).toHaveText([/1.240 → 1.310/]);
  let isDown = false;
  service.fate = ({ name }) => {
    isDown ||= name === 'POST editions';
    return isDown ? 'lost' : 'served';
  };
  await freeze(page);
  await expect(dialog(page).getByRole('alert')).toContainText('elle existe peut-être déjà');
  service.fate = () => 'served';
  await button(dialog(page), 'Fermer').click();
  // Someone writes in the layer, and the person comes back to the tab.
  await context.route(new RegExp(`${layer(0)}(/query)?(\\?|$)`), (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const search = request.method() === 'POST' ? (request.postData() ?? '') : url.search;
    const isQuery = url.pathname.endsWith('/query');
    const json = {
      ...layerAnswer(rows(1500), Object.fromEntries(new URLSearchParams(search)), isQuery, {
        maxRecordCount: 2000,
      }),
      ...(!isQuery && { editingInfo: { lastEditDate: Date.UTC(2025, 2, 15, 9, 1) } }),
    };
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json });
  });
  await page.clock.setFixedTime(new Date('2025-03-15T09:05:00.000Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  await expect(changes(page)).toHaveText([/1.240 → 1.500/]);
  await button(page, 'Figer et exporter').click();
  await dialog(page).getByRole('textbox').fill('Second');
  await dialog(page).getByRole('button', { name: 'Figer et exporter' }).click();
  await expect(page.getByText(/« Second » est figée/)).toBeVisible();
  const totals = service.editions.map(({ results }) => results[0]?.result.total);
  expect(totals).toEqual([1500, 1310, 1240]);
});

test('frozen in another tab meanwhile: it is said, and not made twice', async ({ page, service }) => {
  seed(service, 0, { total: 1240 });
  await open(page);
  await expect(changes(page)).toHaveCount(1);
  const [last] = service.editions;
  if (last) service.editions.unshift({ ...last, id: idOf(9) });
  await freeze(page);
  await expect(dialog(page).getByRole('alert')).toContainText('Une autre édition a été figée');
  expect(service.editions).toHaveLength(2);
  expect(written(service)).toEqual([]);
});

test('how often, never again, and a fixed period that is made to move', async ({ page, service }) => {
  seed(service, 0, null);
  seed(
    service,
    1,
    null,
    (definition) => {
      definition.parameters.period = { kind: 'year', year: 2023 };
    },
    { isRolling: false },
  );
  await page.goto('/');
  await signIn(page);
  await expect(link(page)).toHaveText('1 à actualiser');
  await link(page).click();
  await expect(page.getByText('Aucune édition avant celle-ci : il n’y a rien à comparer.')).toBeVisible();
  const every = page.getByRole('combobox', { name: 'Actualiser' });
  await expect(every).toHaveValue('year');
  await every.selectOption('tous les mois');
  await expect(page.getByText('Le réglage est enregistré.')).toBeVisible();
  expect(service.find(idOf(0)).definition.refresh.every).toBe('month');
  await every.selectOption('jamais');
  await expect(due(page, 'Bilan Ateliers')).toContainText('Ne sera plus proposée');
  expect(service.find(idOf(0)).definition.refresh.every).toBeNull();

  await expectAccessible(page);
  await button(page, 'Suivre la dernière période complète : Bilan Vélos').click();
  await expect(opened(page, 'Bilan Vélos')).toBeVisible();
  await expect(draft(page).getByRole('img', { name: 'Vélos : 1 309, année 2024.' })).toBeVisible();
  const { definition, lock } = service.find(idOf(1));
  expect(definition.parameters.period).toEqual({ kind: 'last-complete', unit: 'year' });
  expect(lock).toBeNull();
  // Open in another tab: nothing is written.
  service.find(idOf(1)).lock = { tab: 'other', expires: Date.now() + 3_600_000 };
  await every.selectOption('jamais');
  await expect(page.getByRole('alert')).toContainText('l’infographie est ouverte ailleurs');
  expect(service.find(idOf(1)).definition.refresh.every).toBe('year');
});

test('nothing is due: no counter, and no data', async ({ page, portal, service }) => {
  service.seed(idOf(0), definitionOf(0));
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('link', { name: 'Bilan Ateliers' })).toBeVisible();
  await expect.poll(() => service.names()).toContain('GET refreshes');
  await expect(page.locator('a[href="/refresh"]')).toHaveCount(0);
  expect(portal.queries).toEqual([]);
});

test('the panel of the page has the same setting, and it can be undone', async ({ page, service }) => {
  service.seed(idOf(0), definitionOf(0));
  await page.goto(`/e/${idOf(0)}`);
  await signIn(page);
  const every = page.getByRole('combobox', { name: 'Actualiser' });
  await expect(every).toHaveValue('year');
  await every.selectOption('tous les trimestres');
  await expect(every).toHaveValue('quarter');
  await button(page, 'Annuler (Ctrl+Z)').click();
  await expect(every).toHaveValue('year');
});
