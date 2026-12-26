import { type ExportRequest, exportRequestSchema, newDefinition, pageOf } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { workbook, zip } from './files/zip.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ ready: undefined }>({
  ready: [
    async ({ service }, use) => {
      service.seed(ID, newDefinition('page-1'));
      await use(undefined);
    },
    { auto: true },
  ],
});
// To look at them. Not kept otherwise.
const SHOTS = process.env.SHOTS;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const blocks = (page: Page) => page.locator('[data-block]');
const dialog = (page: Page) => page.getByRole('dialog', { name: /tableau$/ });
const cell = (page: Page, row: number, column: number) =>
  dialog(page)
    .getByRole('row')
    .and(page.locator(`[aria-rowindex="${row + 1}"]`))
    .getByRole('gridcell')
    .nth(column - 1);
const add = (page: Page) => dialog(page).getByRole('button', { name: 'Ajouter le tableau' });

async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(button(page, 'Tableau')).toBeVisible();
}
async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: new RegExp(`${label}$`) }).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
const paste = (page: Page, text: string) =>
  page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    // A spreadsheet also gives a picture of its cells.
    clipboardData.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);
async function start(page: Page) {
  await button(page, 'Tableau').focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
}
async function describe(page: Page, name = 'Visites') {
  await field(page, 'Nom du tableau').fill(name);
  await field(page, 'Source').fill('Comptage de l’atelier');
  await field(page, 'Date des données').fill('2026-01-10');
}
const COPIED =
  'Atelier\tVisites\tAvant\tRemarque\nNord\t1 234,5\t1 000\t=1+1\nSud\t\t20\t@SUM(A1)\nNord\t10\t5\t<img src=x onerror=alert(1)>';
/** From the cells of a spreadsheet to a block. */
async function fill(page: Page, form?: string, text = COPIED) {
  await start(page);
  await paste(page, text);
  await describe(page);
  if (form) await choose(page, 'Afficher comme', form);
  await add(page).click();
  await expect(dialog(page)).toBeHidden();
}
const savedIn = (service: FakeService) => service.find(ID).definition;
/** What the service has, once the page has sent everything: otherwise, it waits for a pause. */
const kept = <T>(page: Page, read: () => T) =>
  expect.poll(async () => {
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    return read();
  });
const saved = (page: Page, service: FakeService) => kept(page, () => savedIn(service).tables.length);
const said = (page: Page, text: string) => dialog(page).getByRole('status').filter({ hasText: text });

test('cells copied from a spreadsheet become a table, with French numbers and no invented zero', async ({
  page,
  service,
}) => {
  await open(page);
  await start(page);
  await expectAccessible(page);
  await paste(page, COPIED);
  await expect(dialog(page).getByRole('columnheader', { name: 'Visites' })).toBeVisible();
  await expect(cell(page, 1, 2)).toHaveText('1234,5');
  await expect(cell(page, 2, 2)).toHaveText('');
  // Nothing is written yet, and what is missing is said.
  await expect(add(page)).toBeDisabled();
  await expect(dialog(page)).toContainText('Il manque : le nom du tableau, la source, la date des données.');
  await expectAccessible(page);
  await describe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/table-dialog.png` });
  await add(page).click();
  await expect(dialog(page)).toBeHidden();
  const drawn = blocks(page).first();
  for (const text of ['1\u202f234,5', 'Non disponible', '=1+1', '@SUM(A1)', 'Donnée saisie'])
    await expect(drawn).toContainText(text);
  await expect(drawn).toContainText('<img');
  await expect(drawn.locator('img')).toHaveCount(0);
  await expect(blocks(page).nth(1)).toContainText('Comptage de l’atelier');
  await expect(blocks(page).nth(1)).toContainText('10 janvier 2026');
  await expectAccessible(page);
  await saved(page, service).toBe(1);
  expect(savedIn(service).tables[0]?.rows).toEqual([
    ['Nord', 1234.5, 1000, '=1+1'],
    ['Sud', null, 20, '@SUM(A1)'],
    ['Nord', 10, 5, '<img src=x onerror=alert(1)>'],
  ]);
  // One step, with its table and its sources.
  await page.keyboard.press('Control+z');
  await expect(blocks(page)).toHaveCount(0);
  await saved(page, service).toBe(0);
});

test('a chart reads the same table, and a column of texts cannot be its values', async ({
  page,
  service,
}) => {
  await open(page);
  await fill(page, 'Barres');
  const bars = blocks(page).first();
  await expect(bars.getByRole('img')).toHaveAccessibleName(
    /barres.*Maximum\s*: Nord, 1\s234,5\..*1 valeur non disponible/i,
  );
  await expect(bars).toContainText('Donnée saisie');
  await expect(settings(page)).toContainText('Une colonne de texte ne peut pas être dessinée');
  await page.getByRole('combobox', { name: /Valeurs$/ }).click();
  await expect(listbox(page).getByRole('option', { name: 'Remarque' })).toBeDisabled();
  await listbox(page).getByRole('option', { name: 'Avant' }).click();
  await expect(bars).toContainText('1\u202f000');
  for (const kind of ['Courbe', 'Anneau']) {
    await choose(page, 'Afficher comme', kind);
    await expect(bars.getByRole('img')).toHaveAccessibleName(new RegExp(kind, 'i'));
    await expect(bars.getByRole('img')).toHaveAccessibleName(/1\s000/);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/table-${kind}.png` });
  }
  await expectAccessible(page);
  // A second block, without a second table.
  await start(page);
  await dialog(page).getByRole('button', { name: 'Utiliser Visites' }).click();
  await add(page).click();
  await expect(blocks(page)).toHaveCount(3);
  await kept(page, () => pageOf(savedIn(service)).blocks.length).toBe(3);
  expect(savedIn(service).tables).toHaveLength(1);
});

