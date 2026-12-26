import { type Definition, type ExportRequest, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, repairsIn, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { addSources, dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Jobs, running, simulateJobs } from './jobs.ts';
import { signIn } from './portal.ts';
import { type FakeSeries, madeId, ready, SERIES, simulateSeries, waiting } from './series.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const BOARD = `/s/${SERIES}`;
function model(title = 'Vélos', pages = 1): Definition {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: title };
  definition.parameters.period = { kind: 'year', year: 2024 };
  const rect = { x: 15, y: 15, width: 80, height: 60 };
  const placement = { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 0 } as const;
  pageOf(definition).blocks.push({ ...dataBlock('kpi', 'total', LOCATED), placement });
  addSources(definition, 'sources');
  for (let i = 2; i <= pages; i++)
    definition.pages.push({ ...pageOf(definition), id: `page-${i}`, blocks: [] });
  return definition;
}
const test = served.extend<{ jobs: Jobs; series: FakeSeries; hasJobs: boolean }>({
  hasJobs: [true, { option: true }],
  // The polling must go on.
  fixedClock: false,
  jobs: async ({ context, portal, service, hasJobs }, use) => {
    portal.indicators = [LOCATED];
    portal.settings = () => ({ jobs: hasJobs, zonings: [ZONES] });
    portal.tables = {
      [LOCATED.source.layerUrl]: repairsIn([['Z01', 10]]),
      [ZONES.source.layerUrl]: ZONE_ROWS,
    };
    service.seed(ID, model());
    await use(await simulateJobs(context, portal));
  },
  series: async ({ context, portal, jobs }, use) => use(await simulateSeries(context, portal, jobs)),
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page, name = 'Créer une série') => page.getByRole('dialog', { name });
const panel = (page: Page) => page.getByRole('region', { name: 'Travail long' });
const grid = (page: Page) => page.getByRole('grid', { name: 'Infographies de la série' });
const card = (page: Page, name: string) => grid(page).getByRole('row', { name });
const item = (page: Page) => page.getByRole('menuitem', { name: 'Créer une série…' });
async function openMenu(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeVisible();
  await button(page, 'Actions').click();
  await expect(page.getByRole('menuitem', { name: 'Versions' })).toBeVisible();
}
async function openBoard(page: Page) {
  await page.goto(BOARD);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Vélos par secteur' })).toBeVisible();
}
/** Where the keyboard goes on when what was pressed is off, or gone. */
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const agree = async (page: Page) => {
  const opening = page.context().waitForEvent('page');
  await button(page, 'Autoriser et lancer').click();
  await opening;
};

test('30 at most: one more is refused, then the person is back in the editor', async ({
  page,
  jobs,
  portal,
  service,
}) => {
  const rows = Array.from({ length: 32 }, (_, i) => {
    const code = `Z${String(i + 1).padStart(2, '0')}`;
    return { ...ZONE_ROWS[0], OBJECTID: i + 1, code, name: `Secteur ${i + 1}` };
  });
  portal.tables = { ...portal.tables, [ZONES.source.layerUrl]: rows as typeof ZONE_ROWS };
  // Up to four pages make one infographic of the series.
  service.seed(ID, model('Vélos', 2));
  await openMenu(page);
  await item(page).click();
  const boxes = dialog(page).getByRole('checkbox');
  await expect(boxes).toHaveCount(32);
  // Too many to be all chosen at first.
  await expect(dialog(page)).toContainText('0 entité choisie sur 30 au plus.');
  await expect(button(page, 'Continuer')).toBeDisabled();
  await button(page, 'Tout choisir').click();
  await expect(dialog(page).getByRole('alert')).toContainText('Choisissez 30 entités au plus');
  await expect(dialog(page)).toContainText('0 entité choisie sur 30 au plus.');
  for (let i = 0; i < 30; i++) await boxes.nth(i).check();
  await expect(dialog(page)).toContainText('30 entités choisies sur 30 au plus.');
  await expect(dialog(page).getByRole('alert')).toHaveCount(0);
  await boxes.nth(30).press('Space');
  await expect(boxes.nth(30)).not.toBeChecked();
  await expect(dialog(page).getByRole('alert')).toContainText('Choisissez 30 entités au plus');
  await expectAccessible(page);
  for (let i = 2; i < 30; i++) await boxes.nth(i).uncheck();
  await button(page, 'Continuer').click();
  await agree(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(ID));
  expect(jobs.plans).toEqual([
    {
      kind: 'series',
      definition: ID,
      revision: 1,
      level: 'zone',
      codes: [expect.any(String), expect.any(String)],
    },
  ]);
  // Its board is not there yet, then it is.
  await expect(panel(page)).toContainText('Le travail va commencer');
  await expect(page.getByRole('link', { name: 'Voir la planche' })).toHaveCount(0);
  jobs.job = { ...running, series: SERIES };
  await expect(page.getByRole('link', { name: 'Voir la planche' })).toHaveAttribute('href', BOARD);
});
test('data with a threshold: refused before any choice', async ({ page, jobs, portal }) => {
  portal.indicators = [{ ...LOCATED, disclosureThreshold: 5 }];
  await openMenu(page);
  await item(page).click();
  await expect(dialog(page).getByRole('alert')).toContainText('un seuil de protection');
  await expect(button(page, 'Continuer')).toHaveCount(0);
  await expectAccessible(page);
  expect(jobs.plans).toEqual([]);
});
test('the board fills as the pages come, and says what each one is worth', async ({ page, jobs, series }) => {
  const names = ['Ambre', 'Bleuet', 'Cobalt', 'Doré', 'Émeraude', 'Fauve'];
  series.board.items = names.map((name, i) => waiting(i + 1, name));
  jobs.job = { ...running, done: 0, total: 6, series: SERIES };
  await openBoard(page);
  await expect(page.getByText('0 sur 6 infographies faites.')).toBeVisible();
  await expect(page.getByText('Série demandée le 15 janvier 2026 à')).toBeVisible();
  await expect(card(page, 'Ambre, pas encore faite')).toBeVisible();
  // Not while a job runs: there is one at a time.
  await expect(button(page, 'Relancer Ambre')).toHaveCount(0);

  series.board.items[0] = ready(1, 'Ambre');
  jobs.job = { ...jobs.job, done: 1 };
  await expect(page.getByRole('img', { name: 'Ambre, prête à la création' })).toBeVisible();
  await expect(page.getByText('1 sur 6 infographies faites.')).toBeVisible();

  const problems = [
    { block: 'text-1', kind: 'too-long', detail: '' },
    { block: '', kind: 'other-entity', detail: '' },
  ];
  series.board.items = [
    ...[ready(1, 'Ambre'), { ...ready(2, 'Bleuet'), state: 'review' as const, problems }],
    ...[ready(3, 'Cobalt'), { ...waiting(4, 'Doré'), state: 'failed' as const, failure: 'no-data' as const }],
    ...[{ ...ready(5, 'Émeraude'), isChanged: true }, ready(6, 'Fauve')],
  ];
  jobs.end({ state: 'done', done: 6 });
  await expect(page.getByRole('img', { name: 'Bleuet, à revoir' })).toBeVisible();
  await expect(card(page, 'Bleuet')).toContainText('Le texte est trop long pour son cadre');
  await expect(card(page, 'Bleuet')).toContainText('nomme l’entité de l’infographie d’origine');
  await expect(card(page, 'Doré')).toContainText('rien sur cette entité');
  await expect(card(page, 'Doré').getByRole('checkbox')).toHaveCount(0);
  await expect(card(page, 'Émeraude')).toContainText('Modifiée depuis sa création');
  await expect(card(page, 'Ambre')).not.toContainText('Modifiée');
  await expect(button(page, 'Relancer Doré')).toBeVisible();
  await expect(grid(page).getByRole('img')).toHaveCount(5);
  await expectAccessible(page);
  await test
    .info()
    .attach('board', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/planche.png`, fullPage: true });

  await page.getByRole('checkbox', { name: 'À revoir seulement (1)' }).check();
  await expect(grid(page).getByRole('row')).toHaveCount(1);
});
test('the notice leads to the whole board', async ({ page, jobs, series }) => {
  series.board.items = [ready(1, 'Ambre'), ready(2, 'Bleuet')];
  jobs.end({ state: 'done', done: 2, total: 2, series: SERIES });
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByText('« Vélos par secteur » : la série est terminée.')).toBeVisible();
  await page.getByRole('link', { name: 'Voir la planche « Vélos par secteur »' }).click();
  await expect(page).toHaveURL(new RegExp(BOARD));
  await expect(page.getByText('2 sur 2 infographies faites.')).toBeVisible();
});
test('with the keyboard: the arrows, Space, Enter; what was opened is marked', async ({
  page,
  series,
  service,
}) => {
  series.board.items = [ready(1, 'Ambre'), ready(2, 'Bleuet'), ready(3, 'Cobalt')];
  service.seed(madeId(2), model('Vélos — Bleuet'));
  await openBoard(page);
  await card(page, 'Ambre').focus();
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'Bleuet')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByText('1 infographie choisie')).toBeVisible();
  // Its buttons come with Tab.
  await page.keyboard.press('Tab');
  await expect(card(page, 'Bleuet').locator(':focus')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(card(page, 'Bleuet')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(madeId(2)));
  // Back at once, then once the editor is there.
  await page.goBack();
  await expect(card(page, 'Bleuet')).toContainText('Déjà regardée');
  await button(page, 'Ouvrir Bleuet').click();
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeVisible();
  await page.goBack();
  await expect(card(page, 'Bleuet')).toContainText('Déjà regardée');
  await expect(card(page, 'Ambre')).not.toContainText('Déjà regardée');
});
test('a filter does not hide what is chosen in silence, and Escape does not lose it', async ({
  page,
  series,
}) => {
  series.board.items = [ready(1, 'Ambre'), { ...ready(2, 'Bleuet'), state: 'review' }];
  await openBoard(page);
  await button(page, 'Tout choisir').click();
  await page.getByRole('checkbox', { name: 'À revoir seulement (1)' }).check();
  await expect(button(page, 'Exporter la sélection, dont 1 cachée par le filtre')).toBeVisible();
  await card(page, 'Bleuet').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByText('2 infographies choisies')).toBeVisible();
});
test('a series that was stopped says why, and all that is missing is made with one agreement', async ({
  page,
  jobs,
  series,
}) => {
  const stopped = (n: number, name: string) => ({
    ...waiting(n, name),
    ...{ state: 'stopped' as const, failure: 'session' as const },
  });
  const heavy = { state: 'failed' as const, failure: 'too-many-rows' as const };
  series.board.items = [
    ...[ready(1, 'Ambre'), stopped(2, 'Bleuet'), stopped(3, 'Cobalt'), { ...waiting(4, 'Doré'), ...heavy }],
    { ...ready(5, 'Émeraude'), definition: null, hasThumbnail: false },
  ];
  await openBoard(page);
  await expect(page.getByText('Série arrêtée avant la fin : 2 pages n’ont pas été faites.')).toBeVisible();
  await expect(card(page, 'Bleuet, arrêtée avant cette page')).toBeVisible();
  // It would fail in the same way.
  await expect(button(page, 'Relancer Doré')).toHaveCount(0);
  await expect(card(page, 'Émeraude')).toContainText('dans votre corbeille');
  await expectAccessible(page);
  await button(page, 'Relancer les 2 manquantes').click();
  await agree(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(series.retried).toEqual(['all']);
  await expect(page.getByText('Série arrêtée avant la fin')).toHaveCount(0);
  await expect(button(page, 'Relancer les 2 manquantes')).toHaveCount(0);
  await expect(title(page)).toBeFocused();
  series.board.items[1] = ready(2, 'Bleuet');
  series.board.items[2] = ready(3, 'Cobalt');
  jobs.end({ state: 'done', done: 2, total: 2 });
  await expect(page.getByText('3 sur 5 infographies faites.')).toBeVisible();
});
test('a picture that comes, or does not, is told', async ({ page, series }) => {
  series.board.items = [ready(1, 'Ambre'), ready(2, 'Bleuet')];
  const held = Promise.withResolvers<void>();
  await page.route('**/api/series/*/items/*/thumbnail', async (route) => {
    if (route.request().url().includes('/items/2/')) return route.abort();
    await held.promise;
    return route.fallback();
  });
  await openBoard(page);
  await expect(card(page, 'Ambre')).toContainText('Vignette en cours de lecture');
  await expect(card(page, 'Bleuet')).toContainText('Vignette non lue');
  held.resolve();
  await expect(page.getByRole('img', { name: 'Ambre, prête à la création' })).toBeVisible();
});
test('a page that failed is made again, and comes on the board', async ({ page, jobs, series }) => {
  series.board.items = [ready(1, 'Ambre'), { ...waiting(2, 'Bleuet'), state: 'failed', failure: 'source' }];
  await openBoard(page);
  await button(page, 'Relancer Bleuet').click();
  await agree(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(series.retried).toEqual([2]);
  await expect(button(page, 'Relancer Bleuet')).toHaveCount(0);
  await expect(card(page, 'Bleuet')).toBeFocused();
  // Nothing to press for it while a job runs.
  await expect(card(page, 'Bleuet')).toContainText('Ses données n’ont pas pu être lues.');
  await expect(card(page, 'Bleuet')).not.toContainText('Relancez-la');
  series.board.items[1] = ready(2, 'Bleuet');
  jobs.end({ state: 'done', done: 1, total: 1 });
  await expect(page.getByRole('img', { name: 'Bleuet, prête à la création' })).toBeVisible();
});
test.describe('the export of what is chosen', () => {
  const NAMES = ['Ambre', 'Bleuet', 'Cobalt'];
  const seedAll = (service: FakeService, series: FakeSeries) => {
    series.board.items = NAMES.map((name, i) => ready(i + 1, name));
    for (const [i, name] of NAMES.entries()) service.seed(madeId(i + 1), model(`Vélos — ${name}`));
  };
  const all = (page: Page) => dialog(page, 'Exporter la sélection en PDF');
  test('one file after the other; those that are left today are told first', async ({
    page,
    series,
    service,
  }) => {
    seedAll(service, series);
    series.board.exportsLeft = 2;
    const asked: string[] = [];
    const sent: ExportRequest[] = [];
    await page.route('**/api/definitions/*/exports', (route) => {
      asked.push(route.request().url().split('/').at(-2) as string);
      sent.push(route.request().postDataJSON());
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
    });
    const files: string[] = [];
    page.on('download', (file) => files.push(file.suggestedFilename()));
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    await button(page, 'Exporter la sélection').click();
    await expect(all(page)).toContainText('Il vous reste 2 exports aujourd’hui.');
    await expect(all(page)).toContainText('Vous en avez choisi 3 : les 2 premières seront exportées.');
    await expectAccessible(page);
    await button(page, 'Exporter 2 fichiers').click();
    await expect(all(page)).toContainText('Terminé : 2 sur 2 fichiers faits.', { timeout: 60_000 });
    await expect(all(page).getByRole('listitem')).toHaveText([
      'Ambre : exportée',
      'Bleuet : exportée',
      'Cobalt : pas encore exportée',
    ]);
    expect(asked).toEqual([madeId(1), madeId(2)]);
    expect(sent.map(({ output, document }) => [output, document.title])).toEqual([
      ['pdf', 'Vélos — Ambre'],
      ['pdf', 'Vélos — Bleuet'],
    ]);
    await expect
      .poll(() => files)
      .toEqual(['Ambre - Vélos par secteur.pdf', 'Bleuet - Vélos par secteur.pdf']);
    await expectAccessible(page);
    // Only the one that is missing stays chosen.
    await button(page, 'Fermer').last().click();
    await expect(page.getByText('1 infographie choisie')).toBeVisible();
    await expect(card(page, 'Cobalt').getByRole('checkbox')).toBeChecked();
    await expect(button(page, 'Exporter la sélection')).toBeFocused();
  });
  test('pressed twice while it opens, it opens once; the button has the focus again', async ({
    page,
    series,
    service,
  }) => {
    seedAll(service, series);
    const held = Promise.withResolvers<void>();
    await page.route('**/ExportAll*.js', async (route) => {
      await held.promise;
      return route.fallback();
    });
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    await button(page, 'Exporter la sélection').press('Enter');
    await expect(page.getByText('Ouverture…')).toBeVisible();
    await expect(button(page, 'Exporter la sélection')).toBeFocused();
    await page.keyboard.press('Enter');
    held.resolve();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(button(page, 'Exporter 3 fichiers')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(button(page, 'Exporter la sélection')).toBeFocused();
  });
  test('one that was chosen, then deleted, does not come back chosen', async ({ page, series, service }) => {
    seedAll(service, series);
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    // Its end reads the series again.
    const look = async () => {
      await button(page, 'Exporter la sélection').click();
      await expect(all(page)).toBeVisible();
      await page.keyboard.press('Escape');
    };
    series.board.items[0] = { ...ready(1, 'Ambre'), definition: null };
    await look();
    await expect(page.getByText('2 infographies choisies')).toBeVisible();
    series.board.items[0] = { ...ready(1, 'Ambre'), definition: madeId(9) };
    await look();
    await expect(card(page, 'Ambre, prête à la création')).toBeVisible();
    await expect(card(page, 'Ambre').getByRole('checkbox')).not.toBeChecked();
    await expect(page.getByText('2 infographies choisies')).toBeVisible();
  });
  test('data that take their time are waited for', async ({ page, series, service }) => {
    seedAll(service, series);
    let count = 0;
    await page.route('**/api/definitions/*/exports', (route) => {
      count++;
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
    });
    await openBoard(page);
    await page.route(`${LOCATED.source.layerUrl}/query**`, async (route) => {
      await new Promise((done) => setTimeout(done, 3000));
      await route.fallback();
    });
    await card(page, 'Ambre').getByRole('checkbox').press('Space');
    await button(page, 'Exporter la sélection').click();
    await button(page, 'Exporter 1 fichier').click();
    await expect(all(page)).toContainText('Terminé : 1 sur 1 fichier fait.', { timeout: 60_000 });
    expect(count).toBe(1);
    // Nothing is chosen any more: the button is off.
    await button(page, 'Fermer').last().click();
    await expect(button(page, 'Exporter la sélection')).toBeDisabled();
    await expect(title(page)).toBeFocused();
  });
  test('one that fails does not hold the others; the quota stops them', async ({ page, series, service }) => {
    seedAll(service, series);
    let count = 0;
    await page.route('**/api/definitions/*/exports', (route) => {
      count++;
      const error =
        count === 1 ? { status: 503, code: 'unavailable' } : { status: 429, code: 'export-quota' };
      return route.fulfill({ status: error.status, json: { error: error.code } });
    });
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    await button(page, 'Exporter la sélection').click();
    await button(page, 'Exporter 3 fichiers').click();
    await expect(all(page)).toContainText('L’export s’est arrêté avant la fin. Terminé : 0 sur 3', {
      timeout: 60_000,
    });
    await expect(all(page).getByRole('listitem')).toHaveText([
      /^Ambre : MapStudio n’a pas pu/,
      /^Bleuet : Vous avez fait tous les exports/,
      'Cobalt : pas encore exportée',
    ]);
    expect(count).toBe(2);
    await button(page, 'Fermer').last().click();
    await expect(page.getByText('3 infographies choisies')).toBeVisible();
  });
  test('Escape does not close it, leaving asks first, and stopping tells what was done', async ({
    page,
    series,
    service,
  }) => {
    seedAll(service, series);
    let count = 0;
    const held = Promise.withResolvers<void>();
    await page.route('**/api/definitions/*/exports', async (route) => {
      if (++count > 1) await held.promise;
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }).catch(() => {});
    });
    const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    await button(page, 'Exporter la sélection').click();
    expect(await asks()).toBe(false);
    await button(page, 'Exporter 3 fichiers').click();
    await expect.poll(() => count, { timeout: 60_000 }).toBe(2);
    await page.keyboard.press('Escape');
    await expect(all(page)).toContainText('Export 2 sur 3');
    expect(await asks()).toBe(true);
    await button(page, 'Arrêter').click();
    await expect(all(page)).toContainText('L’export s’est arrêté avant la fin. Terminé : 1 sur 3');
    expect(await asks()).toBe(false);
    held.resolve();
    await button(page, 'Fermer').last().click();
    await expect(page.getByText('2 infographies choisies')).toBeVisible();
    await expect(card(page, 'Ambre').getByRole('checkbox')).not.toBeChecked();
  });
  test('none left today: nothing to start', async ({ page, series, service }) => {
    seedAll(service, series);
    series.board.exportsLeft = 0;
    await openBoard(page);
    await button(page, 'Tout choisir').click();
    await button(page, 'Exporter la sélection').click();
    await expect(all(page)).toContainText('Il ne vous reste aucun export aujourd’hui.');
    await expect(all(page).getByRole('button')).toHaveText(['Fermer']);
  });
});
test('a board that is gone says so', async ({ page, series }) => {
  await page.goto('/s/30000000-0000-4000-8000-000000000009');
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('n’existe plus, ou appartient à une autre personne');
  await expectAccessible(page);
  expect(series.pictures).toEqual([]);
});
test.describe('a service without long jobs', () => {
  test.use({ hasJobs: false });
  test('makes no series, and shows those that are there', async ({ page, jobs, series }) => {
    series.board.items = [ready(1, 'Ambre'), waiting(2, 'Bleuet')];
    await openMenu(page);
    await expect(item(page)).toHaveCount(0);
    await page.goto(BOARD);
    await expect(card(page, 'Ambre')).toBeVisible();
    await expect(button(page, 'Relancer Bleuet')).toHaveCount(0);
    expect(jobs.calls).toEqual([]);
  });
});
