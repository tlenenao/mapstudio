// The journeys of the product with the keys of the keyboard and nothing else: no pointer, no field filled at once, no
// focus given by the test. What has no way with the keyboard fails here.
// To refresh (P4) is in refresh.spec.ts, with its data.
// ponytail: the advanced panel has no journey here: it does not exist yet. To set finely (P7) is to set a chart in its
// panel, and maps-exit.spec.ts sets a map with the keyboard.
import { type Definition, entryUrl, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED, REPAIRS, repairsIn, SECTORS, ZONE_ROWS, ZONES } from '@mapstudio/data/testing';
import type { Locator, Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { test as served } from './definitions.ts';
import { expect } from './fixtures.ts';
import { simulateJobs } from './jobs.ts';
import { enter, expectSeen, faultOfFocus, isHere, reach, withOnlyKeys } from './keyboard.ts';
import { openWorkshop } from './workshop.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ onlyKeys: undefined }>({
  onlyKeys: [({ page }, use) => withOnlyKeys(page, () => use(undefined)), { auto: true }],
});

const heading = (page: Page) => page.locator('h1:not([inert] h1)');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const link = (page: Page, name: string | RegExp) => page.getByRole('link', { name });
const opened = (page: Page) => expect(button(page, 'Exporter…')).toBeVisible();
/** The page that was left is gone, with what had the focus: the title of the next one has it. */
async function arrived(page: Page): Promise<void> {
  await opened(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Éditeur' })).toBeFocused();
  await expectSeen(page);
}
async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await enter(page, button(page, 'Se connecter'));
}
/** By the palette of the commands. */
async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: 'Commandes de la page' })).toBeFocused();
  await page.keyboard.type(name);
  await expect(page.getByRole('option').first()).toHaveText(new RegExp(`^${name}`));
  await expectSeen(page);
  await page.keyboard.press('Enter');
}
function seed(service: { seed: (id: string, definition: ReturnType<typeof newDefinition>) => void }) {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Bilan' };
  const common = { mode: 'locked' as const, alt: null, type: 'text' as const, role: 'body' as const };
  definition.pages = [
    {
      ...{ id: 'page-1', grid: null },
      blocks: ['Les ateliers ouvrent', 'Les vélos repartent'].map((text, order) => ({
        ...{ ...common, id: `text-${order}`, group: null },
        placement: { mode: 'grid', slot: 'main', order, span: { cols: 6, rows: 3 } },
        text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
      })),
    },
  ];
  service.seed(ID, definition);
}

