import { type Definition, newDefinition, pageOf } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { answerQuery, type LayerRow } from '../../data/src/testing/layer.ts';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const FIGURE = 'Réparations : 240, année 2024.';
const GONE = 'Cet indicateur n’est plus disponible.';
const UNREAD = 'MapStudio n’a pas pu lire la définition de cet indicateur.';
// Its layer does not exist: a figure read with it would fail.
const NEXT = {
  ...{ ...REPAIRS, version: 2, name: 'Réparations terminées' },
  source: { ...REPAIRS.source, layerUrl: `${REPAIRS.source.layerUrl}9` },
};

/** An infographic of 2024 with key figures, two in a row, all on version 1. */
function pageWith(count: number): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  for (let i = 0; i < count; i++) {
    const rect = { x: 15 + 90 * (i % 2), y: 15 + 50 * Math.floor(i / 2), width: 80, height: 40 };
    pageOf(definition).blocks.push({
      ...dataBlock('kpi', `figure-${i}`, REPAIRS),
      placement: { mode: 'free', slot: null, density: null, rect, rotation: 0, z: i },
    });
  }
  return definition;
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const sheet = (page: Page) => page.getByRole('region', { name: 'Page' });
const figures = (page: Page) => sheet(page).getByRole('img', { name: FIGURE });
const chosen = (page: Page) => settings(page).getByRole('combobox', { name: 'Indicateur' });
/** Sends the changes now. */
const save = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const reads = ({ addresses }: Portal) => addresses.filter((address) => address.includes('/api/catalogue/'));

test('ten blocks keep the version that they name after a new one is published, with one request', async ({
  page,
  portal,
  service,
}) => {
  portal.indicators = [NEXT];
  portal.versions = [{ content: REPAIRS, retired: false }];
  service.seed(ID, pageWith(10));
  await open(page);
  await expect(figures(page)).toHaveCount(10);
  expect(reads(portal).map((address) => new URL(address).pathname)).toEqual([
    '/api/catalogue/indicator/repairs/1',
  ]);

  await page.getByRole('button', { name: 'Bloc chiffre clé' }).first().click();
  await expect(chosen(page).locator('option:checked')).toHaveText('Réparations (version 1, ancienne)');
  await expectAccessible(page);
  // It can be edited, and stays on its version.
  await page.getByRole('textbox', { name: 'Libellé', exact: true }).fill('Vélos');
  await expect(sheet(page).getByRole('img', { name: 'Vélos : 240, année 2024.' })).toHaveCount(1);
  const saved = () => JSON.stringify(service.find(ID).definition);
  await save(page);
  await expect.poll(saved).toContain('Vélos');
  expect(saved()).not.toContain('repairs@2');
  // Nothing of the catalogue in what outlives the tab.
  await expectNoLeak(page, portal);
  expect(saved()).not.toContain(REPAIRS.definition);

  // Another version is a choice of the person.
  await chosen(page).click();
  await expect(listbox(page).getByRole('option')).toHaveText([
    'Réparations (version 1, ancienne)',
    'Réparations terminées',
  ]);
  portal.down.layers = true;
  await listbox(page).getByRole('option', { name: 'Réparations terminées' }).click();
  await save(page);
  await expect.poll(saved).toContain('repairs@2');
  expect(saved().match(/repairs@1/g)).toHaveLength(9);
  expect(reads(portal)).toHaveLength(1);
});
test('a retired indicator keeps its figures, and is no longer offered', async ({ page, portal, service }) => {
  portal.indicators = [{ ...REPAIRS, id: 'other', name: 'Autre' }];
  portal.versions = [{ content: REPAIRS, retired: true }];
  service.seed(ID, pageWith(1));
  await open(page);
  await expect(figures(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).click();
  await expect(chosen(page).locator('option:checked')).toHaveText(
    'Réparations (version 1, indicateur retiré)',
  );
  await expect(settings(page).getByRole('combobox', { name: 'Période' })).toBeVisible();
  await button(page, 'Chiffre clé').click();
  await expect(chosen(page).locator('option:checked')).toHaveText('Autre');
  await chosen(page).click();
  await expect(listbox(page).getByRole('option')).toHaveText(['Autre']);
});
test('a version published since the tab was opened has its number in the list', async ({
  page,
  portal,
  service,
}) => {
  portal.versions = [{ content: { ...REPAIRS, version: 2 }, retired: false }];
  const definition = pageWith(0);
  pageOf(definition).blocks.push(dataBlock('kpi', 'figure', { ...REPAIRS, version: 2 }));
  service.seed(ID, definition);
  await open(page);
  await expect(figures(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).click();
  await chosen(page).click();
  await expect(listbox(page).getByRole('option')).toHaveText(['Réparations (version 2)', 'Réparations']);
});
test('a version that does not exist is told once, without another try', async ({ page, portal, service }) => {
  portal.indicators = [NEXT];
  service.seed(ID, pageWith(1));
  await open(page);
  await expect(sheet(page).getByText(GONE).last()).toBeVisible();
  await expect(button(page, 'Réessayer')).toHaveCount(0);
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).click();
  await expect(chosen(page).locator('option:checked')).toHaveText('Indicateur supprimé');
  await page.waitForTimeout(1500);
  expect(reads(portal)).toHaveLength(1);
});
test('a silent service: the block waits, says it, then is asked again', async ({ page, portal, service }) => {
  portal.indicators = [NEXT];
  portal.versions = [{ content: REPAIRS, retired: false }];
  service.seed(ID, pageWith(1));
  const { promise: silence, resolve: answer } = Promise.withResolvers<void>();
  portal.before = ({ pathname }) => (pathname.startsWith('/api/catalogue/') ? silence : undefined);
  await open(page);
  await expect(sheet(page).getByText('Chargement…').last()).toBeVisible();
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).click();
  await expect(chosen(page).locator('option:checked')).toHaveText('Chargement…');
  // Changed meanwhile, the page is saved without its lines: they are not those of its figures.
  await page.getByRole('textbox', { name: 'Libellé', exact: true }).fill('Vélos');
  await save(page);
  await expect.poll(() => JSON.stringify(service.find(ID).definition)).toContain('Vélos');
  expect(service.find(ID).layout).toBeNull();

  portal.down.service = true;
  answer();
  await expect(sheet(page).getByText(UNREAD).last()).toBeVisible();
  await expect(chosen(page).locator('option:checked')).toHaveText('Indicateur non lu');
  await expectAccessible(page);
  const before = reads(portal).length;
  expect(before).toBe(2);
  portal.down.service = false;
  await button(page, 'Réessayer').click();
  await expect(sheet(page).getByRole('img', { name: 'Vélos : 240, année 2024.' })).toBeVisible();
  await expect(button(page, 'Réessayer')).toHaveCount(0);
  expect(reads(portal)).toHaveLength(before + 1);
});

