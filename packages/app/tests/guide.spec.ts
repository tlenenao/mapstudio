// The guide, followed step by step in the application: what it says is what happens.
import { SETTINGS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { PARTS } from '../src/examples/guide.ts';
import { ADDRESSES, type Maps, simulateMaps } from './arcgis.ts';
import { test as served } from './definitions.ts';
import { expect } from './fixtures.ts';
import { signIn } from './portal.ts';
import { openWorkshop } from './workshop.ts';

const test = served.extend<{ maps: Maps }>({
  maps: [async ({ context, portal }, use) => use(await simulateMaps(context, portal)), { auto: true }],
});
test.use({
  fixedClock: false,
  // As in map-editor.spec.ts: no graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 180_000 });
test.beforeEach(({ portal }) => {
  openWorkshop(portal, new Date());
  const given = portal.settings;
  const source = { layerUrl: ADDRESSES.zones, label: 'Zones' };
  portal.settings = () => ({
    ...given(),
    projection: SETTINGS.projection,
    zonings: [{ ...ZONES, parent: null, denominators: [], hasShapes: true, source }],
  });
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const heading = (page: Page) => page.locator('h1:not([inert] h1)');
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const pressed = (page: Page) => page.locator('[data-frame][aria-pressed="true"]');
/** One step of the guide, under its own title. */
const step = (part: number, at: number, follow: () => Promise<void>) =>
  test.step(`${part}.${at} ${PARTS[part - 1]?.steps[at - 1]?.[2]}`, follow);

test('from the library to the file, as the guide tells it', async ({ page, service }) => {
  await page.goto('/');
  await signIn(page);
  await step(1, 1, () => button(page, 'Nouvelle infographie').click());
  await step(1, 2, () => page.getByRole('link', { name: /Atelier vélo/ }).click());
  await step(1, 3, async () => {
    await expect(heading(page)).toHaveText('Où et quand');
    await button(page, 'Suivant').click();
  });
  await step(1, 4, async () => {
    await expect(heading(page)).toHaveText('Sur quel support');
    await page.getByRole('link', { name: /A4 portrait/ }).click();
  });
  await step(1, 5, async () => {
    await expect(heading(page)).toHaveText('Choisissez un point de départ');
    await page
      .getByRole('button', { name: /^Choisir/ })
      .first()
      .click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/e\/[^/]+$/);
  });

  const count = () => page.getByRole('button', { name: /^Bloc / }).count();
  await step(2, 1, async () => {
    await page.locator('[data-frame]').first().click();
    await expect(pressed(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(pressed(page)).toHaveCount(0);
  });
  await step(2, 2, async () => {
    await page
      .getByRole('button', { name: /^Bloc Titre/ })
      .first()
      .dblclick();
    await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Notre atelier');
    await page.locator('[data-frame]').last().click();
    await expect(page.locator('[data-block]', { hasText: 'Notre atelier' }).first()).toBeVisible();
  });
  await step(2, 4, async () => {
    const before = await count();
    await button(page, 'Texte').click();
    await expect.poll(count).toBe(before + 1);
    await page.keyboard.press('Escape');
    await button(page, 'Graphique').click();
    await button(page, 'Qui est devant ?').click();
    await expect.poll(count).toBe(before + 2);
    await expect(pressed(page)).toHaveCount(1);
  });
  await step(2, 3, async () => {
    // Back from the panel, where its settings were chosen.
    await pressed(page).click();
    const box = () => pressed(page).boundingBox();
    const first = await box();
    await page.keyboard.press('Control+ArrowLeft');
    await expect.poll(box).not.toEqual(first);
    const second = await box();
    await page.keyboard.press('ArrowUp');
    await expect.poll(box).not.toEqual(second);
  });
  await step(2, 5, async () => {
    const before = await count();
    await page.keyboard.press('Delete');
    await expect.poll(count).toBe(before - 1);
    await page.keyboard.press('Control+z');
    await expect.poll(count).toBe(before);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(count).toBe(before - 1);
  });
  await test.step('2 aside', async () => {
    await page.keyboard.press('Escape');
    for (const name of [/Gabarit/, /Format/, /Habillage/])
      await expect(settings(page).getByText(name).first()).toBeVisible();
    await page.keyboard.press('Control+0');
    await expect(announced(page)).not.toBeEmpty();
    for (let i = 0; i < 3; i++) await button(page, 'Ajouter une page').click();
    await expect(button(page, 'Ajouter une page')).toBeDisabled();
  });

  await step(3, 1, async () => {
    await button(page, 'Carte').click();
    await expect(button(page, 'Carte vierge')).toBeVisible();
    await page.getByRole('textbox', { name: 'Chercher une carte du Portal' }).fill('simple');
    await button(page, 'Synthetic map: simple').click();
    await expect(page.locator('[data-map="live"]')).toHaveCount(1, { timeout: 30_000 });
  });
  await step(3, 2, async () => {
    await button(page, 'Déplacer la carte').click();
    await expect(page.locator('[data-moving]')).toBeVisible();
    await button(page, 'Finir le déplacement').click();
    await expect(page.locator('[data-moving]')).toHaveCount(0);
  });
  await step(3, 3, async () => {
    await expect(settings(page).getByText('Couches', { exact: true }).first()).toBeVisible();
    const eye = button(page, 'Afficher « Repairs »');
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('checkbox', { name: 'Modifier la liste des couches' }).check();
    await expect(button(page, 'Ajouter une couche')).toBeVisible();
  });
  await step(3, 4, async () => {
    const field = settings(page).getByRole('combobox', { name: /Champ à montrer$/ });
    await field.click();
    // The first one is no field. Not `listbox`: the list of the pages is one too.
    await page.locator('select:open').getByRole('option').nth(1).click();
    await expect(settings(page).getByText('Suggestions', { exact: true })).toBeVisible();
    await settings(page).getByRole('button', { name: /1$/ }).first().click({ timeout: 30_000 });
    await expect(announced(page)).toContainText('Style appliqué');
  });
  await step(3, 5, () =>
    settings(page).getByRole('textbox', { name: 'Texte alternatif' }).fill('Les ateliers de chaque zone'),
  );

  await step(4, 1, async () => {
    await button(page, 'Aperçu…').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await step(4, 2, async () => {
    await button(page, 'Exporter…').click();
    const file = dialog.getByRole('combobox', { name: 'Fichier' });
    const kinds = [/^PDF, pour imprimer/, /^PDF accessible/, /en quatre encres$/, /^PNG/, /^SVG/];
    await expect(file.locator('option')).toHaveText(kinds);
  });
  // Step 4.3, « Sélectionner »: in editor-export.spec.ts, with a page that has something to correct.
  await step(4, 4, async () => {
    await page.route('**/api/definitions/*/exports', (route) =>
      route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
    );
    const given = page.waitForEvent('download', { timeout: 90_000 });
    await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
    await given;
    const [stored] = [...service.definitions.values()];
    // Saved first, all the pages with it.
    expect(stored?.definition.pages).toHaveLength(4);
    expect(JSON.stringify(stored?.definition)).toContain('Les ateliers de chaque zone');
  });
  await step(4, 5, async () => {
    await page.goto('/');
    await page
      .getByRole('button', { name: /^Partager/ })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});
