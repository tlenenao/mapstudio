// The journeys of the product with the keys of the keyboard and nothing else: no pointer, no field filled at once, no
// focus given by the test. What has no way with the keyboard fails here.
// To refresh (P4) is in refresh.spec.ts, with its data.
// ponytail: to make a series and to set finely are not here: their screens come with their own tests.
import { entryUrl, newDefinition } from '@mapstudio/core';
import { LOCATED, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { test as served } from './definitions.ts';
import { expect } from './fixtures.ts';
import { enter, expectSeen, isHere, reach, withOnlyKeys } from './keyboard.ts';
import { openWorkshop } from './workshop.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ onlyKeys: undefined }>({
  onlyKeys: [({ page }, use) => withOnlyKeys(page, () => use(undefined)), { auto: true }],
});

const heading = (page: Page) => page.locator('h1:not([inert] h1)');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const link = (page: Page, name: string | RegExp) => page.getByRole('link', { name });
async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await enter(page, button(page, 'Se connecter'));
}
/** By the palette of the commands. */
async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: 'Commandes de la page' })).toBeFocused();
  await page.keyboard.type(name);
  await expect(page.getByRole('option').first()).toHaveText(new RegExp(`^${name}`));
  await expectSeen(page);
  await page.keyboard.press('Enter');
}
function seed(service: { seed: (id: string, definition: ReturnType<typeof newDefinition>) => void }) {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Bilan' };
  const common = { mode: 'locked' as const, alt: null, type: 'text' as const, role: 'body' as const };
  definition.pages = [
    {
      id: 'page-1',
      blocks: ['Les ateliers ouvrent', 'Les vélos repartent'].map((text, order) => ({
        ...{ ...common, id: `text-${order}` },
        placement: { mode: 'grid', slot: 'main', order, span: { cols: 6, rows: 3 } },
        text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
      })),
    },
  ];
  service.seed(ID, definition);
}

test('the guard refuses the pointer', async ({ page }) => {
  expect(() => page.mouse.move(0, 0)).toThrow('only the keyboard');
  expect(() => page.locator('body').click()).toThrow('only the keyboard');
});

test('P1: a new infographic, from the library to the editor', async ({ page, portal, service }) => {
  openWorkshop(portal);
  await open(page, '/');
  await enter(page, button(page, 'Nouvelle infographie'));
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  await enter(page, link(page, /Atelier vélo/));
  await expect(heading(page)).toBeFocused();
  await reach(page, page.getByRole('combobox', { name: 'Découpage' }));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await reach(page, page.getByRole('combobox', { name: 'Zone' }));
  await page.keyboard.type('Cob');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/level=zone&code=Z\d\d/);
  await enter(page, button(page, 'Suivant'));
  await expect(heading(page)).toBeFocused();
  await enter(page, link(page, /Diapositive/));
  await expect(heading(page)).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('3 points de départ sont prêts.', { timeout: 15_000 });
  await enter(page, button(page, /^Choisir/).last());
  await expect(button(page, 'Exporter…')).toBeVisible();
  const [definition] = [...service.definitions.values()].map(({ definition }) => definition);
  expect(definition?.parameters).toMatchObject({ format: 'slide', entity: { level: 'zone' } });
});