test('the guard refuses all that is not a key', async ({ page }) => {
  const body = page.locator('body');
  const handle = await page.$('body');
  const ways: Record<string, () => unknown> = {
    'mouse.move': () => page.mouse.move(0, 0),
    'touchscreen.tap': () => page.touchscreen.tap(0, 0),
    'keyboard.insertText': () => page.keyboard.insertText('a'),
    'locator.click': () => body.click(),
    'locator.clear': () => body.clear(),
    'locator.dispatchEvent': () => body.dispatchEvent('click'),
    'locator.evaluate': () => body.evaluate((element) => (element as HTMLElement).click()),
    'locator.evaluateAll': () => body.evaluateAll(([element]) => element?.focus()),
    'page.click': () => page.click('body'),
    'page.focus': () => page.focus('body'),
    'page.fill': () => page.fill('input', 'a'),
    'page.dispatchEvent': () => page.dispatchEvent('body', 'click'),
    'page.evaluate': () => page.evaluate(() => document.body.click()),
    'page.$eval': () => page.$eval('body', (element) => (element as HTMLElement).click()),
    'frame.click': () => page.mainFrame().click('body'),
    'handle.click': () => handle?.click(),
    'handle.focus': () => handle?.focus(),
    'handle.evaluate': () => handle?.evaluate((element) => (element as HTMLElement).click()),
  };
  const passed: string[] = [];
  for (const [name, go] of Object.entries(ways)) {
    const said = await Promise.resolve()
      .then(go)
      .then(() => '', String);
    if (!said.includes('only the keyboard')) passed.push(name);
  }
  expect(passed).toEqual([]);
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test('a focus that a person would not see is told', async ({ page, service }) => {
  seed(service);
  await open(page, `/e/${ID}`);
  await arrived(page);
  const style = (text: string) =>
    page.evaluate((text) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      document.adoptedStyleSheets = [sheet];
    }, text);
  const told = async (faults: Record<string, RegExp>) => {
    for (const [fault, why] of Object.entries(faults)) {
      await style(fault);
      await expect.poll(() => faultOfFocus(page), fault).toMatch(why);
      await style('');
      await expectSeen(page);
    }
  };
  await reach(page, button(page, 'Aperçu…'));
  await told({
    'button { outline: none !important }': /not marked/,
    'button { outline-color: transparent !important }': /not marked/,
    'button { outline-color: rgb(0 0 0 / 0) !important }': /not marked/,
    // Always there, with the focus or without it.
    'button { outline: 2px solid red !important; outline-offset: 0 !important }': /not marked/,
    'button { outline: none !important } [role="toolbar"] { box-shadow: 0 0 4px red }': /not marked/,
    'button { opacity: 0 !important }': /not drawn/,
    '[role="toolbar"] { opacity: 0 }': /not drawn/,
    'body::after { content: ""; position: fixed; inset: 0; background: white; z-index: 99 }': /covered/,
    'button { position: fixed !important; left: -999px }': /out of the window/,
  });
  await reach(page, page.locator('[data-frame]').first());
  await told({ '[data-frame] { outline: none !important }': /not marked/ });
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option').first()).toBeVisible();
  await told({
    '[role="option"] { outline: none !important }': /not marked/,
    '[role="combobox"] { outline: none !important }': /not marked/,
  });
});

test('P1: a new infographic, from the library to the editor', async ({ page, portal, service }) => {
  openWorkshop(portal);
  await open(page, '/');
  await enter(page, button(page, 'Nouvelle infographie'));
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  await expectSeen(page);
  await enter(page, link(page, /Atelier vélo/));
  await expect(heading(page)).toBeFocused();
  await expectSeen(page);
  await reach(page, page.getByRole('combobox', { name: 'Découpage' }));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expectSeen(page);
  await page.keyboard.press('Enter');
  await expectSeen(page);
  await reach(page, page.getByRole('combobox', { name: 'Zone' }));
  await page.keyboard.type('Cob');
  await page.keyboard.press('ArrowDown');
  await expectSeen(page);
  await page.keyboard.press('Enter');
  await expectSeen(page);
  await expect(page).toHaveURL(/level=zone&code=Z\d\d/);
  await enter(page, button(page, 'Suivant'));
  await expect(heading(page)).toBeFocused();
  await expectSeen(page);
  await enter(page, link(page, /Diapositive/));
  await expect(heading(page)).toBeFocused();
  await expectSeen(page);
  await expect(page.getByRole('status')).toHaveText('3 points de départ sont prêts.', { timeout: 15_000 });
  await enter(page, button(page, /^Choisir/).last());
  await arrived(page);
  const [definition] = [...service.definitions.values()].map(({ definition }) => definition);
  expect(definition?.parameters).toMatchObject({ format: 'slide', entity: { level: 'zone' } });
});

test('P2: an infographic is opened, moved, written, completed, undone, and saved', async ({
  page,
  service,
}) => {
  seed(service);
  await open(page, '/');
  await enter(page, link(page, 'Bilan'));
  await arrived(page);
  const frames = page.getByRole('application', { name: 'Blocs de la page' }).getByRole('button');
  const blocks = () => service.find(ID).definition.pages[0]?.blocks ?? [];
  const kept = (read: () => unknown) =>
    expect.poll(async () => {
      await page.evaluate(() => void dispatchEvent(new Event('online')));
      return read();
    });
  await reach(page, frames.first());
  const order = () => blocks().map(({ placement }) => placement.mode === 'grid' && placement.order);
  await page.keyboard.press('ArrowDown');
  await kept(order).toEqual([1, 0]);
  await expectSeen(page);
  await page.keyboard.press('Control+ArrowLeft');
  await kept(() => blocks()[0]?.placement).toMatchObject({ span: { cols: 5 } });
  await expectSeen(page);
  // Enter writes, Escape goes back to the block.
  await page.keyboard.press('Enter');
  await expectSeen(page);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' le lundi');
  await page.keyboard.press('Escape');
  await kept(() => JSON.stringify(blocks())).toContain('Les ateliers ouvrent le lundi');
  await expectSeen(page);

  await enter(page, button(page, 'Forme').and(page.locator('[aria-label="Insérer"] button')));
  await expect(frames).toHaveCount(3);
  await expectSeen(page);
  await command(page, 'Supprimer');
  await expect(frames).toHaveCount(2);
  await expectSeen(page);
  await command(page, 'Annuler');
  await expect(frames).toHaveCount(3);
  await expectSeen(page);
  await kept(() => blocks().length).toBe(3);
});

