import type { ComputedDocument, Definition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { readFonts } from '../../render/src/files.ts';
import { documentToSvg } from '../../render/src/svg.ts';
import type { Composer } from '../src/page/compose.ts';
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
    composer: { current: Composer | null };
    results: Map<string, unknown>;
    versions: Map<string, unknown>;
  };
};
const open = async (page: Page, query = '') => {
  await page.goto(`/tests/pages/editor.html${query}`);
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
/** In a list, with the keys. */
const choose = async (page: Page, list: string, option: string) => {
  const field = page.getByRole('combobox', { name: list, exact: true });
  await field.press('Space');
  await field.getByRole('option', { name: option, exact: true }).press('Enter');
  await expect(field.locator('option:checked')).toHaveText(option);
};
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
  await expect(tab(page, 'Mise en page')).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page);
  await shot(page, 'panel-page');
  await tab(page, 'Mise en page').press('ArrowRight');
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
  await tab(page, 'Mentions').click();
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
  // With the keys: the settings that are still loading move the button under the pointer.
  await advanced(page).press('Enter');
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

test('the grid of the page, refused when it leaves no room for a cell', async ({ page }) => {
  await open(page);
  const left = async () => (await page.locator('[data-frame="note"]').boundingBox())?.x ?? 0;
  const before = await left();
  await advanced(page).click();
  await field(page, 'Espace entre les blocs, en mm').fill('30');
  await expect(page.getByText('Écrivez un nombre entre 1 et 10.')).toBeVisible();
  // Refused, it goes away with Escape, and leaving the field writes nothing.
  await field(page, 'Espace entre les blocs, en mm').press('Escape');
  await expect(page.getByText('Écrivez un nombre entre 1 et 10.')).toHaveCount(0);
  const gutter = await field(page, 'Espace entre les blocs, en mm').inputValue();
  expect(gutter).not.toBe('30');
  await field(page, 'Espace entre les blocs, en mm').fill('3');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(field(page, 'Espace entre les blocs, en mm')).toHaveValue(gutter);
  await expect(advanced(page)).toHaveText('Avancé');
  // Given back too, although nothing was written.
  await field(page, 'Espace entre les blocs, en mm').fill('30');
  await page.getByRole('button', { name: 'Rétablir par défaut' }).click();
  await expect(page.getByText('Écrivez un nombre entre 1 et 10.')).toHaveCount(0);
  await expect(field(page, 'Espace entre les blocs, en mm')).toHaveValue(gutter);
  await field(page, 'Espace entre les blocs, en mm').fill('2');
  await page.keyboard.press('Enter');
  await field(page, 'Marge de la page, en mm').fill('30');
  await page.keyboard.press('Enter');
  await expect(advanced(page)).toHaveText('Avancé · 1');
  await expect.poll(left).not.toBeCloseTo(before, 0);
  await shot(page, 'grid-after');
  await page.getByRole('button', { name: 'Rétablir par défaut' }).click();
  await expect.poll(left).toBeCloseTo(before, 0);
  expect((await definitionIn(page)).pages[0]?.grid).toBeNull();
});

test('the axis of a line and its values, from the settings to the page', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { store, results } = (window as unknown as Demo).editor;
    const points = [60, 72, 65, 90, 40, 120].map((value, i) => ({
      ...{ key: `2024-0${i + 1}`, label: `2024-0${i + 1}`, value },
    }));
    const result = {
      ...{ indicator: 'repairs@1', name: 'Réparations', unit: '', decimals: 0, additivity: 'sum' },
      ...{ direction: 'neutral', period: { from: '2024-01-01', to: '2024-06-30' }, compare: 'none' },
      ...{ grouping: { kind: 'time', unit: 'month' }, points, total: 447 },
      source: { label: 'Atelier', updatedAt: null, queriedAt: '2025-01-15T10:00:00Z' },
    };
    results.set('repairs', { status: 'ready', loaded: { result, others: [], reference: null } });
    store.getState().change('essai', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'repairs');
      if (block?.type === 'chart') block.kind = 'line';
    });
    store.getState().select(['repairs']);
  });
  // With the keys: the settings that are still loading move the button under the pointer.
  await advanced(page).press('Enter');
  await tab(page, 'Graphique').click();
  await shot(page, 'axis-before');
  await field(page, 'S’arrête à').fill('100');
  await page.keyboard.press('Enter');
  await field(page, 'Commence à').fill('200');
  await expect(page.getByText('L’axe doit commencer avant de s’arrêter.')).toBeVisible();
  await field(page, 'Commence à').fill('50');
  await page.keyboard.press('Enter');
  const block = page.locator('section:has([data-frame="repairs"])');
  await expect(block.getByText('2 valeurs hors de l’axe').first()).toBeAttached();
  await expect(page.getByText(/2 valeurs sont hors de l’axe/)).toBeVisible();
  await page.getByLabel('Valeurs écrites sur le graphique').click();
  await page.getByRole('option', { name: 'Toutes celles qui tiennent' }).click();
  await expect(advanced(page)).toHaveText('Avancé · 2');
  await expectAccessible(page);
  await shot(page, 'axis-after');
});

