import type { Definition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: unknown[] };
        change: (label: string, recipe: (draft: Definition) => void) => void;
        select: (ids: string[]) => void;
      };
    };
  };
};
const open = async (page: Page) => {
  await page.goto('/tests/pages/editor.html');
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
};
const definitionIn = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.definition);
const steps = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.past.length);
const advanced = (page: Page) => page.getByRole('button', { name: /^Avancé/ });
const panel = (page: Page) => page.getByRole('region', { name: 'Réglages avancés' });
const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const field = (page: Page, name: string) => page.getByRole('textbox', { name });
const shot = async (page: Page, name: string) => {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
};
/** Two maps beside each other, without their server: their settings are there all the same. */
const withMaps = (page: Page) =>
  page.evaluate(() => {
    const { change, select } = (window as unknown as Demo).editor.store.getState();
    change('essai', (draft) => {
      const block = (id: string, order: number) => ({
        ...{ id, mode: 'locked', alt: `Carte ${order}`, group: null, type: 'map' },
        ...{ placement: { mode: 'grid', slot: 'side', order, span: null } },
        ...{ webmap: null, extent: 'auto', rotation: 0, projection: 'web-map', link: null, layers: [] },
        basemap: { source: { from: 'default' }, opacity: 1, grey: false },
        decor: { legend: 'below', scaleBar: true, north: false, locator: false },
      });
      draft.pages[0]?.blocks.push(...([block('map', 5), block('other', 6)] as never[]));
    });
    select(['map']);
  });

test('the settings of the page: with the keys, counted when closed, and given back in one step', async ({
  page,
}) => {
  await open(page);
  await expect(advanced(page)).toHaveText('Avancé');
  await advanced(page).focus();
  await page.keyboard.press('Enter');
  await tab(page, 'Mentions').focus();
  await expectAccessible(page);
  await shot(page, 'panel-mentions');
  await field(page, 'Note ajoutée aux sources').fill('Relevé des ateliers');
  await page.keyboard.press('Enter');
  await expect(advanced(page)).toHaveText('Avancé · 1');

  await tab(page, 'Mentions').press('ArrowRight');
  await expect(tab(page, 'Export')).toBeFocused();
  await expect(tab(page, 'Export')).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page);
  await shot(page, 'panel-export');
  await field(page, 'Fond perdu, en mm').fill('11');
  await expect(page.getByText('Écrivez un nombre entre 0 et 10.')).toBeVisible();
  await field(page, 'Fond perdu, en mm').fill('5');
  await page.keyboard.press('Enter');
  await expect(advanced(page)).toHaveText('Avancé · 2');
  await advanced(page).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(advanced(page)).toHaveText('Avancé · 2');
  await advanced(page).click();
  await expect(field(page, 'Note ajoutée aux sources')).toHaveValue('Relevé des ateliers');

  await tab(page, 'Export').click();
  const before = await steps(page);
  await page.getByRole('button', { name: 'Rétablir par défaut' }).click();
  await expect(page.getByRole('status').first()).toHaveText('« Export » : réglages par défaut rétablis');
  await expect(advanced(page)).toHaveText('Avancé · 1');
  expect(await steps(page)).toBe(before + 1);
  // Nothing left to give back: no step for nothing.
  await page.getByRole('button', { name: 'Rétablir par défaut' }).click();
  await expect(page.getByRole('status').first()).toHaveText('« Export » : tout est déjà par défaut');
  expect(await steps(page)).toBe(before + 1);
  await page.keyboard.press('Control+z');
  await expect(field(page, 'Fond perdu, en mm')).toHaveValue('5');
});

test('five settings of a map stay when the panel closes, and come back with one undo', async ({ page }) => {
  await open(page);
  await withMaps(page);
  await advanced(page).click();
  await page.getByRole('button', { name: 'Détacher de la grille' }).click();
  await tab(page, 'Carte').click();
  await field(page, 'Rotation du terrain, en degrés').fill('12');
  await page.keyboard.press('Enter');
  await page.getByRole('checkbox', { name: 'L’échelle' }).uncheck();
  await page.getByRole('checkbox', { name: 'Le nord' }).check();
  await page.getByLabel('Lien avec une autre carte').click();
  await page.getByRole('option', { name: 'Montrer le même endroit qu’elle' }).click();
  await expect(advanced(page)).toHaveText('Avancé · 5');
  await expectAccessible(page);
  await shot(page, 'panel-map');
  await advanced(page).click();
  await expect(advanced(page)).toHaveText('Avancé · 5');
  await advanced(page).click();
  await tab(page, 'Carte').click();
  await expect(field(page, 'Rotation du terrain, en degrés')).toHaveValue('12');
  await expect(page.getByRole('checkbox', { name: 'L’échelle' })).not.toBeChecked();
  const made = await definitionIn(page);
  await page.getByRole('button', { name: 'Rétablir par défaut' }).click();
  await expect(advanced(page)).toHaveText('Avancé · 1');
  await page.keyboard.press('Control+z');
  await expect(advanced(page)).toHaveText('Avancé · 5');
  expect((await definitionIn(page)).pages).toEqual(made.pages);
  // Back to the block, from the settings.
  await tab(page, 'Carte').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-frame="map"]')).toBeFocused();
});

test('the icon of a ranking', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { change, select } = (window as unknown as Demo).editor.store.getState();
    change('essai', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'repairs');
      if (block?.type === 'chart') block.kind = 'ranking';
    });
    select(['repairs']);
  });
  await advanced(page).click();
  await tab(page, 'Graphique').click();
  await field(page, 'Rechercher un pictogramme').fill('maison');
  await page.getByRole('button', { name: 'Maison', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Maison', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(advanced(page)).toHaveText('Avancé · 1');
  await expectAccessible(page);
  await shot(page, 'panel-chart');
});