test('P2: an infographic is opened, moved, written, completed, undone, and saved', async ({
  page,
  service,
}) => {
  seed(service);
  await open(page, '/');
  await enter(page, link(page, 'Bilan'));
  const frames = page.getByRole('application', { name: 'Blocs de la page' }).getByRole('button');
  const blocks = () => service.find(ID).definition.pages[0]?.blocks ?? [];
  const kept = (read: () => unknown) =>
    expect.poll(async () => {
      await page.evaluate(() => void dispatchEvent(new Event('online')));
      return read();
    });
  await reach(page, frames.first());
  const order = () => blocks().map(({ placement }) => placement.mode === 'grid' && placement.order);
  await page.keyboard.press('ArrowDown');
  await kept(order).toEqual([1, 0]);
  await expectSeen(page);
  await page.keyboard.press('Control+ArrowLeft');
  await kept(() => blocks()[0]?.placement).toMatchObject({ span: { cols: 5 } });
  // Enter writes, Escape goes back to the block.
  await page.keyboard.press('Enter');
  await expectSeen(page);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' le lundi');
  await page.keyboard.press('Escape');
  await kept(() => JSON.stringify(blocks())).toContain('Les ateliers ouvrent le lundi');
  await expectSeen(page);

  await enter(page, button(page, 'Forme').and(page.locator('[aria-label="Insérer"] button')));
  await expect(frames).toHaveCount(3);
  await expectSeen(page);
  await command(page, 'Supprimer');
  await expect(frames).toHaveCount(2);
  await expectSeen(page);
  await command(page, 'Annuler');
  await expect(frames).toHaveCount(3);
  await expectSeen(page);
  await kept(() => blocks().length).toBe(3);
});

test('P3: from the address of an entry, two choices lead to the editor', async ({
  page,
  portal,
  service,
}) => {
  openWorkshop(portal);
  portal.indicators = portal.indicators.filter(({ subject }) => subject === LOCATED.subject);
  const entity = { level: ZONES.id, code: 'Z01' };
  const address = entryUrl('https://app.example', { layer: LOCATED.source.layerUrl, entity, filter: [] });
  await open(page, address.slice('https://app.example'.length));
  await expect(heading(page)).toHaveText('Sur quel support');
  await enter(page, link(page, 'Suivant'));
  await expect(heading(page)).toHaveText('Choisissez un point de départ');
  await enter(page, button(page, /^Choisir/).first());
  await expect(button(page, 'Exporter…')).toBeVisible();
  const [created] = [...service.definitions.values()];
  expect(created?.definition.parameters).toMatchObject({ entity });
});

test('P6: the preview, then a file chosen in the dialog', async ({ page, service }) => {
  seed(service);
  const sent: string[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    sent.push(route.request().postDataJSON().output);
    return route.fulfill({ contentType: 'image/png', body: 'png' });
  });
  await open(page, `/e/${ID}`);
  await enter(page, button(page, 'Aperçu…'));
  const preview = page.getByRole('dialog', { name: 'Aperçu avant impression' });
  await expect(preview).toBeVisible();
  await expect.poll(() => isHere(preview)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(button(page, 'Aperçu…')).toBeFocused();

  await enter(page, button(page, 'Exporter…'));
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await expect(dialog.getByRole('heading', { name: 'Exporter la page' })).toBeFocused();
  await reach(page, dialog.getByRole('combobox', { name: /Fichier/ }));
  await page.keyboard.type('PNG');
  const file = page.waitForEvent('download');
  await enter(page, dialog.getByRole('button', { name: 'Exporter', exact: true }));
  expect((await file).suggestedFilename()).toMatch(/^Bilan.*\.png$/);
  expect(sent).toEqual(['png']);
  await expectSeen(page);
  await page.keyboard.press('Escape');
  await expect(button(page, 'Exporter…')).toBeFocused();
});

test('every button of the page is also a command of the palette', async ({ page, service }) => {
  seed(service);
  await open(page, `/e/${ID}`);
  const first = page.getByRole('application', { name: 'Blocs de la page' }).getByRole('button').first();
  // A change, then undone and done again: all the commands are offered.
  await reach(page, first);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Control+z');
  await expect(button(page, /^Annuler \(/)).toBeEnabled();
  await expect(button(page, /^Rétablir \(/)).toBeEnabled();
  const names = await page
    .getByRole('toolbar', { name: 'Outils de la page' })
    .getByRole('button')
    .evaluateAll((all) =>
      all.map((one) =>
        (one.getAttribute('aria-label') ?? one.textContent ?? '').replace(/( \(|, \d).*$/, ''),
      ),
    );
  expect(names.length).toBeGreaterThan(8);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option').first()).toBeVisible();
  const offered = await page.getByRole('option').locator('span').allTextContents();
  // The actions that only the pointer has: none.
  expect(names.filter((name) => !offered.includes(name))).toEqual([]);
});
