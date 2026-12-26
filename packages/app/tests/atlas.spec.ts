import { type Block, type Definition, type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, repairsIn, SECTOR_ROWS, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Jobs, simulateJobs } from './jobs.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const FILE = '20000000-0000-4000-8000-000000000001';
function model(indicator: Indicator = LOCATED): Definition {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Vélos' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  const rect = { x: 15, y: 15, width: 80, height: 60 };
  const placement = { mode: 'free', rect, rotation: 0, z: 0 } as const;
  pageOf(definition).blocks.push({ ...dataBlock('kpi', 'total', indicator), placement });
  return definition;
}
const test = served.extend<{ jobs: Jobs; hasJobs: boolean }>({
  hasJobs: [true, { option: true }],
  // The polling must go on.
  fixedClock: false,
  jobs: async ({ context, portal, service, hasJobs }, use) => {
    portal.indicators = [LOCATED];
    portal.settings = () => ({ jobs: hasJobs, zonings: [ZONES, SECTORS] });
    portal.tables = {
      [LOCATED.source.layerUrl]: repairsIn([['Z01', 10]]),
      [ZONES.source.layerUrl]: ZONE_ROWS,
      [SECTORS.source.layerUrl]: SECTOR_ROWS,
    };
    service.seed(ID, model());
    await use(await simulateJobs(context, portal));
  },
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Créer un atlas' });
const boxes = (page: Page) => dialog(page).getByRole('checkbox');
const said = (page: Page) => dialog(page).getByRole('status').last();
const panel = (page: Page) => page.getByRole('region', { name: 'Travail long' });
async function openMenu(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
  await button(page, 'Actions').click();
  await expect(page.getByRole('menuitem', { name: 'Versions' })).toBeVisible();
}
const item = (page: Page) => page.getByRole('menuitem', { name: 'Créer un atlas…' });

test('from the page to its atlas: the entities, the agreement, the job, the PDF', async ({
  page,
  jobs,
  portal,
  context,
}) => {
  const signed: boolean[] = [];
  await context.route(`**/api/files/${FILE}`, async (route) => {
    const token = (route.request().headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    signed.push(portal.oauth.accessTokens.has(token));
    await route.fulfill({ contentType: 'application/pdf', body: '%PDF-atlas' });
  });
  await openMenu(page);
  await item(page).click();
  // All of them, by name; a cover, a summary and an index beside.
  await expect(said(page)).toHaveText(
    `${ZONE_ROWS.length} entités choisies, ${ZONE_ROWS.length + 3} pages en tout.`,
  );
  await expect(boxes(page)).toHaveCount(ZONE_ROWS.length);
  await expectAccessible(page);

  await button(page, 'Ne rien choisir').click();
  await expect(said(page)).toHaveText('Choisissez au moins une entité.');
  await expect(button(page, 'Continuer')).toBeDisabled();
  // A search, without its accent, chooses among the others.
  const search = dialog(page).getByRole('textbox', { name: 'Chercher une entité' });
  await search.fill('emer');
  await expect(boxes(page)).toHaveCount(1);
  await button(page, 'Tout choisir').click();
  await search.fill('');
  await dialog(page).getByRole('checkbox', { name: 'Ochre' }).press('Space');
  await expect(said(page)).toHaveText('2 entités choisies, 5 pages en tout.');
  await button(page, 'Continuer').click();

  const opening = context.waitForEvent('page');
  await button(page, 'Autoriser et lancer').click();
  await opening;
  await expect(panel(page)).toContainText('Le travail va commencer');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(jobs.plans).toEqual([
    { kind: 'atlas', definition: ID, revision: 1, level: 'zone', order: 'name', codes: ['Z02', 'Z03'] },
  ]);

  jobs.end({ state: 'done', title: 'Vélos', done: 2, total: 2, result: { file: FILE } });
  const downloading = page.waitForEvent('download');
  await button(page, 'Télécharger le PDF').click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);
  expect(signed).toEqual([true]);
  await expectAccessible(page);
});
test('data with a threshold: refused before any choice, and nothing is asked', async ({
  page,
  jobs,
  portal,
}) => {
  portal.indicators = [{ ...LOCATED, disclosureThreshold: 5 }];
  await openMenu(page);
  await item(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('un seuil de protection');
  await expect(button(page, 'Continuer')).toHaveCount(0);
  await expectAccessible(page);
  expect(jobs.plans).toEqual([]);
});
test('the texts that stay the same are shown, and a person says that they are right', async ({
  page,
  jobs,
  service,
}) => {
  const definition = model();
  definition.parameters.entity = { level: 'zone', code: 'Z05' };
  const said = [
    'Les ateliers ouvrent tous les jours.',
    'Amber fait mieux que tous',
    'En tout, 9 réparations',
  ];
  const rect = (y: number) => ({ x: 15, y, width: 180, height: 20 });
  const texts = said.map(
    (text, i): Block => ({
      ...{ id: `text-${i}`, type: 'text', role: 'body', mode: 'locked', alt: null },
      text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
      placement: { mode: 'free', rect: rect(100 + 30 * i), rotation: 0, z: 0 },
    }),
  );
  pageOf(definition).blocks.push(...texts);
  service.seed(ID, definition);
  await openMenu(page);
  await item(page).click();
  const fixed = dialog(page).getByRole('region', { name: /^Ces textes ne changent pas/ });
  // The first one has nothing to be read again.
  await expect(fixed.getByRole('listitem')).toHaveText([`« ${said[1]} »`, `« ${said[2]} »`]);
  await expect(button(page, 'Continuer')).toBeDisabled();
  await expectAccessible(page);
  await fixed.getByRole('checkbox').press('Space');
  await expect(button(page, 'Continuer')).toBeEnabled();
  expect(jobs.plans).toEqual([]);
});
test('a page that fails: its entity is told', async ({ page, jobs }) => {
  jobs.end({ state: 'failed', kind: 'atlas', failure: 'page', result: { entity: 'Z05' } });
  await page.goto('/');
  await signIn(page);
  await expect(panel(page)).toContainText('Une page est incomplète');
  await expect(panel(page)).toContainText('Arrêté à l’entité de code Z05.');
  await expect(button(page, 'Télécharger le PDF')).toHaveCount(0);
});
test.describe('a service without long jobs', () => {
  test.use({ hasJobs: false });
  test('has no trace of the atlas', async ({ page, jobs }) => {
    await openMenu(page);
    await expect(item(page)).toHaveCount(0);
    expect(jobs.calls).toEqual([]);
  });
});
