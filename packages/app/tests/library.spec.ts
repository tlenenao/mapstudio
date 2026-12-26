import { newDefinition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const idOf = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
/** The first one is the last changed. */
function seed(service: FakeService, i: number, title: string, changes: object = {}): void {
  service.seed(idOf(i), { ...newDefinition('page-1'), title: { mode: 'auto', text: title } });
  const updatedAt = new Date(Date.UTC(2026, 0, 14) - i * 60_000).toISOString();
  Object.assign(service.find(idOf(i)), { updatedAt, ...changes });
}
const OTHERS = { owner: 'amber', access: 'read', shared: true };
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const links = (page: Page) => page.getByRole('listitem').getByRole('link');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Rechercher un titre' });
const lists = (service: FakeService) => service.names().filter((name) => name === 'GET /').length;
async function open(page: Page, address = '/'): Promise<void> {
  await page.goto(address);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
}

test('a removal goes at once, and comes back at its place', async ({ page, service }) => {
  for (const i of [1, 2, 3]) seed(service, i, `Fiche ${i}`);
  await open(page);
  await button(page, 'Supprimer « Fiche 2 »').press('Enter');
  await expect(links(page)).toHaveText(['Fiche 1', 'Fiche 3']);
  await expect(page.getByText('« Fiche 2 » : déplacée dans la corbeille.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  expect(service.definitions.has(idOf(2))).toBe(false);
  await expectAccessible(page);
  await test.info().attach('removed', { body: await page.screenshot(), contentType: 'image/png' });
  // The next stop of the keyboard.
  await page.keyboard.press('Tab');
  await expect(button(page, 'Annuler')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(links(page)).toHaveText(['Fiche 1', 'Fiche 2', 'Fiche 3']);
  await expect(link(page, 'Fiche 2')).toBeFocused();
  await expect(button(page, 'Annuler')).toHaveCount(0);
  expect(service.definitions.has(idOf(2))).toBe(true);
});
test('undone after another reading, it is back too', async ({ page, service }) => {
  for (const i of [1, 2]) seed(service, i, `Fiche ${i}`);
  await open(page);
  await button(page, 'Supprimer « Fiche 2 »').click();
  await expect(button(page, 'Annuler')).toBeVisible();
  await link(page, 'Partagées avec moi').click();
  await expect(page.getByText(/^Personne n’a encore partagé/)).toBeVisible();
  await link(page, 'Mes infographies').click();
  await expect(links(page)).toHaveText(['Fiche 1']);
  await button(page, 'Annuler').click();
  await expect(links(page)).toHaveText(['Fiche 1', 'Fiche 2']);
  await expect(link(page, 'Fiche 2')).toBeFocused();
});
test('a removal that fails: the line is back, with the reason', async ({ page, service }) => {
  for (const i of [1, 2]) seed(service, i, `Fiche ${i}`);
  await open(page);
  service.fate = ({ name }) => (name === 'DELETE' ? 'unreachable' : 'served');
  await button(page, 'Supprimer « Fiche 1 »').click();
  await expect(page.getByRole('alert')).toContainText(
    '« Fiche 1 » n’a pas été supprimée : MapStudio ne répond pas.',
  );
  await expect(links(page)).toHaveText(['Fiche 1', 'Fiche 2']);
  await expectAccessible(page);
  service.fate = () => 'served';
  await button(page, 'Réessayer').click();
  await expect(links(page)).toHaveText(['Fiche 2']);
  // Nor is the way back a promise.
  service.fate = ({ name }) => (name === 'POST restore' ? 'unreachable' : 'served');
  await button(page, 'Annuler').click();
  await expect(page.getByRole('alert')).toContainText('« Fiche 1 » est restée dans la corbeille');
  service.fate = () => 'served';
  await button(page, 'Réessayer').click();
  await expect(links(page)).toHaveText(['Fiche 1', 'Fiche 2']);
});

test('what the others share is apart, and only offers what the person may do', async ({
  page,
  service,
  portal,
}) => {
  seed(service, 1, 'La mienne', { shared: true });
  seed(service, 2, 'À lire', OTHERS);
  seed(service, 3, 'À deux', { ...OTHERS, access: 'edit' });
  seed(service, 4, 'Secret de quelqu’un', { ...OTHERS, access: null });
  await open(page);
  await expect(page.getByRole('listitem')).toHaveText([/^La mienneA4 portrait, modifiée .*, partagée/]);
  await expectAccessible(page);
  await test.info().attach('mine', { body: await page.screenshot(), contentType: 'image/png' });
  await link(page, 'Partagées avec moi').press('Enter');
  await expect(page).toHaveURL(/\/\?onglet=partagees$/);
  await expect(link(page, 'Partagées avec moi')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('listitem')).toHaveText([
    /^À lireA4 portrait, de amber, modifiée .*, lecture seule/,
    /^À deuxA4 portrait, de amber, modifiée [^,]*Dupliquer$/,
  ]);
  await expect(button(page, 'Dupliquer « À lire »')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Supprimer|Partager)/ })).toHaveCount(0);
  await expect(page.getByText('Secret')).toHaveCount(0);
  await expect(page.locator('main img')).toHaveCount(0);
  await expectAccessible(page);
  await test.info().attach('shared', { body: await page.screenshot(), contentType: 'image/png' });
  await expectNoLeak(page, portal);
});
test('nothing shared: says how to share', async ({ page, service: _ }) => {
  await open(page, '/?onglet=partagees');
  await expect(page.getByText(/l’auteur choisit « Partager » .* groupe du Portal/)).toBeVisible();
  await expectAccessible(page);
});

test('a copy opens, and says that it is one', async ({ page, service }) => {
  seed(service, 2, 'À lire', OTHERS);
  await open(page, '/?onglet=partagees');
  await button(page, 'Dupliquer « À lire »').dblclick();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
  expect(service.names().filter((name) => name === 'POST copy')).toHaveLength(1);
  await page.goto('/');
  await expect(links(page)).toHaveText(['À lire (copie)']);
  service.fate = ({ name }) => (name === 'POST copy' ? 429 : 'served');
  await button(page, 'Dupliquer « À lire (copie) »').click();
  await expect(page.getByRole('alert')).toContainText('La copie n’a pas été créée');
});

test('searches once the person has stopped typing, and going back finds it again', async ({
  page,
  service,
}) => {
  for (const [i, title] of ['Budget', 'Bilan', 'Bilan annuel'].entries()) seed(service, i + 1, title);
  await open(page);
  await expect(links(page)).toHaveCount(3);
  const before = lists(service);
  await search(page).pressSequentially('bilan', { delay: 30 });
  await expect(links(page)).toHaveText(['Bilan', 'Bilan annuel']);
  await expect(page.getByText('2 infographies trouvées.')).toBeVisible();
  expect(lists(service)).toBe(before + 1);
  await expect(page).toHaveURL(/\/\?recherche=bilan$/);
  await expectAccessible(page);
  await link(page, 'Bilan').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Éditeur');
  await page.goBack();
  await expect(search(page)).toHaveValue('bilan');
  await expect(links(page)).toHaveCount(2);
  await search(page).fill('zzz');
  await expect(page.getByText('Aucun titre ne correspond')).toBeVisible();
  await search(page).fill('');
  await expect(links(page)).toHaveCount(3);
});
test('an older search that ends last changes nothing', async ({ page, service }) => {
  for (const [i, title] of ['Budget', 'Bilan'].entries()) seed(service, i + 1, title);
  await open(page);
  const late = Promise.withResolvers<'served'>();
  service.fate = () => late.promise;
  await search(page).fill('budget');
  await expect.poll(() => lists(service)).toBe(2);
  service.fate = () => 'served';
  await search(page).fill('bilan');
  await expect(links(page)).toHaveText(['Bilan']);
  late.resolve('served');
  await page.waitForTimeout(200);
  await expect(links(page)).toHaveText(['Bilan']);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('120 of them come by 50, and the keyboard goes on from the first new one', async ({ page, service }) => {
  for (let i = 1; i <= 120; i++) seed(service, i, `Fiche ${i}`);
  await open(page);
  await expect(links(page)).toHaveCount(50);
  await button(page, 'Afficher la suite').press('Enter');
  await expect(links(page)).toHaveCount(100);
  await expect(link(page, 'Fiche 51')).toBeFocused();
  await button(page, 'Afficher la suite').press('Enter');
  await expect(links(page)).toHaveCount(120);
  await expect(link(page, 'Fiche 101')).toBeFocused();
  await expect(button(page, 'Afficher la suite')).toHaveCount(0);
});