test('P3: from the address of an entry, two choices lead to the editor', async ({
  page,
  portal,
  service,
}) => {
  openWorkshop(portal);
  portal.indicators = portal.indicators.filter(({ subject }) => subject === LOCATED.subject);
  const entity = { level: ZONES.id, code: 'Z01' };
  const address = entryUrl('https://app.example', { layer: LOCATED.source.layerUrl, entity, filter: [] });
  await open(page, address.slice('https://app.example'.length));
  await expect(heading(page)).toHaveText('Sur quel support');
  await enter(page, link(page, 'Suivant'));
  await expect(heading(page)).toHaveText('Choisissez un point de départ');
  await expectSeen(page);
  await enter(page, button(page, /^Choisir/).first());
  await arrived(page);
  const [created] = [...service.definitions.values()];
  expect(created?.definition.parameters).toMatchObject({ entity });
});

test('P6: the preview, then a file chosen in the dialog', async ({ page, service }) => {
  seed(service);
  const sent: string[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    sent.push(route.request().postDataJSON().output);
    return route.fulfill({ contentType: 'image/png', body: 'png' });
  });
  await open(page, `/e/${ID}`);
  await enter(page, button(page, 'Aperçu…'));
  const preview = page.getByRole('dialog', { name: 'Aperçu avant impression' });
  await expect(preview).toBeVisible();
  await expect.poll(() => isHere(preview)).toBe(true);
  await expectSeen(page);
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(button(page, 'Aperçu…')).toBeFocused();
  await expectSeen(page);

  await enter(page, button(page, 'Exporter…'));
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  await expect(dialog.getByRole('heading', { name: 'Exporter la page' })).toBeFocused();
  await expectSeen(page);
  await reach(page, dialog.getByRole('combobox', { name: /Fichier/ }));
  await page.keyboard.type('PNG');
  await expectSeen(page);
  const file = page.waitForEvent('download');
  await enter(page, dialog.getByRole('button', { name: 'Exporter', exact: true }));
  expect((await file).suggestedFilename()).toMatch(/^Bilan.*\.png$/);
  expect(sent).toEqual(['png']);
  await expectSeen(page);
  await page.keyboard.press('Escape');
  await expect(button(page, 'Exporter…')).toBeFocused();
  await expectSeen(page);
});

