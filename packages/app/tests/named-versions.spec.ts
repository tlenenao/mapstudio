import { type Definition, newDefinition, pageOf } from '@mapstudio/core';
import type { Locator, Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
/** A page whose only block says `text`. */
function saying(text: string): Definition {
  const definition = newDefinition('page-1');
  pageOf(definition).blocks.push({
    ...{ id: 'title', type: 'text', role: 'title', mode: 'locked', alt: null, group: null },
    text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
    placement: { mode: 'grid', slot: 'banner', order: 0, span: null },
  });
  return definition;
}
const test = served.extend({
  service: async ({ service }, use) => {
    service.seed(ID, saying('Bilan de janvier'));
    await use(service);
  },
});
const button = (at: Page | Locator, name: string | RegExp) => at.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Versions' });
const items = (page: Page) => dialog(page).getByRole('listitem');
const sheet = (page: Page) => page.getByRole('region', { name: 'Page', includeHidden: true });
const field = (page: Page) => dialog(page).getByRole('textbox', { name: 'Nom de la version' });
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(sheet(page)).toContainText('Bilan');
}
async function openVersions(page: Page) {
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  await expect(dialog(page)).toBeVisible();
}
async function name(page: Page, text: string) {
  await field(page).fill(text);
  await button(dialog(page), 'Nommer cette version').click();
}
/** The page changes elsewhere, then is opened again. */
async function rewrite(page: Page, service: FakeService, text: string) {
  service.elsewhere(ID, [{ op: 'replace', path: '/pages/0/blocks/0/text/0/runs/0/text', value: text }]);
  await page.reload();
  await expect(sheet(page)).toContainText(text);
}
const small = (at: Locator) =>
  at.evaluateAll((all) =>
    all
      .filter((one) => one.getBoundingClientRect().height < 44 || one.getBoundingClientRect().width < 44)
      .map(({ textContent }) => textContent),
  );

test('the menu and the versions work with the keyboard alone, and load on demand', async ({
  page,
  service,
}) => {
  const scripts: string[] = [];
  page.on('request', (request) => scripts.push(new URL(request.url()).pathname));
  const loaded = (part: string) => scripts.some((path) => path.includes(part));
  await open(page);
  expect([loaded('ActionsMenu'), loaded('VersionsPanel')]).toEqual([false, false]);
  const opener = button(page, 'Actions');
  await expect(opener).toHaveAttribute('aria-haspopup', 'menu');
  expect(await small(opener)).toEqual([]);
  await opener.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menu', { name: 'Actions' }).getByRole('menuitem', { name: 'Versions' });
  await expect(item).toBeFocused();
  expect(loaded('VersionsPanel')).toBe(false);
  expect(await small(page.getByRole('menuitem'))).toEqual([]);
  await expectAccessible(page);
  // The arrows go round the items; a letter goes to its own.
  const editions = page.getByRole('menuitem', { name: 'Éditions' });
  const model = page.getByRole('menuitem', { name: 'Enregistrer comme modèle…' });
  for (const [key, reached] of [
    ...([
      ['ArrowDown', editions],
      ['ArrowDown', model],
      ['ArrowDown', item],
      ['ArrowUp', model],
    ] as const),
    ...([
      ['Home', item],
      ['End', model],
      ['v', item],
    ] as const),
  ] as const) {
    await page.keyboard.press(key);
    await expect(reached).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
  await expect(opener).toBeFocused();
  // Its button closes it too, and so does a press elsewhere.
  for (const elsewhere of [opener, page.getByRole('heading', { name: 'Éditeur' })]) {
    await opener.click();
    await expect(item).toBeVisible();
    await elsewhere.click();
    await expect(item).toHaveCount(0);
  }
  await opener.focus();

  await page.keyboard.press('Enter');
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('Aucune version pour l’instant');
  await field(page).focus();
  await page.keyboard.type('Validée');
  await page.keyboard.press('Enter');
  await expect(items(page)).toHaveCount(1);
  // Which name, who, and when.
  await expect(items(page)).toContainText('Validée');
  await expect(items(page)).toContainText(/par demo, le \d.* à \d\d:\d\d/);
  await expect(dialog(page).getByRole('status').first()).toHaveText(
    'La version « Validée » est enregistrée.',
  );
  await expect(field(page)).toHaveValue('');
  expect(await small(dialog(page).getByRole('button'))).toEqual([]);
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(service.find(ID).versions).toHaveLength(1);
});

test('a name that is empty or too long is refused where it is typed', async ({ page, service }) => {
  await open(page);
  await openVersions(page);
  await name(page, '  ');
  await expect(dialog(page)).toContainText('Donnez un nom à cette version.');
  await field(page).fill('a'.repeat(200));
  await expect(dialog(page)).toContainText('120 caractères au plus.');
  await field(page).press('Enter');
  expect(service.names()).not.toContain('POST versions');
});

test('an old version comes back, and the present one with « Annuler »', async ({ page, service }) => {
  await open(page);
  await openVersions(page);
  await name(page, 'Janvier');
  await expect(items(page)).toHaveCount(1);
  await rewrite(page, service, 'Bilan de février');
  await openVersions(page);
  await button(dialog(page), /^Rétablir la version « Janvier »/).click();
  await expect(sheet(page)).toContainText('Bilan de janvier');
  // The panel stays, with its way back.
  await expect(dialog(page)).toContainText('La version « Janvier » est rétablie.');
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).first()).toContainText('Avant restauration');
  await expectAccessible(page);
  await button(dialog(page), 'Annuler').click();
  await expect(sheet(page)).toContainText('Bilan de février');
  await expect(dialog(page)).toContainText('La restauration est annulée.');
  // The button is gone: the keyboard goes on from here.
  await expect(dialog(page).locator(':focus')).toHaveCount(1);
  expect(service.find(ID).revision).toBe(4);
  // And the page can be changed again.
  await page.keyboard.press('Escape');
  await expect(button(page, 'Actions')).toBeFocused();
  await expect(page.getByRole('application')).not.toHaveAttribute('data-read-only');
});

