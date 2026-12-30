import { readFile } from 'node:fs/promises';
import { apiErrorCodeSchema, exportRequestSchema } from '@mapstudio/core';
import type { Page, Request, Route } from '@playwright/test';
import { blockOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { refusalTexts } from '../src/texts/refusals.ts';
import { texts } from '../src/texts.ts';
import { expect, expectAccessible, listbox, test } from './fixtures.ts';
import type { Kit } from './pages/export.tsx';

const ROUTE = '**/api/definitions/*/exports';
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exporter la page' });
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const said = (page: Page) => dialog(page).getByRole('status');
const set = (page: Page, changes: Parameters<Kit['set']>[0]) =>
  page.evaluate((changes) => (window as unknown as { kit: Kit }).kit.set(changes), changes);
const edit = (page: Page) => page.evaluate(() => (window as unknown as { kit: Kit }).kit.edit());
const problem = (kind: string, detail = '', block = 'repairs') =>
  ({ block, kind, detail }) as NonNullable<Parameters<Kit['set']>[0]['problems']>[number];

const TYPES = {
  pdf: 'application/pdf',
  'pdf-accessible': 'application/pdf',
  'pdf-printer': 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
};
const give = (route: Route, body = '%PDF-1.7', headers = {}) => {
  const { output } = route.request().postDataJSON() as { output: keyof typeof TYPES };
  return route.fulfill({ contentType: TYPES[output], body, headers });
};
/** A service that answers when the test says so. */
async function holding(page: Page) {
  const routes: Route[] = [];
  await page.route(ROUTE, (route) => {
    routes.push(route);
  });
  return routes;
}
/** Every file that the page gives, and every address that it makes and releases. */
async function watchFiles(page: Page) {
  const files: string[] = [];
  page.on('download', (download) => files.push(download.suggestedFilename()));
  await page.evaluate(() => {
    const open = new Set<string>();
    const { createObjectURL, revokeObjectURL } = URL;
    Object.assign(window, { open });
    URL.createObjectURL = (file: Blob) => {
      const url = createObjectURL.call(URL, file);
      open.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      open.delete(url);
      revokeObjectURL.call(URL, url);
    };
  });
  return files;
}
const openAddresses = (page: Page) =>
  page.evaluate(() => (window as unknown as { open: Set<string> }).open.size);
async function choose(page: Page, name: RegExp) {
  await dialog(page)
    .getByRole('combobox', { name: /Fichier/ })
    .click();
  await listbox(page).getByRole('option', { name }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/pages/export.html');
  await page.getByRole('button', { name: 'Exporter…' }).press('Enter');
  await expect(dialog(page)).toBeVisible();
});

test.describe('the file', () => {
  test('is made from the settled page, with the last saved revision, and saved under its title', async ({
    page,
  }) => {
    const files = await watchFiles(page);
    await page.route(ROUTE, (route) => give(route));
    const [download, request] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForRequest(ROUTE),
      button(page, 'Exporter').click(),
    ]);
    const body = request.postDataJSON();
    expect(exportRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ output: 'pdf', document: { metadata: { author: 'demo', revision: 7 } } });
    expect(download.suggestedFilename()).toBe('Bilan ateliers 2025.pdf');
    expect(await readFile(await download.path(), 'utf8')).toBe('%PDF-1.7');
    await expect(said(page)).toHaveText('Le téléchargement de « Bilan ateliers 2025.pdf » a commencé.');
    expect(files).toHaveLength(1);
    await expect.poll(() => openAddresses(page)).toBe(0);
  });
  test('is one of the five that the service makes', async ({ page }) => {
    const files = await watchFiles(page);
    await page.route(ROUTE, (route) => give(route));
    await dialog(page)
      .getByRole('combobox', { name: /Fichier/ })
      .click();
    await expect(listbox(page).getByRole('option')).toHaveText([
      ...[/^PDF, pour/, /^PDF accessible/, /^PDF pour un imprimeur/, /^PNG/, /^SVG/],
    ]);
    await listbox(page).getByRole('option', { name: /^PNG/ }).click();
    await button(page, 'Exporter').click();
    await expect.poll(() => files).toEqual(['Bilan ateliers 2025.png']);
    await choose(page, /^SVG/);
    await button(page, 'Exporter').click();
    await expect.poll(() => files).toEqual(['Bilan ateliers 2025.png', 'Bilan ateliers 2025.svg']);
  });
  test('for a printer, is to be approved by the printer, and says what changed', async ({ page }) => {
    const note = dialog(page).getByText('à faire valider par l’imprimeur');
    await expect(note).toBeHidden();
    await choose(page, /^PDF pour un imprimeur/);
    await expect(note).toBeVisible();
    // The checks are partial.
    await expect(dialog(page)).not.toContainText(/conforme|PDF\/X/);
    let warnings = 'gradient-rasterized,transparency-shift,hidden-content';
    await page.route(ROUTE, (route) => give(route, '%PDF-1.7', { 'x-export-warnings': warnings }));
    await button(page, 'Exporter').click();
    await expect(said(page)).toHaveText(
      /« Bilan ateliers 2025\.pdf » a commencé\. .*dégradé.*image.* .*transparence.*couleurs.*noir.*plusieurs encres.* .*calques masqués.*texte invisible.*Retirez-les/,
    );
    await expectAccessible(page);
    await page.screenshot({ path: test.info().outputPath('dialog.png') });
    warnings = '';
    await button(page, 'Exporter').click();
    await expect(said(page)).toHaveText('Le téléchargement de « Bilan ateliers 2025.pdf » a commencé.');
  });
});

