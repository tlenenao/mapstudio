import {
  type Block,
  type BlockOf,
  type Definition,
  type ExportRequest,
  newDefinition,
  pageOf,
  type SlotId,
} from '@mapstudio/core';
import { LOCATED, repairsIn, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const MODULE = /\/assets\/auto-text-[^/]*\.js$/;
// 80 in 2023, then 100 in 2024.
const ROWS = [
  ...repairsIn([
    ['Z01', 10],
    ['Z02', 20],
    ['Z03', 20],
    ['Z04', 50],
  ]),
  ...repairsIn([
    ['Z01', 40],
    ['Z02', 20],
    ['Z03', 10],
    ['Z04', 10],
  ]).map((row) => ({ ...row, repaired_on: (row.repaired_on as number) - 365 * 86_400_000 })),
].map((row, i) => ({ ...row, OBJECTID: i + 1 }));

const placed = (slot: SlotId, order = 0) => ({ mode: 'grid', slot, order, span: null }) as const;
const text = (role: BlockOf<'text'>['role'], slot: SlotId, words?: string): Block => ({
  ...{
    id: role,
    type: 'text',
    role,
    alt: null,
    group: null,
    mode: words ? 'locked' : 'auto',
    placement: placed(slot),
  },
  text: words ? [{ kind: 'body', align: 'left', runs: [{ text: words }] }] : [],
});
function pageWith(...texts: Block[]): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  const [kpi, chart] = [dataBlock('kpi', 'kpi', LOCATED), dataBlock('chart', 'chart', LOCATED)];
  if (kpi.data.from === 'catalogue') kpi.data.request.compare = 'previous-year';
  if (chart.data.from === 'catalogue')
    chart.data.request.groupBy = { kind: 'dimension', dimension: 'zone', limit: 10 };
  pageOf(definition).blocks = [...texts, kpi, chart];
  return definition;
}
const AUTO = [
  text('title', 'banner'),
  text('takeaways', 'side'),
  text('body', 'main', 'Texte de l’auteur'),
  text('sources', 'footer'),
];