test('the filter of a block, with the keys, in two groups', async ({ page }) => {
  await open(page, '?layers');
  await page.evaluate(() => {
    const { store, versions } = (window as unknown as Demo).editor;
    const zone = {
      ...{ id: 'zone', name: 'Zone', field: 'zone_code', zoning: null },
      values: ['Nord', 'Sud', 'Est'].map((label) => ({ code: label.toLowerCase(), label })),
    };
    const wait = { id: 'wait', name: 'Attente', field: 'wait_min', zoning: null };
    const indicator = {
      ...{ id: 'older', version: 1, name: 'Anciennes réparations', dimensions: [zone, wait], references: [] },
      ...{ measure: { kind: 'count' }, date: null, entityFields: {}, disclosureThreshold: null },
      source: {
        layerUrl: 'https://portal.example/server/rest/services/Tools/FeatureServer/0',
        label: 'Atelier',
      },
    };
    versions.set('older@1', { status: 'ready', indicator, retired: false, isRaised: false });
    store.getState().change('essai', (draft) => {
      const block = draft.pages[0]?.blocks.find(({ id }) => id === 'repairs');
      if (block?.type === 'chart' && block.data.from === 'catalogue')
        block.data.request.indicator = 'older@1';
    });
    store.getState().select(['repairs']);
  });
  // With the keys: the settings that are still loading move the button under the pointer.
  await advanced(page).press('Enter');
  await tab(page, 'Mise en page').press('ArrowRight');
  await expect(tab(page, 'Données')).toBeFocused();
  await expect(page.getByText('Toutes les lignes sont comptées.')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('checkbox', { name: 'Nord' }).press('Space');
  await page.getByRole('checkbox', { name: 'Sud' }).press('Space');
  await page.getByRole('button', { name: 'Ajouter la condition' }).press('Enter');
  await expect(page.getByText('Zone : Nord, Sud', { exact: true })).toBeVisible();
  await expect(page.getByText('Condition ajoutée : Zone : Nord, Sud.')).toBeVisible();
  await expect(advanced(page)).toHaveText('Avancé · 1');

  await choose(page, 'Critère', 'Attente');
  await choose(page, 'Garder', 'Entre deux bornes comprises');
  await field(page, 'À partir de').fill('20');
  await field(page, 'Jusqu’à').fill('5');
  await choose(page, 'Ajouter dans', 'Un nouveau groupe');
  await page.getByRole('button', { name: 'Ajouter la condition' }).click();
  await expect(page.getByText('La première borne dépasse la seconde.')).toBeVisible();
  await field(page, 'Jusqu’à').fill('60');
  await page.getByRole('button', { name: 'Ajouter la condition' }).click();
  await choose(page, 'Entre les groupes, garder les lignes qui suivent', 'Un seul groupe suffit');
  await expectAccessible(page);
  await shot(page, 'panel-data');
  const filterIn = async () => {
    const block = (await definitionIn(page)).pages[0]?.blocks.find(({ id }) => id === 'repairs');
    return block?.type === 'chart' && block.data.from === 'catalogue' ? block.data.request.filter : null;
  };
  expect(await filterIn()).toEqual({
    match: 'any',
    groups: [
      { match: 'all', conditions: [{ op: 'in', dimension: 'zone', values: ['nord', 'sud'] }] },
      { match: 'all', conditions: [{ op: 'between', dimension: 'wait', from: 20, to: 60 }] },
    ],
  });
  await page.getByRole('button', { name: 'Retirer la condition : Zone' }).press('Enter');
  await expect(page.getByText('Zone : Nord, Sud', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Condition retirée : Zone : Nord, Sud.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Filtre de ce bloc' })).toBeFocused();
  // Another indicator has no such criterion.
  await choose(page, 'Indicateur', 'Réparations');
  expect(await filterIn()).toBeNull();
  await expect(page.getByText(/^Ce bloc n’a plus de filtre/)).toBeVisible();
  await expect(advanced(page)).toHaveText('Avancé');
});

test('a statistic of the author, with the keys only, then back to the catalogue', async ({ page }) => {
  await open(page, '?layers');
  await page.evaluate(() => (window as unknown as Demo).editor.store.getState().select(['repairs']));
  await advanced(page).focus();
  await page.keyboard.press('Enter');
  await tab(page, 'Mise en page').press('ArrowRight');
  await expect(tab(page, 'Données')).toBeFocused();
  await choose(page, 'Couche et regroupements de', 'Réparations (Suivi des réparations)');
  await expect(advanced(page)).toHaveText('Avancé · 1');
  await field(page, 'Nom de la statistique').press('Control+a');
  await page.keyboard.type('Prix des pièces');
  await page.keyboard.press('Enter');
  await choose(page, 'Calcul', 'Somme');
  await expect(page.getByRole('combobox', { name: 'Champ' })).toHaveValue('price');
  await field(page, 'Unité').focus();
  await page.keyboard.type('€');
  await page.keyboard.press('Tab');
  // Under the least one of the catalogue.
  await field(page, 'Seuil').press('Control+a');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await expect(field(page, 'Seuil')).toHaveAttribute('aria-invalid', 'true');
  await expectAccessible(page);
  await shot(page, 'panel-own');
  const data = async () => {
    const block = (await definitionIn(page)).pages[0]?.blocks.find(({ id }) => id === 'repairs');
    return block?.type === 'chart' ? block.data : null;
  };
  expect(await data()).toMatchObject({
    from: 'own',
    indicator: {
      ...{ name: 'Prix des pièces', unit: '€', disclosureThreshold: 5 },
      measure: { kind: 'sum', field: 'price' },
    },
    request: { indicator: 'own.repairs@1' },
  });
  await expect(page.getByRole('button', { name: 'Rétablir par défaut' })).toHaveCount(0);
  await choose(page, 'Indicateur', 'Réparations');
  expect(await data()).toMatchObject({ from: 'catalogue', request: { indicator: 'repairs@1' } });
  await expect(advanced(page)).toHaveText('Avancé');
});

test('the list of the blocks reaches one under another, and moves it with the keys', async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().change('essai', ({ pages: [first] }) => {
      const band = first?.blocks.find(({ id }) => id === 'band');
      const badge = first?.blocks.find(({ id }) => id === 'badge');
      // All of it is under the other one.
      if (band?.placement.mode === 'free' && badge?.placement.mode === 'free')
        Object.assign(badge.placement, { rect: { ...band.placement.rect }, z: 0 });
      if (band?.placement.mode === 'free') band.placement.z = 1;
    }),
  );
  await advanced(page).click();
  const free = page.getByRole('region', { name: 'Détachés' }).getByRole('button');
  await expect(free).toHaveText(['Forme : Bande', 'Forme']);
  const grid = page.getByRole('region', { name: 'Grille', exact: true });
  await expect(grid.getByRole('button').first()).toHaveText('Texte : Bilan des ateliers');
  const up = page.getByRole('button', { name: 'Monter le bloc' });
  await grid.getByRole('button').first().press('Enter');
  await expect(up).toBeDisabled();
  await free.last().press('Enter');
  await expect(page.locator('[data-frame="badge"]')).toHaveAttribute('aria-pressed', 'true');
  // The settings are those of another block, and the list is the same one.
  await expect(free.last()).toBeFocused();
  await up.press('Enter');
  await expect(page.getByText('Bloc forme, 2 sur 2 à partir du fond')).toBeVisible();
  await expect(free).toHaveText(['Forme', 'Forme : Bande']);
  await expect(up).toBeFocused();
  await expectAccessible(page);
  await shot(page, 'layers');
  await page.getByRole('button', { name: 'Descendre le bloc' }).press('Enter');
  await expect(page.getByText('Bloc forme, 1 sur 2 à partir du fond')).toBeVisible();
  // Back to the block on the page.
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-frame="badge"]')).toBeFocused();
});