test.describe('several pages', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => (window as unknown as { kit: Kit }).kit.split());
    await set(page, { page: 1 });
  });
  test('are all in a PDF, and a picture is that of the page shown', async ({ page }) => {
    const files = await watchFiles(page);
    await page.route(ROUTE, (route) => give(route));
    const titles = async () => {
      const [request] = await Promise.all([page.waitForRequest(ROUTE), button(page, 'Exporter').click()]);
      const body = request.postDataJSON();
      expect(exportRequestSchema.safeParse(body).success).toBe(true);
      return body.document.pages.map(({ title }: { title: string }) => title);
    };
    expect(await titles()).toEqual(['Page 1', 'Page 2']);
    await expect(said(page)).toHaveText('Le téléchargement de « Bilan ateliers 2025.pdf » a commencé.');
    const note = dialog(page).getByText('Ce fichier contient seulement la page 2');
    await expect(note).toBeHidden();
    await choose(page, /^PNG/);
    await expect(note).toBeVisible();
    await expectAccessible(page);
    expect(await titles()).toEqual(['Page 2']);
    await expect.poll(() => files).toEqual(['Bilan ateliers 2025.pdf', 'Bilan ateliers 2025-page-2.png']);
  });
  test('tell where each problem is, and lead there', async ({ page }) => {
    // As a composition of several pages tells them.
    const problems = [
      { ...problem('too-long'), page: 1 },
      { ...problem('too-long', '', 'visits'), page: 2 },
    ];
    await set(page, { problems });
    const stops = dialog(page).getByRole('list', { name: 'À corriger avant l’export' });
    await expect(stops.getByRole('listitem')).toHaveText([
      /^Page 1\. Bloc Réparations : le texte est trop long/,
      /^Page 2\. Bloc Visites : le texte est trop long/,
    ]);
    await stops.getByRole('button', { name: 'Sélectionner le bloc Visites' }).click();
    expect(await page.evaluate(() => (window as unknown as { kit: Kit }).kit.selected)).toEqual(['visits']);
    await choose(page, /^SVG/);
    await expect(stops.getByRole('listitem')).toHaveCount(1);
  });
});