const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const typing = (page: Page) => page.getByRole('textbox', { name: 'Texte', exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const undo = (page: Page) => press(page, 'Annuler (Ctrl+Z)');
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const saved = (service: FakeService, id: string) =>
  pageOf(service.find(ID).definition).blocks.find((one) => one.id === id);
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(frame(page, 'kpi')).toBeVisible();
}
/** In the settings of the page, which are there when no block is selected. */
async function territory(page: Page, name: string) {
  const list = (end: string) => settings(page).getByRole('combobox', { name: new RegExp(`${end}$`) });
  const choose = async (of: string, option: string) => {
    await list(of).click();
    await listbox(page).getByRole('option', { name: option, exact: true }).click();
  };
  await choose('Territoire', 'Un territoire choisi');
  await choose('Découpage', 'Zone');
  await page.getByRole('combobox', { name: 'Zone' }).fill(name);
  await listbox(page).getByRole('option', { name, exact: true }).click();
}

test.beforeEach(({ portal }) => {
  portal.indicators = [LOCATED];
  portal.settings = () => ({
    ...{ zonings: [ZONES, SECTORS], licences: [{ id: 'open', name: 'Licence Exemple' }] },
    defaultLicence: 'open',
  });
  portal.tables = {
    [LOCATED.source.layerUrl]: ROWS,
    [ZONES.source.layerUrl]: ZONE_ROWS,
    [SECTORS.source.layerUrl]: SECTOR_ROWS,
  };
});

test('follow the data, until the author writes in them', async ({ page, service }) => {
  service.seed(ID, pageWith(...AUTO));
  await open(page);
  const change = page.locator('[data-block="title"], [data-block="takeaways"]');
  await expect(change.filter({ hasText: /25\s%/ })).toHaveCount(1);
  await expect(block(page, 'takeaways')).toContainText('À retenir');
  await expect(block(page, 'takeaways')).toContainText('50,0');
  await expect(block(page, 'sources')).toContainText('Licence Exemple.');
  await expectAccessible(page);
  // With the same characters as the figure, its spaces included.
  const figure = /25\s%/.exec((await block(page, 'kpi').textContent()) ?? '')?.[0];
  expect(figure).toBeTruthy();
  expect((await change.allTextContents()).join()).toContain(figure);

  // 10 after 40.
  await territory(page, 'Slate');
  await expect(change.filter({ hasText: /75\s%/ })).toHaveCount(1);
  await expect(change.filter({ hasText: /25\s%/ })).toHaveCount(0);
  await expect(block(page, 'takeaways')).toContainText('À retenir');
  await expect(block(page, 'body').locator('[data-line]')).toHaveText('Texte de l’auteur');
  // Nothing of it is written in the definition, nor is a step to undo.
  await online(page);
  await expect.poll(() => service.find(ID).definition.parameters.entity?.level).toBe('zone');
  expect(saved(service, 'takeaways')).toMatchObject({ mode: 'auto', text: [] });
  await undo(page);
  await expect(change.filter({ hasText: /25\s%/ })).toHaveCount(1);

  const drawn = async () =>
    (await block(page, 'takeaways').locator('[data-line]').allTextContents()).join('').trim();
  const before = await drawn();
  await frame(page, 'takeaways').dblclick();
  await expect(typing(page)).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('x');
  await page.keyboard.press('Escape');
  await expect.poll(drawn).toBe(`${before}x`);
  await online(page);
  await expect.poll(() => saved(service, 'takeaways')).toMatchObject({ mode: 'locked' });
  await press(page, 'Revenir au texte automatique');
  await expect(block(page, 'takeaways')).not.toContainText('.x');
  await expect(block(page, 'takeaways')).toContainText('À retenir');
  await expect(page.getByRole('button', { name: 'Revenir au texte automatique' })).toHaveCount(0);
  await undo(page);
  await expect(block(page, 'takeaways')).toContainText('.x');
  // One step for what was typed.
  await undo(page);
  await expect(block(page, 'takeaways')).not.toContainText('.x');
  await online(page);
  await expect.poll(() => saved(service, 'takeaways')).toMatchObject({ mode: 'auto', text: [] });
});

test('stay where they are while the data load, and are exported as they are seen', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith(...AUTO));
  await open(page);
  const lines = block(page, 'takeaways').locator('[data-line]');
  await expect(lines).not.toHaveCount(0);
  const [words, color] = [
    await lines.allTextContents(),
    await lines.first().evaluate((one) => getComputedStyle(one).color),
  ];
  const held = Promise.withResolvers<void>();
  portal.before = (_, { where = '' }) => (where.includes('repaired_on') ? held.promise : undefined);
  await territory(page, 'Slate');
  await expect.poll(() => lines.first().evaluate((one) => getComputedStyle(one).color)).not.toBe(color);
  expect(await lines.allTextContents()).toEqual(words);
  held.resolve();
  await expect.poll(() => lines.allTextContents()).not.toEqual(words);
  await expect.poll(() => lines.first().evaluate((one) => getComputedStyle(one).color)).toBe(color);

  const asked = page.waitForRequest('**/api/definitions/*/exports');
  await page.route('**/api/definitions/*/exports', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
  );
  await press(page, 'Exporter…');
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
  const { document } = (await asked).postDataJSON() as ExportRequest;
  const content = document.pages[0]?.blocks.find(({ id }) => id === 'takeaways')?.content;
  const sent = content?.kind === 'text' ? content.paragraphs.flatMap((one) => one.lines) : [];
  const shown = (all: string[]) => all.map((line) => line.replace(/\s+/g, ' ').trim());
  expect(shown(sent.map(({ runs }) => runs.map((run) => run.text).join('')))).toEqual(
    shown(await lines.allTextContents()),
  );
});