test('a raised threshold hides a small number once the page is loaded again', async ({
  page,
  context,
  portal,
  service,
}) => {
  const WARNING = 'Le seuil de diffusion a été relevé : certaines valeurs ne sont plus montrées.';
  const old = { ...REPAIRS, disclosureThreshold: 5 };
  const rows: LayerRow[] = Array.from({ length: 7 }, (_, i) => ({
    ...{ OBJECTID: i + 1, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
    repaired_on: Date.UTC(2024, 5, 5 + i),
  }));
  await context.route(`${REPAIRS.source.layerUrl}/query`, async (route) => {
    const params = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
    const headers = { 'access-control-allow-origin': '*' };
    await route.fulfill({ headers, json: answerQuery(rows, params, { maxRecordCount: 1000 }) });
  });
  portal.indicators = [NEXT];
  portal.versions = [{ content: old, retired: false }];
  service.seed(ID, pageWith(1));
  await open(page);
  await expect(sheet(page).getByRole('img', { name: 'Réparations : 7, année 2024.' })).toBeVisible();
  await expect(page.getByText(WARNING)).toHaveCount(0);
  const before = JSON.stringify(service.find(ID).definition);
  await test.info().attach('before', { body: await page.screenshot(), contentType: 'image/png' });

  const thresholds = [{ layer: REPAIRS.source.layerUrl, threshold: 11 }];
  portal.settings = () => ({ thresholds });
  await page.reload();
  await expect(page.getByText(WARNING)).toBeVisible();
  await expect(sheet(page).getByRole('img', { name: /^Réparations/ })).toBeVisible();
  await expect(sheet(page).getByRole('img', { name: /7/ })).toHaveCount(0);
  await expectAccessible(page);
  await test.info().attach('after', { body: await page.screenshot(), contentType: 'image/png' });
  // The definition is not written again.
  expect(JSON.stringify(service.find(ID).definition)).toBe(before);
});