test('from a model, and from what is to refresh, the editor has the focus too', async ({
  page,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  seed(service);
  const id = models.seed(service.find(ID).definition, { asks: [] });
  await open(page, `/new?model=${id}`);
  await enter(page, button(page, 'Créer'));
  await expect(page).toHaveURL(/\/e\//);
  await arrived(page);

  service.refreshes.push({
    ...{ id: ID, title: 'Bilan', every: 'year', isRolling: true, lastEdition: null },
  });
  await page.goto('/refresh');
  await enter(page, link(page, 'Retoucher'));
  await arrived(page);
});

test('P5: an atlas, from the menu of the page to its file', async ({ page, context, portal, service }) => {
  portal.indicators = [LOCATED];
  portal.settings = () => ({ jobs: true, zonings: [ZONES] });
  portal.tables = {
    [LOCATED.source.layerUrl]: repairsIn([['Z01', 10]]),
    [ZONES.source.layerUrl]: ZONE_ROWS,
  };
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Vélos' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  const rect = { x: 15, y: 15, width: 80, height: 60 };
  const placement = { mode: 'free', rect, rotation: 0, z: 0, slot: null, density: null } as const;
  pageOf(definition).blocks.push({ ...dataBlock('kpi', 'total', LOCATED), placement });
  service.seed(ID, definition);
  const jobs = await simulateJobs(context, portal);
  await context.route('**/api/files/*', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-atlas' }),
  );
  await open(page, `/e/${ID}`);
  await arrived(page);

  await command(page, 'Actions');
  const item = page.getByRole('menuitem', { name: 'Créer un atlas…' });
  await expect(item).toBeVisible();
  for (let i = 0; i < 10 && !(await isHere(item)); i++) await page.keyboard.press('ArrowDown');
  await expectSeen(page);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Créer un atlas' });
  const said = dialog.getByRole('status').last();
  await expect(said).toContainText(`${ZONE_ROWS.length} entités choisies`);
  await expect.poll(() => isHere(dialog)).toBe(true);
  await expectSeen(page);
  await enter(page, dialog.getByRole('button', { name: 'Ne rien choisir' }));
  await expect(said).toHaveText('Choisissez au moins une entité.');
  await reach(page, dialog.getByRole('textbox', { name: 'Chercher une entité' }), 'Shift+Tab');
  await page.keyboard.type('emer');
  await reach(page, dialog.getByRole('checkbox'));
  await page.keyboard.press('Space');
  await expect(said).toContainText('1 entité choisie');
  await enter(page, dialog.getByRole('button', { name: 'Continuer' }));
  const start = button(page, 'Autoriser et lancer');
  await expect(start).toBeVisible();
  await expectSeen(page);
  const opening = context.waitForEvent('page');
  await enter(page, start);
  await opening;
  const job = page.getByRole('region', { name: 'Travail long' });
  await expect(job).toContainText('Le travail va commencer');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectSeen(page);
  expect(jobs.plans).toMatchObject([{ kind: 'atlas', definition: ID, codes: ['Z02'] }]);

  jobs.end({ state: 'done', title: 'Vélos', done: 1, total: 1, result: { file: ID } });
  const file = page.waitForEvent('download');
  await enter(page, button(page, 'Télécharger le fichier'), 'Shift+Tab');
  expect((await file).suggestedFilename()).toMatch(/\.pdf$/);
  await expectSeen(page);
});

test('P7: a chart is asked for, then set finely, and the focus goes back to the page', async ({
  page,
  portal,
  service,
}) => {
  const definition: Definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  service.seed(ID, definition);
  portal.indicators = [REPAIRS];
  portal.settings = () => ({ zonings: [ZONES, SECTORS] });
  portal.tables[REPAIRS.source.layerUrl] = repairsIn([
    ['Z04', 51],
    ['Z05', 45],
    ['Z03', 37],
  ]);
  await open(page, `/e/${ID}`);
  await arrived(page);
  const settings = page.getByRole('complementary', { name: 'Réglages' });
  const drawing = (name: RegExp) => page.getByRole('region', { name: 'Page' }).getByRole('img', { name });
  const title = settings.getByRole('heading', { level: 2, name: 'Graphique' });
  const chart = () => {
    const found = service.find(ID).definition.pages[0]?.blocks.find(({ type }) => type === 'chart');
    return found?.type === 'chart' ? found : undefined;
  };
  const kept = (read: () => unknown) =>
    expect.poll(async () => {
      await page.evaluate(() => void dispatchEvent(new Event('online')));
      return read();
    });
  await command(page, 'Insérer : Graphique');
  await expect(title).toBeFocused();
  await expectSeen(page);
  await enter(page, button(page, 'Comment ça évolue ?'));
  await expect(title).toBeFocused();
  await expect(drawing(/^Courbe/)).toBeVisible();
  await expectSeen(page);
  // Another form, an event with its words, then a line at a value.
  await reach(page, settings.getByRole('listitem').getByRole('button', { name: 'Aires', exact: true }));
  await page.keyboard.press('Space');
  await expect(drawing(/^Graphique en aires/)).toBeVisible();
  await expectSeen(page);
  await enter(page, button(page, 'Ajouter un événement'));
  await expectSeen(page);
  await reach(page, page.getByRole('textbox', { name: 'Texte du repère', exact: true }));
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Fête');
  await expect(page.getByRole('region', { name: 'Page' }).getByText('Fête').first()).toBeVisible();
  await kept(() => chart()?.kind).toBe('area');
  await kept(() => chart()?.options.annotations).toMatchObject([{ kind: 'event', label: 'Fête' }]);
  await enter(page, settings.getByRole('button', { name: /^Supprimer : Événement/ }));
  await kept(() => chart()?.options.annotations).toEqual([]);
  await expectSeen(page);
  await command(page, 'Annuler');
  await kept(() => chart()?.options.annotations.length).toBe(1);
  await reach(page, page.locator('[data-frame][aria-pressed="true"]'), 'Shift+Tab');
});

// Left out of the palette, each reached with Tab or the arrows: the settings of one block or of several, and the bar of a
// text, which are fields more than commands, and what the menu « Actions » and the dialogs hold, whose own button is
// there.
test('every button of the editor is also a command of the palette', async ({ page, service }) => {
  seed(service);
  await open(page, `/e/${ID}`);
  const first = page.getByRole('application', { name: 'Blocs de la page' }).getByRole('button').first();
  const rows = page.getByRole('dialog', { name: 'Commandes de la page' }).getByRole('option');
  const listed = async () => {
    // A change, then undone and done again: all the commands are offered.
    await reach(page, first);
    await page.keyboard.press('ArrowDown');
    await expectSeen(page);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Control+z');
    await expectSeen(page);
    // A block of the page is not a command: Tab goes to it, and the arrows move it. What cannot be done now is not
    // offered.
    const names = await page.locator('button:enabled:visible:not([data-frame])').evaluateAll((all) =>
      all.map((one) =>
        // Without the shortcut and the value of the zoom.
        (one.getAttribute('aria-label') ?? one.textContent ?? '').replace(/( \(|, \d).*$/, ''),
      ),
    );
    await page.keyboard.press('Control+k');
    await expect(rows.first()).toBeVisible();
    const offered = await rows.locator('span').allTextContents();
    await page.keyboard.press('Escape');
    await expect(rows).toHaveCount(0);
    await expectSeen(page);
    const missing = names.filter(
      (name) => !offered.some((one) => one === name || one.endsWith(` : ${name}`)),
    );
    return { names, missing };
  };
  const one = await listed();
  expect(one.names).toEqual(expect.arrayContaining(['Actions', 'Aide', 'Titre', 'Ajouter une page']));
  // What has no command: nothing.
  expect(one.missing).toEqual([]);

  await command(page, 'Page : Ajouter une page');
  const pages = page.getByRole('region', { name: 'Pages' });
  await expect(pages.getByRole('option')).toHaveCount(2);
  await expectSeen(page);
  await command(page, 'Aide');
  await expect(page.getByRole('dialog', { name: 'Aide' }).getByRole('heading', { level: 2 })).toBeFocused();
  await expectSeen(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Aide' })).toHaveCount(0);
  await expectSeen(page);
  // With the bar of the pages.
  await reach(page, pages.getByRole('option').last(), 'Shift+Tab');
  await page.keyboard.press('ArrowUp');
  await expect(first).toBeVisible();
  await expectSeen(page);
  const two = await listed();
  expect(two.names).toEqual(expect.arrayContaining(['Dupliquer']));
  expect(two.missing).toEqual([]);
});

// With the mouse too: it is how the help stays open without the focus.
served(
  'the palette over an open menu, or over the help, does not offer what they hold',
  async ({ page, service }) => {
    seed(service);
    await open(page, `/e/${ID}`);
    await arrived(page);
    const rows = page.getByRole('dialog', { name: 'Commandes de la page' }).getByRole('option');
    /** What the palette offers of what is open. */
    const held = async (buttons: Locator) => {
      await expect(buttons.first()).toBeVisible();
      const names = await buttons.allTextContents();
      await page.keyboard.press('Control+k');
      await expect(rows.first()).toBeVisible();
      const offered = await rows.locator('span').allTextContents();
      return offered.filter((one) => names.includes(one));
    };
    await command(page, 'Actions');
    expect.soft(await held(page.getByRole('menuitem'))).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(rows).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await command(page, 'Aide');
    const help = page.getByRole('dialog', { name: 'Aide' });
    await expect(help.getByRole('heading', { level: 2 })).toBeFocused();
    // In the help, the keys are its own. A press on its words leaves it.
    await help.locator('p').first().click();
    expect.soft(await held(help.getByRole('button'))).toEqual([]);
  },
);
