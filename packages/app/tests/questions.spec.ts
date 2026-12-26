import { type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, PARTS, REPAIRS, repairsIn, SECTOR_ROWS, SECTORS } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { texts } from '../src/texts.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
/** The words on a chart that cannot be drawn. */
const PROBLEM = new RegExp(`\\. (${Object.values(texts.blocks.problems).join('|')})`, 'i');
const INK = '#000000';
const sheet = (page: Page) => page.getByRole('region', { name: 'Page' });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const drawing = (page: Page, name: RegExp) => sheet(page).getByRole('img', { name });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const blocks = (page: Page) => page.locator('[data-block]');
const form = (page: Page, name: string) =>
  settings(page).getByRole('listitem').getByRole('button', { name, exact: true });
/** Every form that is not advised, even those that these data cannot draw. */
async function allForms(page: Page) {
  await settings(page).getByText('Autres formes', { exact: true }).click();
  await settings(page).getByText('Formes impossibles avec ces données', { exact: true }).click();
}
const advised = (page: Page) => settings(page).getByRole('list', { name: 'Formes conseillées' });
const title = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });
async function choose(page: Page, label: string, option: string) {
  await settings(page)
    .getByRole('combobox', { name: new RegExp(`${label}$`) })
    .click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(button(page, 'Graphique')).toBeVisible();
}
/** A new chart. Its settings are there, with their data. */
async function ask(page: Page, question: string, chosen: string) {
  await button(page, 'Graphique').click();
  await button(page, question).click();
  await expect(form(page, chosen)).toHaveAttribute('aria-pressed', 'true');
  await expect(drawing(page, /année 2024/)).toBeVisible();
}
const isRefused = (choice: Locator) => expect(choice).toHaveAttribute('aria-disabled', 'true');

test.beforeEach(({ portal, service }) => {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  service.seed(ID, definition);
  portal.indicators = [REPAIRS, PARTS];
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ...([
      ['Z04', 51],
      ['Z05', 45],
      ['Z03', 37],
      ['Z06', 33],
    ] as const),
    ...([
      ['Z02', 29],
      ['Z01', 25],
      ['Z07', 20],
    ] as const),
  ]);
});

