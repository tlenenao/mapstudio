import { newDefinition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const DAY = 86_400_000;
// That of the clock of the tests.
const NOW = Date.parse('2026-01-15T09:00:00Z');
const idOf = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
/** Deleted that many days ago. */
function drop(service: FakeService, i: number, title: string, days: number, editions = 0): void {
  service.seed(idOf(i), { ...newDefinition('page-1'), title: { mode: 'auto', text: title } });
  const deletedAt = new Date(NOW - days * DAY).toISOString();
  service.bin.set(idOf(i), { ...service.find(idOf(i)), deletedAt, editions });
  service.definitions.delete(idOf(i));
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const lines = (page: Page) => page.getByRole('list', { name: 'Corbeille' }).getByRole('listitem');
/** For the person who reviews: only when a folder is given. */
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
async function open(page: Page, address = '/?onglet=corbeille') {
  await page.goto(address);
  await signIn(page);
  await expect(title(page)).toHaveText('Bibliothèque');
}

test('the third tab says how long each one stays, and why one stays longer', async ({
  page,
  service,
  portal,
}) => {
  drop(service, 1, 'Budget', 2);
  drop(service, 2, '', 29.5);
  drop(service, 3, 'Bilan annuel', 60, 2);
  await open(page, '/');
  await link(page, 'Corbeille').press('Enter');
  await expect(page).toHaveURL(/\/\?onglet=corbeille$/);
  await expect(link(page, 'Corbeille')).toHaveAttribute('aria-current', 'page');
  await expect(lines(page)).toHaveText([
    /^BudgetA4 portrait, supprimée le 13 janvier 2026.*, effacée dans 28 jours/,
    /^Sans titre.*, effacée dans 1 jour(?!s)/,
    /^Bilan annuel.*, gardée avec ses 2 éditions figées/,
  ]);
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expectAccessible(page);
  await shoot(page, 'corbeille');
  await expectNoLeak(page, portal);
});

test('restored without a question: back in its tab, and the keyboard goes on', async ({ page, service }) => {
  drop(service, 1, 'Budget', 2);
  drop(service, 2, 'Bilan', 3);
  await open(page);
  await button(page, 'Restaurer « Budget »').press('Enter');
  await expect(page.getByText('« Budget » est de nouveau dans votre bibliothèque.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(lines(page)).toHaveText([/^Bilan/]);
  await expect(title(page)).toBeFocused();
  await link(page, 'Mes infographies').click();
  await expect(link(page, 'Budget')).toBeVisible();
});

test('deleted for good after a question, which names the editions', async ({ page, service }) => {
  drop(service, 1, 'Budget', 2);
  drop(service, 2, 'Bilan', 3, 1);
  await open(page);
  await button(page, 'Supprimer définitivement « Bilan »').press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Supprimer définitivement « Bilan » ?' });
  await expect(dialog).toContainText('son édition figée');
  await expectAccessible(page);
  await shoot(page, 'corbeille-question');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button(page, 'Supprimer définitivement « Bilan »')).toBeFocused();
  expect(service.bin.size).toBe(2);
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Supprimer définitivement' }).press('Enter');
  await expect(lines(page)).toHaveText([/^Budget/]);
  await expect(page.getByText('« Bilan » est supprimée définitivement.')).toBeVisible();
  await expect(title(page)).toBeFocused();
  expect([...service.bin.keys()]).toEqual([idOf(1)]);
});

test('an edition made since the list was read is not deleted unseen', async ({ page, service }) => {
  drop(service, 1, 'Budget', 2);
  await open(page);
  await expect(lines(page)).toHaveCount(1);
  Object.assign(service.bin.get(idOf(1)) ?? {}, { editions: 1 });
  await button(page, 'Supprimer définitivement « Budget »').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer définitivement' }).click();
  await expect(page.getByRole('alert')).toContainText('« Budget » a des éditions figées');
  await expect(lines(page)).toHaveText([/gardée avec son édition figée/]);
  expect(service.bin.size).toBe(1);
});

test('what fails is told, and tried again', async ({ page, service }) => {
  drop(service, 1, 'Budget', 2);
  service.fate = ({ name }) => (name === 'GET bin' ? 'unreachable' : 'served');
  await open(page);
  await expect(page.getByRole('alert')).toContainText('La corbeille n’a pas pu être lue');
  await expectAccessible(page);
  service.fate = ({ name }) => (name === 'POST restore' ? 'unreachable' : 'served');
  await button(page, 'Réessayer').click();
  await expect(lines(page)).toHaveCount(1);
  await button(page, 'Restaurer « Budget »').click();
  await expect(page.getByRole('alert')).toContainText('« Budget » est restée dans la corbeille');
  await expect(lines(page)).toHaveCount(1);
  service.fate = () => 'served';
  await button(page, 'Réessayer').click();
  await expect(page.getByText('La corbeille est vide.')).toBeVisible();
});

test('undone from the bin itself, the line leaves it', async ({ page, service }) => {
  service.seed(idOf(1), { ...newDefinition('page-1'), title: { mode: 'auto', text: 'Budget' } });
  await open(page, '/');
  await button(page, 'Supprimer « Budget »').click();
  await expect(button(page, 'Annuler')).toBeVisible();
  await link(page, 'Corbeille').click();
  await expect(lines(page)).toHaveText([/^Budget/]);
  await button(page, 'Annuler').click();
  await expect(page.getByText('La corbeille est vide.')).toBeVisible();
  await link(page, 'Mes infographies').click();
  await expect(link(page, 'Budget')).toBeVisible();
});

test('60 of them come by 50, and the keyboard goes on from the first new one', async ({ page, service }) => {
  for (let i = 1; i <= 60; i++) drop(service, i, `Fiche ${i}`, i / 10);
  await open(page);
  await expect(lines(page)).toHaveCount(50);
  await button(page, 'Afficher la suite').press('Enter');
  await expect(lines(page)).toHaveCount(60);
  await expect(button(page, 'Restaurer « Fiche 51 »')).toBeFocused();
  await expect(button(page, 'Afficher la suite')).toHaveCount(0);
});