test('name the entity of the page, and are never written from older data', async ({
  page,
  portal,
  service,
}) => {
  service.seed(ID, pageWith(...AUTO, text('subtitle', 'banner')));
  await open(page);
  const lines = block(page, 'takeaways').locator('[data-line]');
  await expect(lines).not.toHaveCount(0);
  // Once its code is there, the editor of texts opens at once.
  await frame(page, 'takeaways').dblclick();
  await expect(typing(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(typing(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  const held = Promise.withResolvers<void>();
  portal.before = (_, { where = '' }) => (where.includes('repaired_on') ? held.promise : undefined);
  await territory(page, 'Slate');
  await expect(block(page, 'subtitle')).not.toContainText('Slate');
  await frame(page, 'takeaways').dblclick();
  await page.keyboard.type('x');
  await expect(typing(page)).toHaveCount(0);
  held.resolve();
  // It opens with the new text, and takes what is typed from there.
  await expect(typing(page)).toBeFocused();
  await expect(block(page, 'subtitle')).toContainText('Slate, année 2024');
  await expect(typing(page)).toContainText(/75\s%/);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('y');
  await online(page);
  await expect.poll(() => saved(service, 'takeaways')).toMatchObject({ mode: 'locked' });
  const kept = JSON.stringify(saved(service, 'takeaways'));
  expect(kept).toMatch(/75\s%/);
  expect(kept).not.toMatch(/25\s%/);
});

test('say that the data failed, not that there is nothing to tell', async ({ page, portal, service }) => {
  service.seed(ID, pageWith(...AUTO));
  portal.down.layers = true;
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('button', { name: /^Bloc À retenir\. Des données/ })).toBeVisible();
  await expect(block(page, 'title')).toContainText('Réparations');
});

test('name by its code an entity that the list does not hold', async ({ page, service }) => {
  const definition = pageWith(...AUTO, text('subtitle', 'banner'));
  definition.parameters.entity = { level: 'zone', code: 'Z99' };
  service.seed(ID, definition);
  await open(page);
  await expect(block(page, 'subtitle')).toContainText('Zone Z99');
});

test('are asked for by a button, and say when there is nothing to tell', async ({ page, service }) => {
  const definition = pageWith();
  pageOf(definition).blocks = pageOf(definition).blocks.slice(0, 1);
  // Without a comparison, a figure is not a fact.
  const [kpi] = pageOf(definition).blocks;
  if (kpi?.type === 'kpi' && kpi.data.from === 'catalogue') kpi.data.request.compare = 'none';
  service.seed(ID, definition);
  const modules: string[] = [];
  page.on('request', (request) => MODULE.test(request.url()) && modules.push(request.url()));
  await open(page);
  await expect(block(page, 'kpi').getByRole('img')).toBeVisible();
  // A page that has no such text does not download what writes it.
  expect(modules).toEqual([]);
  await press(page, 'À retenir');
  await expect(typing(page)).toHaveCount(0);
  const added = page.getByRole('button', { name: /^Bloc À retenir\. Rien de marquant/ });
  await expect(added).toHaveText('Rien de marquant à signaler. Vous pouvez écrire ce texte vous-même.');
  expect(modules).toHaveLength(1);
  await expectAccessible(page);
  await added.dblclick();
  await expect(typing(page)).toBeFocused();
  await page.keyboard.type('Mes mots');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Bloc Mes mots' })).toHaveText('');
  await undo(page);
  await expect(added).toHaveCount(1);
});

test('a key typed elsewhere does not hold the page', async ({ page, service }) => {
  service.seed(ID, pageWith(...AUTO));
  await open(page);
  await frame(page, 'body').dblclick();
  await expect(typing(page)).toBeFocused();
  await page.evaluate(() => {
    const tasks: number[] = [];
    Object.assign(window, { tasks });
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) tasks.push(duration);
    }).observe({ type: 'longtask' });
  });
  const counts: number[] = [];
  // The best of five: another program may hold the machine.
  for (let i = 0; i < 5; i++) {
    const count = () => page.evaluate(() => (window as unknown as { tasks: number[] }).tasks.length);
    const before = await count();
    await page.keyboard.type('m');
    await expect(typing(page)).toContainText('m'.repeat(i + 1));
    await page.waitForTimeout(200);
    counts.push((await count()) - before);
  }
  expect(Math.min(...counts)).toBe(0);
});