test('two versions are compared side by side', async ({ page, service }) => {
  await open(page);
  await openVersions(page);
  await name(page, 'Janvier');
  await expect(items(page)).toHaveCount(1);
  await rewrite(page, service, 'Bilan de février');
  await openVersions(page);
  await button(dialog(page), /^Comparer la version « Janvier »/).click();
  const now = dialog(page).getByRole('figure', { name: 'Page actuelle' });
  const old = dialog(page).getByRole('figure', { name: /^Janvier, le / });
  await expect(now).toContainText('Bilan de février');
  await expect(old).toContainText('Bilan de janvier');
  await expect(dialog(page)).toContainText('calculées avec les données du jour');
  const [left, right] = [await now.boundingBox(), await old.boundingBox()];
  expect(left?.y).toBe(right?.y);
  expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThanOrEqual(right?.x ?? 0);
  await expectAccessible(page);
  await button(dialog(page), 'Revenir à la liste').click();
  await expect(items(page)).toHaveCount(1);
  await expect(dialog(page).locator(':focus')).toHaveCount(1);
  expect(service.names()).not.toContain('POST version');
});

test('offline or locked elsewhere, it says so and changes nothing', async ({ page, portal, service }) => {
  await open(page);
  await openVersions(page);
  await name(page, 'Janvier');
  await expect(items(page)).toHaveCount(1);
  portal.down.service = true;
  await name(page, 'Février');
  await expect(dialog(page).getByRole('alert')).toContainText('Impossible de nommer une version hors ligne');
  await expect(field(page)).toHaveValue('Février');
  portal.down.service = false;
  const { lock, revision } = service.find(ID);
  if (lock) lock.tab = 'elsewhere';
  await button(dialog(page), /^Rétablir la version « Janvier »/).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Ouverte dans un autre onglet');
  expect(service.find(ID).revision).toBe(revision);
});

test('says that the menu could not be loaded, then loads it', async ({ page, service: _ }) => {
  await open(page);
  await page.route('**/ActionsMenu*', (route) => route.abort());
  await button(page, 'Actions').click();
  await expect(page.getByText('Le menu n’a pas pu être chargé')).toBeVisible();
  await page.unroute('**/ActionsMenu*');
  await openVersions(page);
  await expect(page.getByText('Le menu n’a pas pu être chargé')).toHaveCount(0);
});