test('the cells are written with the keyboard, one at a time', async ({ page, service }) => {
  await open(page);
  await start(page);
  await dialog(page).getByRole('button', { name: 'Tableau vide' }).focus();
  await page.keyboard.press('Enter');
  const grid = dialog(page).getByRole('grid');
  await expect(grid.getByRole('row')).toHaveCount(5);
  await describe(page);
  await cell(page, 1, 1).click();
  await page.keyboard.type('Nord');
  await page.keyboard.press('Tab');
  await page.keyboard.type('douze');
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Écrivez un nombre' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cell(page, 1, 2)).toBeFocused();
  await expect(cell(page, 1, 2)).toHaveText('');
  await page.keyboard.type('1 234,5');
  await page.keyboard.press('Enter');
  await expect(cell(page, 2, 2)).toBeFocused();
  await expect(cell(page, 1, 2)).toHaveText('1234,5');
  await page.keyboard.press('ArrowLeft');
  await paste(page, 'Sud\t7\nEst\t0');
  await expect(cell(page, 3, 2)).toHaveText('0');
  await add(page).click();
  await expect(blocks(page).first()).toContainText('1\u202f234,5');
  await saved(page, service).toBe(1);

  // On the page, each cell is sent alone, and undone alone.
  await button(page, 'Modifier le tableau').click();
  const sent = service.log.length;
  await cell(page, 2, 2).click();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('8');
  await page.keyboard.press('Enter');
  await kept(page, () => savedIn(service).tables[0]?.rows[1]?.[1]).toBe(8);
  expect(service.log.slice(sent).flatMap(({ patches }) => patches)).toEqual([
    { op: 'replace', path: '/tables/0/rows/1/1', value: 8 },
  ]);
  await expectAccessible(page);
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  await page.keyboard.press('Control+z');
  await kept(page, () => savedIn(service).tables[0]?.rows[1]?.[1]).toBe(7);
});