test('a chart starts with a question, and one step takes it away', async ({ page }) => {
  await open(page);
  await button(page, 'Graphique').click();
  await expect(title(page, 'Graphique')).toBeFocused();
  // Nothing is on the page yet.
  await expect(button(page, 'Qui est devant ?')).toBeVisible();
  await expect(blocks(page)).toHaveCount(0);
  await isRefused(button(page, 'Où ?'));
  // The zoning of these groups has no contours.
  await expect(button(page, 'Où ?')).toHaveAccessibleDescription(
    /n’a pas de contours.* Choisissez un autre indicateur/,
  );
  await button(page, 'Où ?').click({ force: true });
  await expect(blocks(page)).toHaveCount(0);
  await expectAccessible(page);
  await button(page, 'Qui est devant ?').click();
  await expect(title(page, 'Graphique')).toBeFocused();
  await expect(drawing(page, /^Graphique en barres\. Réparations par zone, année 2024/)).toBeVisible();
  // Three forms, the first one chosen, each drawn with the data of the block.
  await expect(advised(page).getByRole('button')).toHaveCount(3);
  await expect(advised(page).getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(advised(page).locator('svg')).toHaveCount(3);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Annuler (Ctrl+Z)' }).click();
  await expect(blocks(page)).toHaveCount(0);
});
test('a question can be left without a chart', async ({ page }) => {
  await open(page);
  await button(page, 'Graphique').click();
  await settings(page).getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(settings(page)).toBeFocused();
  await expect(button(page, 'Qui est devant ?')).toHaveCount(0);
  await expect(blocks(page)).toHaveCount(0);
});
test('a figure, or every value in a table', async ({ page }) => {
  await open(page);
  await button(page, 'Graphique').click();
  await button(page, 'Combien ?').click();
  await expect(title(page, 'Chiffre clé')).toBeFocused();
  await expect(drawing(page, /^Réparations : 240/)).toBeVisible();
  await button(page, 'Graphique').click();
  await button(page, 'Le détail').click();
  await expect(title(page, 'Tableau')).toBeFocused();
  const table = drawing(page, /^Tableau « Réparations par zone »/);
  await expect(table.getByText('Indigo', { exact: true })).toBeVisible();
  await expect(settings(page).getByRole('checkbox', { name: 'Barres' })).toBeChecked();
  await expect(settings(page)).toContainText(/Automatique si vide : Tableau.*Indigo/);
  await choose(page, 'Deuxième indicateur', 'Pièces changées');
  await expect(table.getByText(/^PIÈCES/).first()).toBeVisible();
  await settings(page).getByRole('checkbox', { name: 'Flèches d’évolution' }).check();
  await expect(settings(page)).toContainText('Les flèches demandent une comparaison.');
  await expectAccessible(page);
});
test('without a date, the evolution says why it cannot be asked', async ({ page, portal }) => {
  const undated: Indicator = { ...REPAIRS, id: 'stock', name: 'Stock', date: null };
  portal.indicators = [REPAIRS, undated];
  await open(page);
  await button(page, 'Graphique').click();
  await expect(button(page, 'Comment ça évolue ?')).not.toHaveAttribute('aria-disabled', 'true');
  await choose(page, 'Indicateur', 'Stock');
  await isRefused(button(page, 'Comment ça évolue ?'));
  await expect(button(page, 'Comment ça évolue ?')).toHaveAccessibleDescription(
    'Cet indicateur n’a pas de date.',
  );
});
test('the share of nine groups: the bar first, and the ring refused with what to do', async ({
  page,
  portal,
}) => {
  portal.tables[REPAIRS.source.layerUrl] = repairsIn(
    Array.from({ length: 9 }, (_, i) => [`Z0${i + 1}`, 30 + i] as const),
  );
  await open(page);
  await ask(page, 'Quelle part ?', 'Barre empilée à 100 %');
  await expect(advised(page).getByRole('button').first()).toHaveAccessibleName('Barre empilée à 100 %');
  await allForms(page);
  await choose(page, 'Regroupement', 'Zone');
  await field(page, 'Nombre de groupes, « Autres » compris').fill('9');
  await isRefused(form(page, 'Anneau'));
  await expect(advised(page).getByRole('button').first()).toHaveAccessibleName('Barre empilée à 100 %');
  await expect(form(page, 'Anneau')).toHaveAccessibleDescription(
    'Trop de parts. Réduisez le nombre de groupes.',
  );
  await expect(form(page, 'Nuage de points')).toHaveAccessibleDescription(
    'Il faut un second indicateur. Choisissez un « Deuxième indicateur ».',
  );
  await expectAccessible(page);
  await field(page, 'Nombre de groupes, « Autres » compris').fill('4');
  await expect(form(page, 'Anneau')).not.toHaveAttribute('aria-disabled', 'true');
});
test('another form keeps the data and the options, and asks for nothing', async ({
  page,
  portal,
  service,
}) => {
  await open(page);
  await ask(page, 'Comment ça évolue ?', 'Courbe');
  await button(page, 'Ajouter un événement').click();
  // The next step is to fill it, from a list of the points.
  await expect(settings(page).getByRole('combobox', { name: /Emplacement$/ })).toBeFocused();
  await field(page, 'Texte du repère').fill('Fête');
  await expect(sheet(page).getByText('Fête').first()).toBeVisible();
  await settings(page).getByText('Autres formes', { exact: true }).click();
  const before = portal.queries.length;
  await form(page, 'Barres').click();
  await expect(drawing(page, /^Graphique en barres/)).toBeVisible();
  await form(page, 'Courbe').click();
  await expect(drawing(page, /^Courbe.*Fête/)).toBeVisible();
  expect(portal.queries.length).toBe(before);
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  const kept = () => pageOf(service.find(ID).definition).blocks.find(({ type }) => type === 'chart');
  await expect.poll(() => JSON.stringify(kept())).toContain('"label":"Fête"');
});
test('another question asks for what it lacks, in one step', async ({ page }) => {
  await open(page);
  await ask(page, 'Comment ça évolue ?', 'Courbe');
  await choose(page, 'Question', 'Qui est devant ?');
  await expect(drawing(page, /^Graphique en barres\. Réparations par zone/)).toBeVisible();
  await page.getByRole('button', { name: 'Annuler (Ctrl+Z)' }).click();
  await expect(drawing(page, /^Courbe/)).toBeVisible();
});
test('one element is put forward from the list, or from the chart', async ({ page }) => {
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await choose(page, 'Mettre en avant', 'Cobalt');
  const chosen = settings(page).getByRole('combobox', { name: /Mettre en avant$/ });
  await expect(chosen.locator('option:checked')).toHaveText('Cobalt');
  const bar = drawing(page, /^Graphique en barres/).getByText('Indigo', { exact: true });
  const box = await bar.boundingBox();
  if (!box) throw new Error('no label');
  await page.mouse.dblclick(box.x + box.width + 40, box.y + box.height / 2);
  await expect(chosen.locator('option:checked')).toHaveText('Indigo');
  // The same one again: nothing is put forward any more.
  await page.mouse.dblclick(box.x + box.width + 40, box.y + box.height / 2);
  await expect(chosen.locator('option:checked')).toHaveText('Rien');
});
test('the whole path with the keyboard, and back to the page', async ({ page }) => {
  await open(page);
  await button(page, 'Graphique').focus();
  await page.keyboard.press('Enter');
  await expect(title(page, 'Graphique')).toBeFocused();
  await expect(button(page, 'Comment ça évolue ?')).toBeVisible();
  const reach = async (target: Locator) => {
    for (let i = 0; i < 60; i++) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error('out of reach');
  };
  await reach(button(page, 'Comment ça évolue ?'));
  await page.keyboard.press('Enter');
  await expect(title(page, 'Graphique')).toBeFocused();
  await expect(form(page, 'Aires')).toBeVisible();
  await expect(drawing(page, /^Courbe/)).toBeVisible();
  await reach(form(page, 'Aires'));
  await page.keyboard.press('Space');
  await expect(drawing(page, /^Graphique en aires/)).toBeVisible();
  await reach(button(page, 'Ajouter un événement'));
  await page.keyboard.press('Enter');
  await reach(field(page, 'Texte du repère'));
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Fête');
  await expect(sheet(page).getByText('Fête').first()).toBeVisible();
  const frame = page.locator('[data-frame][aria-pressed="true"]');
  for (let i = 0; i < 80; i++) {
    if (await frame.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press('Shift+Tab');
  }
  await expect(frame).toBeFocused();
});
test('the questions that did not come are said, and asked for again', async ({ page }) => {
  await page.route(/\/assets\/choices-.*\.js/, (route) => route.abort());
  await open(page);
  await button(page, 'Graphique').click();
  await expect(settings(page).getByRole('alert')).toHaveText('Les réglages n’ont pas pu être chargés.');
  await page.unroute(/\/assets\/choices-.*\.js/);
  await button(page, 'Réessayer').click();
  await expect(button(page, 'Qui est devant ?')).toBeVisible();
});
test('a small count first hides the block: the settings say what to do', async ({ page, portal }) => {
  const few: Indicator = { ...PARTS, id: 'few', name: 'Peu de cas', disclosureThreshold: 5 };
  portal.indicators = [REPAIRS, few];
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await choose(page, 'Deuxième indicateur', 'Peu de cas');
  await expect(
    settings(page).getByRole('combobox', { name: /Deuxième indicateur$/ }),
  ).toHaveAccessibleDescription(/Mettez l’effectif total en premier/);
});
test('a key figure with its small curve, or its target', async ({ page }) => {
  await open(page);
  await button(page, 'Chiffre clé').click();
  await choose(page, 'Présentation', 'Avec une petite courbe');
  await expect(
    drawing(page, /^Réparations : 240/)
      .locator('path')
      .first(),
  ).toBeVisible();
  await expect(settings(page)).not.toContainText('n’a pas pu être chargé');
  await choose(page, 'Présentation', 'Barre de progression');
  await expect(settings(page)).toContainText('Donnez un objectif.');
  await field(page, 'Objectif').fill('300');
  await expect(drawing(page, /^Réparations : 240.*Objectif : 300/)).toBeVisible();
  await expectAccessible(page);
});
test('a second grouping, and small charts', async ({ page }) => {
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await choose(page, 'Second regroupement', 'Issue');
  await settings(page).getByRole('checkbox', { name: 'Un petit graphique par série' }).check();
  await expect(drawing(page, /^Graphique en barres/)).toBeVisible();
  await expect(settings(page).getByRole('alert')).toHaveCount(0);
  // The next question has other groups: the small charts stay when they can, and the chart is never empty.
  await choose(page, 'Question', 'Comment ça évolue ?');
  await expect(drawing(page, /^Courbe\. Réparations par mois/)).toBeVisible();
  await expect(sheet(page).getByRole('img', { name: PROBLEM })).toHaveCount(0);
  await expect(sheet(page).getByText('fixed').first()).toBeVisible();
});
test('another question keeps the period and the territory of the block', async ({ page, portal }) => {
  portal.indicators = [LOCATED];
  portal.settings = () => ({ zonings: [SECTORS] });
  portal.tables[SECTORS.source.layerUrl] = SECTOR_ROWS;
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z01', 25],
    ['Z02', 29],
    ['Z05', 45],
  ]).map((row, i) => ({ ...row, repaired_on: Date.UTC(2023, i % 12, 1) }));
  await open(page);
  await button(page, 'Graphique').click();
  await button(page, 'Qui est devant ?').click();
  await choose(page, 'Période', 'Une année');
  await field(page, 'Année').fill('2023');
  await expect(drawing(page, /^Graphique en barres\. Réparations par zone, année 2023/)).toBeVisible();
  // The page has no territory: the block has its own.
  await choose(page, 'Territoire', 'Un territoire choisi');
  await choose(page, 'Découpage', 'Secteur');
  const sector = settings(page).getByRole('combobox', { name: 'Secteur' });
  await sector.fill('nor');
  await listbox(page).getByRole('option').click();
  const bars = drawing(page, /^Graphique en barres/);
  await expect(bars.getByText('Cobalt', { exact: true })).toHaveCount(0);
  await expect(bars.getByText('29', { exact: true })).toBeVisible();
  const kept = await sector.inputValue();
  await choose(page, 'Question', 'Comment ça évolue ?');
  // The two zones of the sector only: 54 repairs in twelve months.
  await expect(drawing(page, /^Courbe\. Réparations par mois, année 2023/)).toBeVisible();
  await expect(sheet(page).getByText('9', { exact: true })).toHaveCount(0);
  await expect(field(page, 'Année')).toHaveValue('2023');
  await expect(sector).toHaveValue(kept);
});
test('a question left and taken again has its settings back', async ({ page }) => {
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await form(page, 'Sucettes').click();
  await field(page, 'Nombre de groupes, « Autres » compris').fill('4');
  await expect(drawing(page, /^Graphique en sucettes/).getByText('Autres', { exact: true })).toBeVisible();
  await choose(page, 'Question', 'Comment ça évolue ?');
  await expect(drawing(page, /^Courbe/)).toBeVisible();
  await choose(page, 'Question', 'Qui est devant ?');
  await expect(drawing(page, /^Graphique en sucettes/).getByText('Autres', { exact: true })).toBeVisible();
  await expect(field(page, 'Nombre de groupes, « Autres » compris')).toHaveValue('4');
});
test('the question of a new chart does not come back on another block', async ({ page }) => {
  await open(page);
  await button(page, 'Chiffre clé').click();
  await button(page, 'Chiffre clé').click();
  const frames = page.locator('[data-frame]');
  await frames.nth(0).click();
  await button(page, 'Graphique').click();
  await expect(button(page, 'Le détail')).toBeVisible();
  await frames.nth(1).click();
  await expect(button(page, 'Le détail')).toHaveCount(0);
  await frames.nth(0).click();
  await expect(field(page, 'Libellé')).toBeVisible();
  await expect(button(page, 'Le détail')).toHaveCount(0);
});
test('a part of a bar or of a ring is put forward from the chart', async ({ page }) => {
  await open(page);
  await ask(page, 'Quelle part ?', 'Barre empilée à 100 %');
  // Few enough parts for a ring.
  await field(page, 'Nombre de groupes, « Autres » compris').fill('4');
  const chosen = settings(page).getByRole('combobox', { name: /Mettre en avant$/ });
  for (const [name, x, y] of [
    ['Barre empilée à 100 %', 0.1, 0.5],
    ['Anneau', 0.5, 0.5],
  ] as const) {
    if (name === 'Anneau') await form(page, name).click();
    await expect(form(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(chosen.locator('option:checked')).toHaveText('Rien');
    // Somewhere on the drawing there is a part: its place depends on the legend.
    const box = await page.locator('[data-frame]').first().boundingBox();
    if (!box) throw new Error('no block');
    await expect(async () => {
      for (let i = 1; i < 20 && (await chosen.innerText()).includes('Rien'); i++)
        await page.mouse.dblclick(
          box.x + box.width * (name === 'Anneau' ? i / 20 : x),
          box.y + box.height * (name === 'Anneau' ? y : i / 20),
        );
      await expect(chosen).not.toContainText('Rien', { timeout: 1000 });
    }).toPass();
    await choose(page, 'Mettre en avant', 'Rien');
  }
});
test('the pictures of the forms have the colours of the page, once late data are there', async ({
  page,
  portal,
}) => {
  await open(page);
  portal.before = ({ pathname }) =>
    pathname.endsWith('/query') ? new Promise((done) => setTimeout(done, 300)) : undefined;
  await button(page, 'Graphique').click();
  await button(page, 'Qui est devant ?').click();
  const fills = (root: Locator) =>
    root.evaluateAll((all) => [...new Set(all.map((one) => one.getAttribute('fill')))]);
  for (const [question, name] of [
    ['Comment ça évolue ?', /^Courbe/],
    ['Qui est devant ?', /^Graphique en barres/],
    ['Quelle part ?', /^Barre empilée/],
  ] as const) {
    await choose(page, 'Question', question);
    await expect(drawing(page, name)).toBeVisible();
    await expect(advised(page).locator('svg').first()).toBeVisible();
    await expect.poll(() => fills(advised(page).locator('svg'))).toEqual([INK]);
  }
});
test('a line is proposed where it is seen, and is on the chart only once accepted', async ({
  page,
  service,
}) => {
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await expect(settings(page).getByRole('textbox', { name: 'Objectif' })).toHaveCount(0);
  const saved = () => JSON.stringify(pageOf(service.find(ID).definition).blocks);
  await button(page, 'Ajouter une ligne').click();
  await expect(field(page, 'Valeur')).toBeFocused();
  await expect(field(page, 'Valeur')).toHaveValue('40');
  await expectAccessible(page);
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect.poll(saved).toContain('"kind":"bar"');
  expect(saved()).toContain('"annotations":[]');
  await field(page, 'Valeur').fill('30');
  await page.keyboard.press('Enter');
  await expect(field(page, 'Texte du repère')).toBeVisible();
  await expect(drawing(page, /^Graphique en barres.*30/)).toBeVisible();
  await button(page, 'Ajouter une zone').click();
  await settings(page).getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(button(page, 'Ajouter ce repère')).toHaveCount(0);
});
test('a bullet chart is given its target from the forms', async ({ page }) => {
  await open(page);
  await ask(page, 'Par rapport à qui ?', 'Barres groupées');
  const group = settings(page).getByText('Formes impossibles avec ces données', { exact: true });
  if ((await button(page, 'Donner un objectif').count()) === 0) {
    await settings(page).getByText('Autres formes', { exact: true }).click();
    await group.click();
  }
  await button(page, 'Donner un objectif').click();
  await expect(field(page, 'Objectif')).toBeFocused();
  // Its form is chosen with it, or nothing would change on the page.
  await page.keyboard.type('40');
  await expect(drawing(page, /^Barre avec objectif.*Objectif : 40/)).toBeVisible();
  await expect(field(page, 'Objectif')).toBeFocused();
  await expect(field(page, 'Objectif')).toHaveValue('40');
  await form(page, 'Barres groupées').click();
  await field(page, 'Objectif').fill('50');
  await expect(drawing(page, /^Graphique en barres groupées/)).toBeVisible();
});
for (const small of ['Z01', 'Z02'])
  test(`a second grouping that hides two indicators says so, and what to do: ${small}`, async ({
    page,
    portal,
  }) => {
    portal.indicators = [
      { ...REPAIRS, disclosureThreshold: 5 },
      { ...PARTS, disclosureThreshold: 5 },
    ];
    portal.tables[REPAIRS.source.layerUrl] = repairsIn([
      ['Z04', 60],
      ['Z05', 50],
      ['Z01', small === 'Z01' ? 15 : 40],
      ['Z02', small === 'Z02' ? 15 : 40],
    ]);
    await open(page);
    await ask(page, 'Qui est devant ?', 'Barres');
    await choose(page, 'Second regroupement', 'Issue');
    await choose(page, 'Deuxième indicateur', 'Pièces changées');
    await expect(drawing(page, /Donnée protégée/)).toBeVisible();
    await expect(
      settings(page).getByText(
        'Tout est masqué : avec deux indicateurs, ce que l’un protège l’est pour l’autre, et un second regroupement fait de petits groupes. Retirez le « Second regroupement ».',
        { exact: true },
      ),
    ).toBeVisible();
    await expectAccessible(page);
    await choose(page, 'Second regroupement', 'Aucun');
    await expect(drawing(page, /^Graphique en barres.*Indigo, 60/)).toBeVisible();
    await expect(settings(page).getByText('Tout est masqué')).toHaveCount(0);
  });
test('the picture of a form is never the words of a frame that is too small', async ({ page, portal }) => {
  portal.indicators = [REPAIRS, PARTS, { ...PARTS, id: 'third', name: 'Troisième' }];
  portal.tables[REPAIRS.source.layerUrl] = [2023, 2024].flatMap((year) =>
    repairsIn([
      ['Z04', 51],
      ['Z05', 45],
      ['Z03', 37],
      ['Z06', 33],
      ['Z02', 29],
      ['Z01', 25],
      ['Z07', 20],
    ]).map((row, i) => ({ ...row, OBJECTID: year * 1000 + i, repaired_on: Date.UTC(year, i % 12, 1) })),
  );
  await open(page);
  await ask(page, 'Qui est devant ?', 'Barres');
  await settings(page).getByText('Autres formes', { exact: true }).click();
  const picture = (name: string) =>
    settings(page)
      .getByRole('listitem')
      .filter({ has: button(page, name) })
      .locator('svg');
  const isDrawn = async (name: string) => {
    await expect(picture(name)).toBeVisible();
    await expect(picture(name)).not.toContainText('Cadre');
    // It is there, with its groups.
    await expect(picture(name)).toContainText('Z07');
  };
  await choose(page, 'Comparaison', 'Même période, un an avant');
  await isDrawn('Pentes');
  await choose(page, 'Comparaison', 'Aucune');
  await choose(page, 'Second regroupement', 'Issue');
  await isDrawn('Carte de chaleur');
  await choose(page, 'Second regroupement', 'Aucun');
  await choose(page, 'Deuxième indicateur', 'Pièces changées');
  await choose(page, 'Troisième indicateur', 'Troisième');
  await isDrawn('Bulles');
});

test.describe('speed', () => {
  test.use({ fixedClock: false });
  test('the drawings of the forms never hold the page, and a letter draws none again', async ({ page }) => {
    await open(page);
    await ask(page, 'Qui est devant ?', 'Barres');
    // More forms can be drawn with it.
    await field(page, 'Nombre de groupes, « Autres » compris').fill('4');
    await choose(page, 'Deuxième indicateur', 'Pièces changées');
    await expect(advised(page).locator('svg')).toHaveCount(3);
    await page.evaluate(() => {
      const long: number[] = [];
      new PerformanceObserver((list) => {
        for (const { duration } of list.getEntries()) long.push(duration);
      }).observe({ type: 'longtask' });
      Object.assign(window, { long });
    });
    await settings(page).getByText('Autres formes', { exact: true }).click();
    await expect.poll(() => settings(page).locator('details svg').count()).toBe(5);
    const longest = await page.evaluate(async () => {
      const { long } = window as unknown as { long: number[] };
      const wait = () => new Promise((done) => setTimeout(done, 500));
      await wait();
      const drawings = [...long];
      // The observer does see one that holds the page.
      const start = performance.now();
      while (performance.now() - start < 80);
      await wait();
      return { drawings, control: long.length - drawings.length };
    });
    expect(longest).toEqual({ drawings: [], control: 1 });
    const svg = await advised(page).locator('svg').first().elementHandle();
    await field(page, 'Titre').fill('Un titre');
    await expect(sheet(page).getByRole('heading', { name: 'Un titre' })).toBeVisible();
    expect(await svg?.evaluate((element) => element.isConnected)).toBe(true);
    // In the page: from the click to the new drawing.
    const delays: number[] = [];
    for (const [name, label] of [
      ['Sucettes', 'Graphique en sucettes'],
      ['Barres', 'Graphique en barres'],
      ['Classement', 'Classement'],
      ['Barres', 'Graphique en barres'],
      ['Sucettes', 'Graphique en sucettes'],
    ] as const) {
      delays.push(
        await form(page, name).evaluate(
          (choice: HTMLElement, label) =>
            new Promise<number>((done) => {
              const isThere = () => document.querySelector(`[data-block] [aria-label^="${label}"]`) !== null;
              const start = performance.now();
              const observer = new MutationObserver(() => {
                if (!isThere()) return;
                observer.disconnect();
                done(performance.now() - start);
              });
              observer.observe(document.body, { subtree: true, childList: true, attributes: true });
              choice.click();
            }),
          label,
        ),
      );
    }
    const written = delays.map(Math.round).join(', ');
    test.info().annotations.push({ type: 'click to drawing, in ms', description: written });
    expect(delays.sort((a, b) => a - b)[2], written).toBeLessThan(100);
  });
});