function many(service: FakeService, count: number) {
  service.find(ID).versions = Array.from({ length: count }, (_, i) => ({
    ...{ id: crypto.randomUUID(), name: `Version ${i}`, revision: 1, author: 'demo', layout: null },
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, count - i)).toISOString(),
    definition: saying(`Bilan ${i}`),
  }));
}
for (const viewport of [
  { width: 1280, height: 800 },
  // The same screen at 200 %.
  { width: 640, height: 400 },
])
  test(`in a long list, what became of a version is said in its row: ${viewport.width} px`, async ({
    page,
    service,
  }) => {
    await page.setViewportSize(viewport);
    many(service, 60);
    await open(page);
    await openVersions(page);
    await expect(items(page)).toHaveCount(60);
    const restore = (name: string) => button(dialog(page), new RegExp(`^Rétablir la version « ${name} »`));
    const row = (name: string) =>
      items(page).filter({ has: button(page, new RegExp(`^Rétablir la version « ${name} »`)) });
    await restore('Version 40').press('Enter');
    const told = row('Version 40').getByRole('status');
    await expect(told).toContainText('est rétablie');
    await expect(sheet(page)).toContainText('Bilan 40');
    await expect(items(page)).toHaveCount(61);
    await expect(row('Version 40').locator(':focus')).toContainText('est rétablie');
    await expect(told).toBeInViewport({ ratio: 1 });
    await expect(button(row('Version 40'), 'Annuler')).toBeInViewport({ ratio: 1 });
    await expectAccessible(page);
    // The next stop of the keyboard.
    await page.keyboard.press('Tab');
    await expect(button(row('Version 40'), 'Annuler')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(told).toHaveText('La restauration est annulée.');
    await expect(told).toBeInViewport({ ratio: 1 });
    await expect(row('Version 40').locator(':focus')).toHaveCount(1);

    service.find(ID).lock = { tab: 'elsewhere', expires: Date.now() + 1e6 };
    await restore('Version 41').press('Enter');
    const alert = row('Version 41').getByRole('alert');
    await expect(alert).toContainText('rien n’a changé');
    await expect(row('Version 41').locator(':focus')).toContainText('rien n’a changé');
    await expect(alert).toBeInViewport({ ratio: 1 });
    // Nothing was written.
    await expect(items(page)).toHaveCount(61);
    expect(service.find(ID).versions).toHaveLength(61);
  });

test('a version named before the list is there is made, and the whole list is shown', async ({
  page,
  service,
}) => {
  many(service, 3);
  await open(page);
  const { promise, resolve } = Promise.withResolvers<'served'>();
  let held = 0;
  service.fate = (call) => (call.name === 'GET versions' && ++held === 1 ? promise : 'served');
  await openVersions(page);
  await name(page, 'Vite');
  await expect(items(page)).toHaveCount(4);
  await expect(field(page)).toHaveValue('');
  // Older than what is shown.
  resolve('served');
  await expect(dialog(page).getByRole('status').first()).toContainText('« Vite » est enregistrée');
  await expect(items(page)).toHaveCount(4);
});

test('a list that failed is read again with the next version', async ({ page, service }) => {
  many(service, 3);
  await open(page);
  service.fate = ({ name }) => (name === 'GET versions' ? 503 : 'served');
  await openVersions(page);
  await expect(dialog(page).getByRole('alert')).toContainText('ne peuvent pas être lues');
  service.fate = () => 'served';
  await name(page, 'Nouvelle');
  await expect(items(page)).toHaveCount(4);
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
});

test('the answer of a restoration is lost: the copy is listed, with « Annuler »', async ({
  page,
  service,
}) => {
  many(service, 1);
  await open(page);
  await openVersions(page);
  service.fate = ({ name }) => (name === 'POST version' ? 'lost' : 'served');
  await button(dialog(page), /^Rétablir la version « Version 0 »/).click();
  await expect(dialog(page).getByRole('alert')).toContainText('n’a pas été confirmée');
  await expect(sheet(page)).toContainText('Bilan 0');
  await expect(items(page)).toHaveCount(2);
  service.fate = () => 'served';
  await button(dialog(page), 'Annuler').click();
  await expect(sheet(page)).toContainText('Bilan de janvier');
});