test('nothing that was there goes away without a word', async ({ page, service }) => {
  await open(page);
  await start(page);
  await paste(page, 'Nom\tVersion\tVisites\nA\t1.10\t10\nB\tbêta\t20\nC\t12 %\t30');
  await expect(cell(page, 1, 2)).toHaveText('1.10');
  await expect(cell(page, 3, 2)).toHaveText('12 %');
  await describe(page);
  // Pasted over numbers: what is not one changes nothing.
  await cell(page, 1, 3).click();
  await paste(page, '12 €\n7\nn.d.');
  await expect(said(page, 'Une cellule collée. 2 cellules ne sont pas des nombres')).toBeVisible();
  for (const [row, text] of ['10', '7', '30'].entries())
    await expect(cell(page, row + 1, 3)).toHaveText(text);
  await page.keyboard.press('Control+z');
  await expect(cell(page, 2, 3)).toHaveText('20');
  await expect(said(page, 'Annulé : coller des cellules.')).toBeVisible();
  await page.keyboard.press('Control+y');
  await expect(cell(page, 2, 3)).toHaveText('7');
  await paste(page, '1,234\n1.234');
  await expect(said(page, 'peuvent se lire de deux façons : Visites')).toBeVisible();
  // Refused, a text stays there whatever is clicked.
  await cell(page, 2, 3).click();
  await page.keyboard.type('1e400');
  await cell(page, 1, 1).click();
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Écrivez un nombre' })).toBeVisible();
  await expect(cell(page, 2, 3).getByRole('textbox')).toBeFocused();
  await expect(cell(page, 2, 3).getByRole('textbox')).toHaveValue('1e400');
  // Nor is the table added without it.
  await add(page).click();
  await expect(cell(page, 2, 3).getByRole('textbox')).toBeFocused();
  await expect(cell(page, 2, 3).getByRole('textbox')).toHaveValue('1e400');
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Écrivez un nombre' })).toBeVisible();
  await expect(blocks(page)).toHaveCount(0);
  // The first Escape is for the cell, the second one for the dialog.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const question = page.getByRole('dialog', { name: 'Abandonner ce tableau ?' });
  await expect(question).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(cell(page, 1, 1)).toHaveText('A');
  await add(page).click();
  await saved(page, service).toBe(1);

  // On the page, only what was done here is undone here.
  await button(page, 'Modifier le tableau').click();
  await cell(page, 1, 3).click();
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect(cell(page, 1, 3)).toHaveText('5');
  await page.keyboard.press('Control+z');
  await expect(cell(page, 1, 3)).toHaveText('1,234');
  await page.keyboard.press('Control+z');
  await expect(cell(page, 1, 3)).toHaveText('1,234');
  await page.keyboard.type('douze');
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  await expect(cell(page, 2, 3).getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  await expect(blocks(page)).toHaveCount(2);

  // Given up, or closed without a question when nothing was written.
  await start(page);
  await dialog(page).getByRole('button', { name: 'Tableau vide' }).click();
  await cell(page, 1, 1).click();
  await page.keyboard.type('Nord');
  await page.keyboard.press('Enter');
  await dialog(page).getByRole('button', { name: 'Annuler' }).click();
  await question.getByRole('button', { name: 'Abandonner' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await start(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a column that a block reads asks for another one, and an unused table can be deleted', async ({
  page,
  service,
}) => {
  await open(page);
  await fill(page, 'Barres');
  await button(page, 'Modifier le tableau').click();
  await cell(page, 1, 2).click();
  await dialog(page).getByRole('button', { name: 'Supprimer la colonne' }).click();
  await expect(dialog(page)).toContainText('Un bloc lit cette colonne.');
  await expectAccessible(page);
  await dialog(page).getByRole('button', { name: 'Remplacer et supprimer' }).click();
  await expect(dialog(page).getByRole('columnheader', { name: 'Visites' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Fermer' }).click();
  await expect(blocks(page).first()).toContainText('1\u202f000');
  await page.keyboard.press('Control+z');
  await expect(blocks(page).first()).toContainText('1\u202f234,5');
  // The table stays without its last block, and the dialog offers to delete it.
  await page.keyboard.press('Control+z');
  await expect(blocks(page)).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(blocks(page)).toHaveCount(2);
  await page.locator('[data-frame]').first().click();
  await page.keyboard.press('Delete');
  await expect(blocks(page)).toHaveCount(1);
  await start(page);
  await dialog(page).getByRole('button', { name: 'Supprimer Visites' }).click();
  await saved(page, service).toBe(0);
});

test('the largest table is read from a workbook, saved and found again', async ({ page, service }) => {
  await open(page);
  await start(page);
  // 500 rows, and the names above them.
  const rows = Array.from({ length: 501 }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => (r === 0 ? `C${c + 1}` : c === 0 ? `Zone ${r}` : r * c)),
  );
  const csv = rows.map((row) => row.join(';')).join('\n');
  await dialog(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'zones.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await describe(page, 'Zones');
  await expect(dialog(page).getByRole('listitem')).toHaveCount(0);
  // Only the rows in sight are there.
  expect(await dialog(page).getByRole('row').count()).toBeLessThan(20);
  await cell(page, 1, 1).click();
  await page.keyboard.press('Control+ArrowDown');
  await expect(cell(page, 500, 1)).toBeFocused();
  await expect(cell(page, 500, 1)).toHaveText('Zone 500');
  await add(page).click();
  await saved(page, service).toBe(1);
  expect(savedIn(service).tables[0]?.rows).toEqual(rows.slice(1));
  await page.reload();
  // Twenty columns do not fit on the page, which says so; every cell is still there.
  await expect(blocks(page).first()).toContainText('Zones');
  await page.locator('[data-frame]').first().click();
  await button(page, 'Modifier le tableau').click();
  await cell(page, 1, 1).click();
  await page.keyboard.press('Control+End');
  await expect(cell(page, 500, 20)).toHaveText(`${500 * 19}`);
});

test('a workbook without its header, and a text that is too long', async ({ page, service }) => {
  await open(page);
  await start(page);
  const file = zip(
    workbook({
      sheets: {
        Feuille: '<row r="1"><c r="A1" t="inlineStr"><is><t>Nord</t></is></c><c r="B1"><v>3</v></c></row>',
      },
    }),
  );
  await dialog(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'classeur.xlsx', mimeType: '', buffer: Buffer.from(file) });
  await expect(cell(page, 1, 2)).toHaveText('3');
  await dialog(page).getByRole('button', { name: 'Choisir un autre fichier' }).click();
  // Percentages beside a text stay as they were, and what cannot be told apart is said.
  const text = (value: string) => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
  const shares = zip(
    workbook({
      styles: `<numFmts><numFmt numFmtId="200" formatCode="0# ##"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="200"/></cellXfs>`,
      sheets: {
        Parts: `<row>${text('Part')}${text('Code')}</row><row><c s="1"><v>0.12</v></c><c s="2"><v>612</v></c></row><row>${text('n.d.')}${text('aucun')}</row>`,
      },
    }),
  );
  await dialog(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'parts.xlsx', mimeType: '', buffer: Buffer.from(shares) });
  await expect(cell(page, 1, 1)).toHaveText('12 %');
  await expect(cell(page, 2, 1)).toHaveText('n.d.');
  await expect(dialog(page).getByText('peuvent se lire de deux façons : Code.')).toBeVisible();
  // More columns than a table can have.
  await cell(page, 1, 1).click();
  await paste(page, Array.from({ length: 25 }, (_, c) => `${c + 1}`).join('\t'));
  await expect(cell(page, 1, 20)).toHaveText('20');
  await expect(said(page, 'Ce qui dépasse 500 lignes ou 20 colonnes n’a pas été collé.')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Choisir un autre fichier' }).click();
  await button(page, 'Abandonner').click();
  await paste(page, `Nom\tTexte\n${Array.from({ length: 500 }, () => `a\t${'é'.repeat(499)}`).join('\n')}`);
  await describe(page, 'Premier');
  await add(page).click();
  await saved(page, service).toBe(1);
  // 250,000 characters are there: 50,001 more are too many.
  await start(page);
  const more = (last: number) =>
    `Nom\tTexte\n${Array.from({ length: 100 }, (_, i) => `a\t${'€'.repeat(i === 0 ? last : 499)}`).join('\n')}`;
  await paste(page, more(500));
  await describe(page, 'Second');
  await expect(dialog(page)).toContainText('Ce tableau contient trop de texte. Retirez des colonnes');
  await expect(add(page)).toBeDisabled();
  await dialog(page).getByRole('button', { name: 'Choisir un autre fichier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Abandonner' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Choisir un fichier' })).toBeVisible();
  await paste(page, more(499));
  await describe(page, 'Second');
  await expect(dialog(page)).toContainText('100\u202f%');
  await add(page).click();
  await saved(page, service).toBe(2);
});

test('what the editor shows of a table is what is exported', async ({ page }) => {
  await open(page);
  await fill(page);
  const requests: ExportRequest[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await button(page, 'Exporter…').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  const request = exportRequestSchema.parse(requests[0]);
  const drawn = () =>
    blocks(page)
      .locator('svg')
      .evaluateAll((all) => {
        // The service gives the attributes in another order, which draws the same.
        const written = (one: Element): string =>
          `<${one.tagName} ${[...one.attributes].map(({ name, value }) => `${name}="${value}"`).sort()}>${
            one.children.length > 0 ? [...one.children].map(written).join('') : one.textContent
          }`;
        return all.map(written);
      });
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click();
  const shown = await drawn();
  expect(shown.join('')).toContain('=1+1');
  await page.goto('/render');
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(async (document) => {
    window.mapstudioRender?.(document);
    await window.mapstudioReady;
  }, request.document);
  expect(await drawn()).toEqual(shown);
  if (SHOTS) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(`${SHOTS}/request-table.json`, JSON.stringify(request));
  }
});