test.describe('a page that is not ready', () => {
  for (const kind of ['loading', 'error'])
    test(`is not exported: ${kind}`, async ({ page }) => {
      const routes = await holding(page);
      await set(page, { problems: [problem(kind, 'Le serveur de données ne répond pas.')] });
      await expect(dialog(page).getByRole('heading', { name: 'À corriger avant l’export' })).toBeVisible();
      await expect(dialog(page).getByRole('listitem')).toHaveText(/^Bloc Réparations : /);
      await button(page, 'Exporter').click();
      await expect(said(page)).toHaveText(/^Export non lancé/);
      expect(routes).toEqual([]);
      await set(page, { problems: [] });
      await expect(dialog(page).getByRole('listitem')).toHaveCount(0);
      await button(page, 'Exporter').click();
      await expect.poll(() => routes.length).toBe(1);
    });
  test('is judged on what is sent, not on what was shown when the button was pressed', async ({ page }) => {
    const routes = await holding(page);
    await set(page, { settled: [problem('too-long')] });
    await button(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Export non lancé/);
    expect(routes).toEqual([]);
  });
  test('is no longer refused once nothing stops it', async ({ page }) => {
    await set(page, { problems: [problem('too-long'), problem('loading')] });
    await button(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Export non lancé/);
    await set(page, { problems: [problem('too-long'), problem('no-data')] });
    await expect(said(page)).toHaveText(/^Export non lancé/);
    await set(page, { problems: [problem('no-data')] });
    await expect(said(page)).toHaveText('');
  });
  test('gives the focus to its title when the problem that had it is gone', async ({ page }) => {
    const title = dialog(page).getByRole('heading', { name: 'Exporter la page' });
    const show = (name: string) => button(page, `Sélectionner le bloc ${name}`);
    const [first, second, note] = [
      problem('too-long'),
      problem('too-long', '', 'visits'),
      problem('no-data', '', 'visits'),
    ];
    await set(page, { problems: [first, second] });
    // The one that stays keeps it, wherever it goes in the list.
    await show('Visites').focus();
    await set(page, { problems: [second] });
    await expect(show('Visites')).toBeFocused();
    await set(page, { problems: [first, second] });
    await expect(show('Visites')).toBeFocused();
    await show('Réparations').focus();
    await set(page, { problems: [second] });
    await expect(title).toBeFocused();
    // The last one goes with its whole list.
    await show('Visites').focus();
    await set(page, { problems: [note] });
    await expect(title).toBeFocused();
    // Two that are the same: one of them goes.
    await set(page, { problems: [note, note] });
    await show('Visites').last().focus();
    await set(page, { problems: [note] });
    await expect(title).toBeFocused();
    // Nothing is taken from the person who works elsewhere.
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.focus();
    await set(page, { problems: [] });
    await expect(field).toBeFocused();
  });
  test('gives the advice that fits the cause', async ({ page }) => {
    await set(page, {
      problems: [
        problem('missing-source'),
        problem('chart', 'no-comparison'),
        problem('error', texts.data.unknownIndicator),
        problem('error', texts.data.errors.token),
        problem('error', refusalTexts.refusals['unknown-entity']),
        { ...problem('error', refusalTexts.refusals['no-date-field']), isLasting: true },
        problem('partial', 'L’indicateur « A » n’est pas affiché.'),
        { ...problem('partial', 'L’indicateur « A » n’est pas affiché.'), isLasting: true },
        problem('too-long', '', 'gone'),
      ],
    });
    await expect(dialog(page).getByRole('listitem')).toHaveText([
      /^Bloc Réparations : aucune source n’est citée sur la page\. Ajoutez les sources\./,
      /^Bloc Réparations : il faut une comparaison\. Ajoutez/,
      /^Bloc Réparations : Cet indicateur n’est plus disponible\. Choisissez-en un autre/,
      /^Bloc Réparations : Votre session ne permet plus de lire ces données\. Reconnectez-vous/,
      /territoire est introuvable.* Choisissez un autre territoire, ou retirez le bloc\./,
      /ni comparaison\. Changez les réglages du bloc, ou retirez-le\./,
      /n’est pas affiché\. Réessayez, ou changez les réglages du bloc\./,
      /n’est pas affiché\. Changez les réglages du bloc\./,
      // Never the identifier of a block, even of one that is not on the page.
      /^Bloc sans nom : le texte est trop long/,
    ]);
  });
  test('tells each problem, its block and what to do, and shows the block', async ({ page }) => {
    const blocking = [
      problem('too-long'),
      problem('unplaced'),
      problem('missing-glyph', '漢'),
      problem('chart', 'all-masked'),
      problem('loading'),
      problem('error', 'Le serveur de données ne répond pas.'),
      problem('missing-source', 'Atelier'),
      problem('missing-map'),
      problem('map-overlap'),
    ];
    const warnings = [problem('no-data', '', 'visits'), problem('missing-alt', '', 'visits')];
    await set(page, { problems: [...blocking, ...warnings] });
    const [stops, notes] = [
      dialog(page).getByRole('list', { name: 'À corriger avant l’export' }),
      dialog(page).getByRole('list', { name: 'À savoir' }),
    ];
    await expect(stops.getByRole('listitem')).toHaveText([
      /^Bloc Réparations : le texte est trop long.* Raccourcissez/,
      /^Bloc Réparations : .*pas de place.* Déplacez/,
      /^Bloc Réparations : .*« 漢 ».* Remplacez/,
      /^Bloc Réparations : des valeurs sont protégées\. Choisissez/,
      /^Bloc Réparations : .*arrivent.* Attendez/,
      /^Bloc Réparations : Le serveur de données ne répond pas\. Réessayez/,
      /^Bloc Réparations : .*« Atelier ».* Ajoutez/,
      /^Bloc Réparations : .*carte.* Retirez/,
      /^Bloc Réparations : .*sur une carte et sous une autre.* Déplacez/,
    ]);
    await expect(notes.getByRole('listitem')).toHaveText([
      /^Bloc Visites : aucune donnée.* Vérifiez/,
      /^Bloc Visites : .*texte alternatif.* Ajoutez/,
    ]);
    await expectAccessible(page);
    await notes.getByRole('button', { name: 'Sélectionner le bloc Visites' }).first().click();
    expect(await page.evaluate(() => (window as unknown as { kit: Kit }).kit.selected)).toEqual(['visits']);
  });
  test('is exported with its warnings', async ({ page }) => {
    const files = await watchFiles(page);
    await page.route(ROUTE, (route) => give(route));
    await set(page, { problems: [problem('missing-alt')] });
    await button(page, 'Exporter').click();
    await expect.poll(() => files.length).toBe(1);
  });
  test('says that changes wait to be saved', async ({ page }) => {
    const text = dialog(page).getByText(/pas encore enregistrées/);
    await expect(text).toBeHidden();
    await set(page, { isSaved: false });
    await expect(text).toBeVisible();
  });
  test('is told of what the ear would miss, for the accessible PDF only', async ({ page }) => {
    const files = await watchFiles(page);
    const routes = await holding(page);
    const promise = dialog(page).getByText(
      'Contrôlé automatiquement. Cela ne remplace pas un essai avec un lecteur d’écran.',
    );
    const stops = dialog(page).getByRole('listitem');
    await expect(promise).toBeHidden();
    await choose(page, /^PDF accessible/);
    await expect(promise).toBeVisible();
    // Of the page, not of a block: there is none to select.
    await expect(stops).toHaveText([/^La page n’a rien à lire.* Ajoutez un titre/]);
    await expect(stops.getByRole('button')).toHaveCount(0);
    await button(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Export non lancé/);
    expect(routes).toEqual([]);

    const at = (id: string, y: number, tag: 'h1' | 'h2' = 'h2') =>
      blockOf(textOf(paragraphOf({ tag })), { id, rect: { x: 10, y, width: 100, height: 50 } });
    const blank = lineOf({ runs: [{ text: ' ' }] });
    const visits = blockOf(textOf(paragraphOf({ tag: 'h1' }), paragraphOf({ tag: 'h2', lines: [blank] })));
    const svg = { tag: 'svg' as const, attributes: {}, children: [] };
    const drawingRect = { x: 0, y: 0, width: 100, height: 50 };
    const empty = blockOf(
      { kind: 'drawing', caption: [], drawing: svg, drawingRect },
      { id: 'visits', alt: 'Visites' },
    );
    const lost = blockOf({ kind: 'shape', shape: 'rectangle', fill: '#112233' }, { alt: 'Cadre' });
    const away = { ...lost, id: 'visits', rect: { ...lost.rect, x: 300 } };
    await set(page, { blocks: [at('repairs', 296), { ...visits, id: 'visits' }, empty, away] });
    await expect(stops).toHaveText([
      /^Bloc Réparations : son texte est en tout ou partie hors de la feuille\. Déplacez/,
      /^Bloc Réparations : .*avant le titre principal.* Déplacez/,
      /^Bloc Visites : .*titre.*espaces.* Écrivez/,
      /^Bloc Visites : .*vide.* retirez/,
      /^Bloc Visites : il est hors de la feuille\. Déplacez/,
    ]);
    await expectAccessible(page);
    await choose(page, /^PNG/);
    await expect(stops).toHaveCount(0);
    await expect(promise).toBeHidden();

    await choose(page, /^PDF accessible/);
    await set(page, { blocks: [at('repairs', 20)] });
    await expect(stops).toHaveText([/^La page n’a pas de titre principal.* Insérez/]);
    await expect(stops.getByRole('button')).toHaveCount(0);
    await set(page, { blocks: [at('repairs', 20, 'h1')] });
    await button(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    await give(routes[0] as Route);
    await expect.poll(() => files).toEqual(['Bilan ateliers 2025.pdf']);
  });
  test('that could not be composed gives no file', async ({ page }) => {
    const routes = await holding(page);
    await set(page, { fails: true });
    await button(page, 'Exporter').click();
    await expect(dialog(page).getByRole('alert')).toHaveText(/Rechargez/);
    expect(routes).toEqual([]);
  });
});

test.describe('an export on its way', () => {
  test('gives the last revision saved once the page is settled', async ({ page }) => {
    const routes = await holding(page);
    await set(page, { delay: 300 });
    await button(page, 'Exporter').click();
    await set(page, { revision: 8 });
    await expect.poll(() => routes.length).toBe(1);
    expect(routes[0]?.request().postDataJSON()).toMatchObject({ document: { metadata: { revision: 8 } } });
  });
  test('says when the page has changed since it was sent, and only then', async ({ page }) => {
    const routes = await holding(page);
    // Before it is settled: this change is in the file.
    await set(page, { delay: 300 });
    await button(page, 'Exporter').click();
    await edit(page);
    await expect.poll(() => routes.length).toBe(1);
    await give(routes[0] as Route);
    await expect(said(page)).toHaveText('Le téléchargement de « Bilan ateliers 2025.pdf » a commencé.');
    await button(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(2);
    await expect(said(page)).toHaveText(/à partir de maintenant ne seront pas dans le fichier/);
    await edit(page);
    await give(routes[1] as Route);
    await expect(said(page)).toHaveText(/\.pdf » a commencé\. La page a changé depuis/);
  });
  test('is sent once, whatever is pressed, and lets the person work', async ({ page }) => {
    const routes = await holding(page);
    await button(page, 'Exporter').press('Enter');
    await page.keyboard.press('Enter');
    await expect(button(page, 'Exporter')).toBeFocused();
    await expect.poll(() => routes.length).toBe(1);
    await page.keyboard.press('Enter');
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.fill('Autre');
    await expect(field).toHaveValue('Autre');
    await expect(dialog(page)).toBeVisible();
    expect(routes).toHaveLength(1);
  });
  test('shows the time, and speaks only when it starts and when it ends', async ({ page }) => {
    const routes = await holding(page);
    await said(page).evaluate((region) => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      new MutationObserver(() => {
        if (region.textContent) heard.push(region.textContent);
      }).observe(region, { childList: true, characterData: true, subtree: true });
    });
    await button(page, 'Exporter').click();
    await expect(dialog(page).getByText('Temps écoulé : 2 s')).toBeVisible();
    await expectAccessible(page);
    await give(routes[0] as Route);
    await expect(said(page)).toHaveText(/a commencé/);
    await expect(dialog(page).getByText(/Temps écoulé/)).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([
      'Export en cours. Les changements faits à partir de maintenant ne seront pas dans le fichier.',
      'Le téléchargement de « Bilan ateliers 2025.pdf » a commencé.',
    ]);
  });
  for (const [way, stop] of [
    ['cancelled', (page: Page) => button(page, 'Annuler l’export').press('Enter')],
    ['closed', (page: Page) => button(page, 'Exporter').press('Escape')],
  ] as const)
    test(`${way}: the request stops, and a late answer gives nothing`, async ({ page }) => {
      const files = await watchFiles(page);
      const routes = await holding(page);
      const failed: Request[] = [];
      page.on('requestfailed', (request) => failed.push(request));
      await button(page, 'Exporter').click();
      await expect.poll(() => routes.length).toBe(1);
      await stop(page);
      await expect.poll(() => failed.length).toBe(1);
      if (way === 'closed') await expect(dialog(page)).toBeHidden();
      else {
        await expect(said(page)).toHaveText('Export annulé.');
        await expect(button(page, 'Fermer')).toBeFocused();
      }
      await give(routes[0] as Route).catch(() => {});
      // A second export, whole: the first one would have come before.
      if (way === 'closed') await page.getByRole('button', { name: 'Exporter…' }).click();
      await choose(page, /^PNG/);
      await button(page, 'Exporter').click();
      await expect.poll(() => routes.length).toBe(2);
      await give(routes[1] as Route);
      await expect(said(page)).toHaveText(/\.png » a commencé/);
      await expect.poll(() => files).toEqual(['Bilan ateliers 2025.png']);
    });
  test('cancelled before the page is settled is never sent', async ({ page }) => {
    const routes = await holding(page);
    await set(page, { delay: 300 });
    await button(page, 'Exporter').click();
    await button(page, 'Annuler l’export').click();
    // Well after the page is settled: nothing takes the place of what was said.
    await page.waitForTimeout(500);
    await expect(said(page)).toHaveText('Export annulé.');
    await expect(dialog(page).getByRole('alert')).toBeHidden();
    expect(routes).toEqual([]);
    await set(page, { delay: 600 });
    await button(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
  });
});

test.describe('a failure', () => {
  // What the person has to do, for each code of the service.
  const NEXT: Record<string, RegExp> = {
    invalid: /Rechargez.*retirez des blocs/,
    unauthenticated: /session a expiré\. Reconnectez-vous/,
    forbidden: /Demandez-le/,
    'not-found': /n’existe plus/,
    conflict: /Rechargez/,
    locked: /Reprenez/,
    // Another try would give the same file.
    'too-large': /^(?!.*[Rr]éessayez).*fichier est trop lourd.* Retirez/,
    quota: /une minute/,
    unavailable: /Réessayez dans un instant/,
    unreadable: /Signalez-la/,
    'export-quota': /Revenez demain/,
    'assistant-quota': /Revenez demain/,
    'asset-quota': /place permise.* Prévenez la personne/,
    'asset-count': /200 images.* Prévenez la personne/,
    busy: /Réessayez dans quelques secondes/,
    'export-timeout': /Retirez des blocs/,
    unsupported: /Choisissez un autre/,
    'map-refused': /cartes.* trop lourdes.* Simplifiez/,
    'in-use': /sert encore ailleurs\. Rechargez/,
    'no-source-access': /Vous ne pouvez pas ouvrir ce fichier.* Demandez-le à la personne/,
    'storage-quota': /fichiers gardés.* Prévenez la personne/,
    'series-quota': /séries permises.* Revenez demain/,
    'job-running': /Attendez sa fin ou annulez-le/,
    'jobs-off': /Demandez-les à la personne/,
    'style-refused': /gestionnaire.* Changez son style ou retirez-la/,
  };
  test('says what to do next, for every code', async ({ page }) => {
    expect(Object.keys(NEXT).sort()).toEqual([...apiErrorCodeSchema.options].sort());
    const files = await watchFiles(page);
    let error = '';
    await page.route(ROUTE, (route) => route.fulfill({ status: 503, json: { error } }));
    for (const [code, text] of Object.entries(NEXT)) {
      error = code;
      await button(page, 'Exporter').click();
      await expect(dialog(page).getByRole('alert')).toHaveText(text);
      await expect(said(page)).toHaveText('');
      await expect(button(page, 'Fermer')).toBeVisible();
    }
    await expectAccessible(page);
    expect(files).toEqual([]);
  });
  test('of a map names its block, says what to do, and shows it', async ({ page }) => {
    let block = 'visits';
    await page.route(ROUTE, (route) => route.fulfill({ status: 422, json: { error: 'map-refused', block } }));
    const alert = dialog(page).getByRole('alert');
    await button(page, 'Exporter').click();
    await expect(alert).toHaveText(/^Bloc Visites : la carte .*ouvrez-la de nouveau.* simplifiez-la/);
    await expectAccessible(page);
    await alert.getByRole('button', { name: 'Sélectionner le bloc Visites' }).click();
    expect(await page.evaluate(() => (window as unknown as { kit: Kit }).kit.selected)).toEqual(['visits']);
    // Taken off the page meanwhile: never its identifier.
    block = 'gone';
    await button(page, 'Exporter').click();
    await expect(alert).toHaveText(/^Bloc sans nom : la carte /);
  });
  test('of a layer names the block of the map, and says why', async ({ page }) => {
    let kind = '';
    await page.route(ROUTE, (route) =>
      route.fulfill({
        status: 422,
        json: { error: 'style-refused', block: 'visits', path: '/webmap', kind },
      }),
    );
    for (const [reason, text] of [
      ['protected', /^Bloc Visites : la carte .*gestionnaire.*Changez son style ou retirez-la/],
      ['map-not-seen', /^Bloc Visites : le Portal .*Réessayez/],
      ['map-too-large', /^Bloc Visites : .*trop grande.*retirez-en des couches/],
      ['too-many-maps', /^Bloc Visites : .*plus de quatre cartes\. Retirez/],
    ] as const) {
      kind = reason;
      await button(page, 'Exporter').click();
      await expect(dialog(page).getByRole('alert')).toHaveText(text);
    }
  });
  test('of the maps together names none, and has nothing to select', async ({ page }) => {
    await page.route(ROUTE, (route) => route.fulfill({ status: 422, json: { error: 'map-refused' } }));
    await button(page, 'Exporter').click();
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toHaveText(/^Les cartes de la page sont trop lourdes/);
    await expect(alert.getByRole('button')).toHaveCount(0);
  });
  test('of the PDF for a printer says what to change, or what to do instead', async ({ page }) => {
    await choose(page, /^PDF pour un imprimeur/);
    let answer: object = { status: 422, json: { error: 'map-refused', block: 'visits' } };
    await page.route(ROUTE, (route) => route.fulfill(answer));
    const alert = dialog(page).getByRole('alert');
    for (const [next, text] of [
      [answer, /^Bloc Visites : la carte .*dégradés.*lignes.*transparences.*tons directs.*couches/],
      [{ status: 422, json: { error: 'map-refused' } }, /^Les cartes .*dégradés.*retirez-en une/],
      [
        { status: 422, json: { error: 'map-refused', block: 'visits', kind: 'too-long' } },
        /^Bloc Visites : la carte dessine trop d’objets/,
      ],
      [
        { status: 422, json: { error: 'map-refused', kind: 'too-long' } },
        /^Une page dessine trop d’objets.*« PDF, pour imprimer et partager »/,
      ],
      [{ status: 503, json: { error: 'unavailable' } }, /Réessayez.*« PDF, pour imprimer et partager »/],
    ] as const) {
      answer = next;
      await button(page, 'Exporter').click();
      await expect(alert).toHaveText(text);
    }
    await expectAccessible(page);
  });
  test('of the network says so, and the next export clears it', async ({ page }) => {
    await page.route(ROUTE, (route) => route.abort());
    await button(page, 'Exporter').click();
    await expect(dialog(page).getByRole('alert')).toHaveText(/Portal.* à temps.* connexion/);
    await page.unroute(ROUTE);
    const routes = await holding(page);
    await button(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    await expect(dialog(page).getByRole('alert')).toBeHidden();
  });
});

test.describe('the dialog', () => {
  test('is accessible, closed list and open list', async ({ page }) => {
    await expectAccessible(page);
    await dialog(page)
      .getByRole('combobox', { name: /Fichier/ })
      .click();
    await expect(listbox(page)).toBeVisible();
    await expectAccessible(page);
    // Of the list only.
    await page.keyboard.press('Escape');
    await expect(listbox(page)).toBeHidden();
    await expect(dialog(page)).toBeVisible();
  });
  test('takes the focus, lets it go, and gives it back', async ({ page }) => {
    await expect(dialog(page).getByRole('heading', { name: 'Exporter la page' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog(page).getByRole('combobox', { name: /Fichier/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(page, 'Fermer')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(page, 'Exporter')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Exporter…' })).toBeFocused();
  });
  test('leaves the focus where the person works', async ({ page }) => {
    const field = page.getByRole('textbox', { name: 'Titre' });
    await field.focus();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeVisible();
    // Closed by something else than its own buttons.
    await page.evaluate(() => (window as unknown as { kit: Kit }).kit.close());
    await expect(dialog(page)).toBeHidden();
    await expect(field).toBeFocused();
  });
  test('offers targets of 24 px or more, and moves nothing', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const routes = await holding(page);
    await set(page, { problems: [problem('no-data')] });
    await button(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    const targets = [
      ...(await dialog(page).getByRole('button').all()),
      ...(await dialog(page).getByRole('combobox').all()),
    ];
    expect(targets).toHaveLength(4);
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(24);
      expect(box?.height).toBeGreaterThanOrEqual(24);
      // One line: beside a long text, a button was cut into three.
      expect(box?.height).toBeLessThan(40);
      expect(await target.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    }
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
  test('fits a narrow and low window, and scrolls what does not', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await set(page, { problems: Array.from({ length: 12 }, () => problem('missing-alt')) });
    const box = await dialog(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(256);
    expect(await dialog(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await button(page, 'Exporter').scrollIntoViewIfNeeded();
    await expect(button(page, 'Exporter')).toBeInViewport();
  });
});
