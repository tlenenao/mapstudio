import {
  type Block,
  DEFAULT_CHARTER,
  type ExportRequest,
  type Indicator,
  newDefinition,
  pageOf,
} from '@mapstudio/core';
import { type LayerRow, REPAIRS } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { addSources, dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const DENIED = 'Vous n’avez pas accès à cette source.';
const layer = (i: number) => `${REPAIRS.source.layerUrl}${i}`;
const indicators = ['Réparations', 'Vélos', 'Lampes'].map(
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
const READER = { owner: 'amber', access: 'read', shared: true } as const;

function seed(service: FakeService, changes: object = {}): void {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'auto', text: 'Bilan des ateliers' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  for (const [i, indicator] of indicators.entries())
    pageOf(definition).blocks.push({
      ...dataBlock('kpi', `block-${i}`, indicator),
      placement: {
        mode: 'free',
        slot: null,
        density: null,
        rect: { x: 15, y: 15 + 50 * i, width: 90, height: 40 },
        ...{ rotation: 0, z: i },
      },
    });
  // Without them, a page is not exported.
  addSources(definition, 'sources');
  service.seed(ID, definition);
  Object.assign(service.find(ID), changes);
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sheet = (page: Page) => page.getByRole('region', { name: 'Page', exact: true });
const figure = (page: Page, name: string) => sheet(page).getByRole('img', { name });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exporter la page' });
const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
async function open(page: Page): Promise<void> {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(sheet(page)).toBeVisible();
}
const WRITES = ['PATCH', 'PUT', 'DELETE', 'POST /'];

test.beforeEach(({ portal }) => {
  portal.indicators = indicators;
  portal.tables = Object.fromEntries(indicators.map((_, i) => [layer(i), rows(200 + i)]));
});

test('reads the page with their own rights: what is refused is told, and stops the export', async ({
  page,
  context,
  portal,
  service,
}) => {
  seed(service, READER);
  await context.route(`${layer(1)}/query`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { code: 403, message: 'secret of the server', details: [] } },
    }),
  );
  await open(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bilan des ateliers');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page.getByText('Lecture seule : infographie de amber.')).toBeVisible();
  await expect(figure(page, 'Réparations : 200, année 2024.')).toBeVisible();
  await expect(figure(page, 'Lampes : 202, année 2024.')).toBeVisible();
  await expect(sheet(page).getByText(DENIED).last()).toBeVisible();
  await expect(page.getByText(/^Une partie des données vous est fermée/)).toBeVisible();
  await expect(page.getByText('secret of the server')).toHaveCount(0);
  // No panel, no bar, no state of a save.
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(page.getByRole('application')).toHaveCount(0);
  await expect(page.getByText(/^Enregistré/)).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, 'refused');

  await button(page, 'Exporter…').click();
  await expect(dialog(page).getByRole('list')).toContainText(DENIED);
  await expect(dialog(page).getByRole('list')).toContainText('Demandez l’accès');
  await dialog(page).getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect(dialog(page).getByRole('status')).toContainText('Export non lancé');
  await expectAccessible(page);
  await shot(page, 'refused-export');
  // The lock asked for once, and refused: nothing else was ever sent to write.
  expect(service.names().filter((name) => WRITES.includes(name))).toEqual([]);
  expect(service.find(ID)).toMatchObject({ revision: 1, lock: null });
  await expectNoLeak(page, portal);
});
test('exports and duplicates what they read', async ({ page, service }) => {
  seed(service, { ...READER, revision: 4 });
  await open(page);
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  const asked: ExportRequest[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await button(page, 'Exporter…').press('Enter');
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Exporter', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('Bilan des ateliers.pdf');
  expect(asked[0]?.document.metadata).toMatchObject({ author: 'demo', revision: 4 });
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  await expect(button(page, 'Exporter…')).toBeFocused();

  await button(page, 'Dupliquer').press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
  expect(service.names()).toContain('POST copy');
});
test('hides from each one what their own counts are too small to show', async ({ page, portal, service }) => {
  // The view of this person keeps few rows.
  portal.tables = { ...portal.tables, [layer(0)]: rows(3) };
  portal.indicators = indicators.map((one) => ({ ...one, disclosureThreshold: 5 }));
  seed(service, READER);
  await open(page);
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  await expect(figure(page, 'Réparations')).toBeVisible();
  await expect(sheet(page).getByRole('img', { name: /Réparations : 3\b/ })).toHaveCount(0);
  await expect(sheet(page).getByText('200')).toHaveCount(0);
});
test('of one that the person does not reach, nothing is told', async ({ page, service }) => {
  seed(service, { ...READER, access: null });
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('Cette infographie n’existe pas, ou plus.');
  await expect(page.getByText(/Bilan|amber/)).toHaveCount(0);
});

// 10:04 where the browser of the tests is.
const HELD = { editor: 'jade', editingSince: '2026-01-14T09:04:00.000Z' };
const held = (service: FakeService, changes: object) =>
  seed(service, { ...HELD, lock: { tab: 'theirs', expires: Date.now() + 3_600_000 }, ...changes });
test('someone else is at work: an editor reads, and sends nothing', async ({ page, service }) => {
  held(service, { owner: 'amber', access: 'edit', shared: true });
  await page.clock.setFixedTime(new Date('2026-01-14T09:30:00.000Z'));
  await open(page);
  const banner = page.getByRole('status').filter({ hasText: 'jade modifie cette infographie depuis 10:04.' });
  await expect(banner).toHaveCount(1);
  await expect(button(page, 'Reprendre la main')).toHaveCount(0);
  await expect(button(page, 'Dupliquer')).toBeVisible();
  await expect(page.getByText('Lecture seule : jade la modifie')).toBeVisible();
  await expectAccessible(page);
  await button(page, 'Consulter').click();
  await expect(banner).toHaveCount(0);
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  // The keys of a change do nothing.
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).first().press('Delete');
  await expect(figure(page, 'Réparations : 200, année 2024.')).toBeVisible();
  expect(service.names().filter((name) => WRITES.includes(name))).toEqual([]);
});
test('the owner takes over, and the other tab says who did', async ({ page, service }) => {
  held(service, { owner: 'demo', access: 'own', shared: true });
  await open(page);
  await expect(page.getByText(/^jade modifie cette infographie depuis/)).toBeVisible();
  await shot(page, 'banner-owner');
  await button(page, 'Reprendre la main').press('Enter');
  await expect(page.getByText(/^jade modifie/)).toHaveCount(0);
  await expect(page.getByText(/^Enregistré/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).first().press('Delete');
  // Sends now.
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect.poll(() => service.find(ID).revision).toBe(2);

  // The other way round: this page loses its place while it has a change to send.
  Object.assign(service.find(ID), { ...HELD, lock: { tab: 'theirs', expires: Date.now() + 3_600_000 } });
  await page.getByRole('button', { name: 'Bloc chiffre clé' }).first().press('Delete');
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect(page.getByText(/a été reprise par une autre personne : jade, depuis/)).toBeVisible();
  await expect(page.getByText(/cet appareil la garde/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, 'taken-over');
  expect(service.find(ID).revision).toBe(2);
});

test('a browser that was never tried is told, once, and stops nothing', async ({ page, service }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgentData', { value: undefined }));
  seed(service);
  await open(page);
  const notice = page
    .getByRole('status')
    .filter({ hasText: 'L’éditeur n’est garanti que dans Edge et Chrome' });
  await expect(notice).toHaveCount(1);
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  await expectAccessible(page);
  await shot(page, 'browser');
  await button(page, 'Ne plus afficher').click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  await expect(notice).toHaveCount(0);
});
test('Edge and Chrome are told nothing', async ({ page, service }) => {
  seed(service);
  await open(page);
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  await expect(page.getByText(/n’est garanti que/)).toHaveCount(0);
});

test('the page has the skin of its author, which is not offered to whoever reads', async ({
  page,
  context,
  service,
}) => {
  const RED = '#a01030';
  const wear = (theme: string) => {
    seed(service, READER);
    service.find(ID).definition.parameters.theme = theme;
  };
  const asked: string[] = [];
  await context.route('**/api/catalogue/skin/**', (route) => {
    asked.push(new URL(route.request().url()).pathname);
    if (!asked.at(-1)?.endsWith('/own-9/1'))
      return route.fulfill({ status: 404, json: { error: 'not-found' } });
    const colors = { ...DEFAULT_CHARTER.colors, primary: RED };
    const content = {
      ...{ id: 'own-9', version: 1, name: 'Habillage personnel', base: 'institutional' },
      charter: { ...DEFAULT_CHARTER, colors },
    };
    return route.fulfill({
      json: {
        ...{ kind: 'skin', id: 'own-9', version: 1, retired: false, content },
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    });
  });
  wear('own-9@1');
  await open(page);
  await expect(sheet(page).locator(`[fill="${RED}"]`).first()).toBeAttached();
  await expect(page.getByText(/^L’habillage de cette infographie/)).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'Habillage' })).toHaveCount(0);
  expect(asked).toEqual(['/api/catalogue/skin/own-9/1']);
  // Not read for now, the page waits, then comes by itself.
  let isDown = true;
  await context.route('**/api/catalogue/skin/own-9/1', (route) =>
    isDown ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.fallback(),
  );
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('n’a pas pu être lu');
  await expect(sheet(page)).toHaveCount(0);
  isDown = false;
  await expect(sheet(page).locator(`[fill="${RED}"]`).first()).toBeAttached({ timeout: 20_000 });
  // One that is gone does not hold the page.
  wear('own-8@1');
  await page.reload();
  await expect(figure(page, 'Vélos : 201, année 2024.')).toBeVisible();
  await expect(page.getByText(/^L’habillage de cette infographie n’est plus disponible/)).toBeVisible();
  await expectAccessible(page);
});

test('the image that someone else put in the page is read through it', async ({ page, service, images }) => {
  seed(service, READER);
  const asset = '00000000-0000-4000-8000-00000000000a';
  const drawing = {
    tag: 'svg',
    attributes: { viewBox: '0 0 2 1' },
    children: [{ tag: 'path', attributes: { d: 'M0 0H2V1H0Z' }, children: [] }],
  };
  images.shared.set(asset, { type: 'application/json', body: Buffer.from(JSON.stringify(drawing)) });
  const logo: Block = {
    id: 'logo',
    mode: 'locked',
    group: null,
    type: 'image',
    asset,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    tone: 'original',
    alt: 'Emblème de l’atelier',
    placement: {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 120, y: 15, width: 60, height: 30 },
      rotation: 0,
      z: 9,
    },
  };
  pageOf(service.find(ID).definition).blocks.push(logo);
  await open(page);
  await expect(figure(page, 'Emblème de l’atelier')).toBeVisible();
  await expect(figure(page, 'Emblème de l’atelier').locator('path')).toHaveAttribute('d', /^M/);
});