test('the marks stay on the device: the infographic and its file are the same to the byte', async ({
  page,
}) => {
  const fonts = await readFonts();
  const file = async () => {
    const document = await page.evaluate(async () => {
      const composition = await (window as unknown as Demo).editor.composer.current?.settled();
      return composition?.document as ComputedDocument;
    });
    return documentToSvg(document, fonts);
  };
  const names = ['Règles', 'Grille de la page', 'Zone de sécurité', 'Fond perdu'];
  await open(page);
  await page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().change('essai', (draft) => {
      draft.export.bleed = 5;
    }),
  );
  const [before, definition, count] = [await file(), await definitionIn(page), await steps(page)];
  await advanced(page).click();
  await expect(page.locator('[data-mark]')).toHaveCount(0);
  for (const name of names) await page.getByRole('button', { name, exact: true }).press('Enter');
  await expect(page.locator('[data-mark]')).toHaveCount(4);
  await expectAccessible(page);
  await shot(page, 'marks');
  expect(await file()).toBe(before);
  expect(await definitionIn(page)).toEqual(definition);
  expect(await steps(page)).toBe(count);

  await open(page);
  await expect(page.getByRole('button', { name: 'Règles', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-mark]')).toHaveCount(4);
  // The simple mode shows none of them.
  await advanced(page).click();
  await expect(page.locator('[data-mark]')).toHaveCount(0);
});

test('200 blocks are listed in less than 100 ms', async ({ page }) => {
  await open(page, '?blocks=200');
  await advanced(page).click();
  const row = page.getByRole('region', { name: 'Grille', exact: true }).getByRole('button');
  await expect(row.first()).toBeVisible();
  await advanced(page).click();
  await expect(row).toHaveCount(0);
  // Its files are there: what is left is to draw it.
  const took = await page.evaluate(async () => {
    const button = [...document.querySelectorAll('button')].find((one) =>
      one.textContent?.startsWith('Avancé'),
    );
    const start = performance.now();
    button?.click();
    while (document.querySelectorAll('aside li button').length < 200)
      await new Promise((done) => requestAnimationFrame(done));
    return performance.now() - start;
  });
  expect(took).toBeLessThan(100);
});
