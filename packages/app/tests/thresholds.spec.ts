import { newDefinition, pageOf } from '@mapstudio/core';
import { type LayerRow, REPAIRS } from '@mapstudio/data/testing';
import type { BrowserContext, Page } from '@playwright/test';
import { addSources, dataBlock } from '../src/blocks/data-blocks.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const LAYER = REPAIRS.source.layerUrl;
const open = { ...REPAIRS, disclosureThreshold: null };
// Fewer than the threshold that is published later.
const rows: LayerRow[] = [1, 2].map((OBJECTID) => ({
  ...{ OBJECTID, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
  repaired_on: Date.UTC(2024, 5, OBJECTID),
}));
const test = served.extend<{ ready: undefined }>({
  ready: [
    async ({ portal, service }, use) => {
      portal.indicators = [open];
      portal.tables = { [LAYER]: rows };
      const definition = newDefinition('page-1');
      definition.title = { mode: 'locked', text: 'Bilan des ateliers' };
      definition.parameters.period = { kind: 'year', year: 2024 };
      pageOf(definition).blocks.push({
        ...dataBlock('kpi', 'figure', REPAIRS),
        placement: { mode: 'free', rect: { x: 15, y: 15, width: 90, height: 40 }, rotation: 0, z: 0 },
      });
      addSources(definition, 'sources');
      service.seed(ID, definition);
      await use(undefined);
    },
    { auto: true },
  ],
});
/** Published by someone else: nothing tells this page. */
function publish(portal: Portal) {
  portal.versions = [{ content: open, retired: false }];
  portal.indicators = [{ ...REPAIRS, version: 2, disclosureThreshold: 5 }];
}
const silence = (context: BrowserContext) =>
  context.route('**/api/settings', (route) => route.fulfill({ status: 503, json: { error: 'unavailable' } }));
const sheet = (page: Page) => page.getByRole('region', { name: 'Page', exact: true, includeHidden: true });
const small = (page: Page) => page.getByRole('img', { name: /: 2, année 2024/, includeHidden: true });
const drawn = (page: Page) => sheet(page).getByRole('img', { name: /^Réparations/ });
const link = (page: Page) => page.getByRole('link', { name: 'Bilan des ateliers', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exporter la page' });
const start = (page: Page) => dialog(page).getByRole('button', { name: 'Exporter', exact: true });
async function library(page: Page) {
  await page.goto('/');
  await signIn(page);
  await expect(link(page)).toBeVisible();
}

for (const kind of ['editor', 'reader'])
  test(`${kind}: a threshold published while the page is open stops its export, and hides the number`, async ({
    page,
    context,
    portal,
    service,
  }) => {
    if (kind === 'reader') Object.assign(service.find(ID), { owner: 'amber', access: 'read', shared: true });
    const asked: string[] = [];
    await page.route('**/api/definitions/*/exports', (route) => {
      asked.push(route.request().postData() ?? '');
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
    });
    await page.goto(`/e/${ID}`);
    await signIn(page);
    await expect(small(page)).toBeVisible();
    await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
    publish(portal);
    await start(page).click();
    await expect(dialog(page).getByRole('alert')).toContainText('un seuil de diffusion vient d’être relevé');
    await expect(small(page)).toHaveCount(0);
    await expectAccessible(page);
    expect(asked).toEqual([]);
    // Without an answer, nothing leaves either.
    await silence(context);
    await start(page).click();
    await expect(dialog(page).getByRole('alert')).toContainText('n’a pas pu relire les seuils de diffusion');
    expect(asked).toEqual([]);
  });

test('a threshold published while the library is open holds for the page opened then', async ({
  page,
  portal,
}) => {
  await library(page);
  publish(portal);
  await link(page).click();
  await expect(drawn(page)).toBeVisible();
  await expect(small(page)).toHaveCount(0);
});
test('thresholds that cannot be read again leave the page closed, and it says so', async ({
  page,
  context,
}) => {
  await library(page);
  await silence(context);
  await link(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});
test('two versions compared are judged by the thresholds of now', async ({ page, portal }) => {
  await library(page);
  await link(page).click();
  await expect(small(page)).toBeVisible();
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  const versions = page.getByRole('dialog', { name: 'Versions' });
  await versions.getByRole('textbox', { name: 'Nom de la version' }).fill('Janvier');
  await versions.getByRole('button', { name: 'Nommer cette version' }).click();
  publish(portal);
  await versions.getByRole('button', { name: /^Comparer la version « Janvier »/ }).click();
  await expect(versions.getByRole('figure', { name: /^Janvier, le / })).toBeVisible();
  await expect(small(page)).toHaveCount(0);
});
