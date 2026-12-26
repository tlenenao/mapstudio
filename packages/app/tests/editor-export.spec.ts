import { type Block, type ExportRequest, newDefinition } from '@mapstudio/core';
import type { Page, Request, Route } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const ROUTE = '**/api/definitions/*/exports';
const MODULE = /\/assets\/ExportDialog-.*\.js$/;
const LONG = 'Les ateliers ont rendu les objets réparés dans la semaine, sauf ceux qui attendaient. ';
const text = (id: string, order: number, words: string, times = 1): Block => ({
  ...{ id, type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: Array(times).fill({ text: words }) }],
  placement: { mode: 'grid', slot: 'main', order, span: null },
});
const seed = (service: FakeService, blocks: Block[]) =>
  service.seed(ID, {
    ...newDefinition('page-1'),
    title: { mode: 'auto', text: 'Bilan' },
    pages: [{ id: 'page-1', grid: null, blocks }],
  });
const test = served.extend<{ ready: undefined }>({
  ready: [
    async ({ service }, use) => {
      seed(service, [text('intro', 0, 'Les ateliers'), text('note', 1, 'À noter')]);
      await use(undefined);
    },
    { auto: true },
  ],
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const opener = (page: Page) => button(page, 'Exporter…');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exporter la page' });
const inside = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const said = (page: Page) => dialog(page).getByRole('status');
const alert = (page: Page) => dialog(page).getByRole('alert');
const announced = (page: Page) => page.getByRole('main').getByRole('status').nth(1);
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const typing = (page: Page) => page.getByRole('textbox', { name: 'Texte', exact: true });
const write = async (page: Page, id: string, words: string) => {
  await frame(page, id).dblclick();
  await expect(typing(page)).toBeFocused();
  await page.keyboard.type(words);
};
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));

async function enter(page: Page) {
  await page.goto(`/e/${ID}`);
  await expect(block(page, 'intro')).toBeVisible();
}
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(block(page, 'intro')).toBeVisible();
}
async function openDialog(page: Page) {
  await opener(page).click();
  await expect(dialog(page)).toBeVisible();
}
const give = (route: Route) => route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
/** The exports asked for, answered when the test says so, and the files that the page gives. */
async function exportsOf(page: Page) {
  const routes: Route[] = [];
  const files: string[] = [];
  const stopped: Request[] = [];
  page.on('download', (download) => files.push(download.suggestedFilename()));
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('/exports')) stopped.push(request);
  });
  await page.route(ROUTE, (route) => {
    routes.push(route);
  });
  return { routes, files, stopped };
}
const bodyOf = (route: Route | undefined) => route?.request().postDataJSON() as ExportRequest;
const wordsIn = (route: Route | undefined) =>
  (bodyOf(route).document.pages[0]?.blocks ?? []).map(({ content }) =>
    content.kind === 'text'
      ? content.paragraphs
          .flatMap(({ lines }) => lines.flatMap(({ runs }) => runs.map((run) => run.text)))
          .join('')
      : '',
  );
const wordsSaved = (service: FakeService) =>
  (service.find(ID).definition.pages[0]?.blocks ?? []).map((one) =>
    one.type === 'text' ? one.text.flatMap(({ runs }) => runs.map((run) => run.text)).join('') : '',
  );

test.describe('the file asked for', () => {
  test('is the page with the last letters typed, saved, at the revision of the service', async ({
    page,
    service,
  }) => {
    await open(page);
    const { routes, files } = await exportsOf(page);
    await write(page, 'intro', ' réunis');
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    expect(wordsIn(routes[0])).toEqual(['Les ateliers réunis', 'À noter']);
    expect(wordsSaved(service)).toEqual(['Les ateliers réunis', 'À noter']);
    const { revision } = service.find(ID);
    expect(revision).toBeGreaterThan(1);
    expect(bodyOf(routes[0]).document.metadata).toMatchObject({ author: 'demo', revision });
    await give(routes[0] as Route);
    await expect(said(page)).toHaveText('Le téléchargement de « Bilan.pdf » a commencé.');
    await expect.poll(() => files).toEqual(['Bilan.pdf']);
  });
  test('holds what was typed while the dialog is open, a composition included', async ({ page, service }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await openDialog(page);
    await write(page, 'note', ' ');
    const input = await page.context().newCDPSession(page);
    await input.send('Input.imeSetComposition', { text: 'ka', selectionStart: 2, selectionEnd: 2 });
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    expect(wordsIn(routes[0])[1]).toMatch(/^À\snoter\ska$/);
    expect(wordsSaved(service)[1]).toBe('À noter ka');
  });
  test('holds what changes while the page is being saved, at its revision', async ({ page, service }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'PATCH' ? answer.promise : 'served');
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Enregistrement de vos dernières modifications/);
    await write(page, 'intro', ' réunis');
    expect(routes).toEqual([]);
    answer.resolve('served');
    await expect.poll(() => routes.length).toBe(1);
    expect(wordsIn(routes[0])).toEqual(['Les ateliers réunis']);
    expect(wordsSaved(service)).toEqual(['Les ateliers réunis']);
    expect(bodyOf(routes[0]).document.metadata.revision).toBe(service.find(ID).revision);
  });
  test('does not hold what changes afterwards, and the dialog says so', async ({ page }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    await write(page, 'intro', ' réunis');
    await give(routes[0] as Route);
    await expect(said(page)).toHaveText(/a commencé\. La page a changé depuis/);
    expect(wordsIn(routes[0])[0]).toBe('Les ateliers');
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(2);
    expect(wordsIn(routes[1])[0]).toBe('Les ateliers réunis');
  });
  test('tells its own date, not that of the opening', async ({ page }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await openDialog(page);
    for (const date of ['2026-01-15T11:00:00.000Z', '2026-01-16T08:30:00.000Z']) {
      await page.clock.setFixedTime(date);
      await inside(page, 'Exporter').click();
      await expect.poll(() => routes.length).toBeGreaterThan(0);
      const route = routes.pop() as Route;
      expect(bodyOf(route).document.metadata.date).toBe(date);
      await give(route);
      await expect(said(page)).toHaveText(/a commencé/);
    }
  });
  test('is asked for once, whatever is pressed twice', async ({ page }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await opener(page).dblclick();
    await expect(dialog(page)).toHaveCount(1);
    await expect.poll(() => dialog(page).evaluate((e) => e.contains(document.activeElement))).toBe(true);
    await inside(page, 'Exporter').dblclick();
    await expect.poll(() => routes.length).toBe(1);
    await page.waitForTimeout(200);
    expect(routes).toHaveLength(1);
  });
});

test.describe('a page that is not saved is not exported, and the dialog says why', () => {
  test('the service is silent, then back', async ({ page, service }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await openDialog(page);
    await expect(dialog(page)).toContainText('pas encore enregistrées');
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(
      /^Export non lancé : vos dernières modifications ne sont pas enregistrées\. MapStudio ne répond pas\./,
    );
    await expect(said(page)).toHaveText('');
    await expectAccessible(page);
    expect(routes).toEqual([]);
    service.fate = () => 'served';
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    await expect(alert(page)).toHaveCount(0);
    await expect(dialog(page)).not.toContainText('pas encore enregistrées');
    expect(wordsIn(routes[0])).toEqual(['Les ateliers']);
  });
  test('the session has ended', async ({ page, portal }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(
      /^Export non lancé : .* Votre session a expiré\. Reconnectez-vous, puis exportez de nouveau\.$/,
    );
    expect(routes).toEqual([]);
  });
  test('another device has taken over', async ({ page, service }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    service.find(ID).lock = { tab: 'another device', expires: Date.parse('2030-01-01') };
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(/^Export non lancé : .* est ouverte ailleurs\. Reprenez-la ici/);
    expect(routes).toEqual([]);
  });
  test('a conflict: the choice covers the dialog, which goes with the page', async ({ page, service }) => {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await frame(page, 'note').press('Delete');
    await expect(page.getByText(/^Enregistré sur cet appareil/).first()).toBeVisible();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
    service.fate = () => 'served';
    service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Changé ailleurs' }]);
    await enter(page);
    const { routes } = await exportsOf(page);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(/^Export non lancé : .* Choisissez d’abord la version à garder/);
    await button(page, 'Choisir la version à garder').click();
    await expect(page.getByRole('dialog', { name: 'Quelle version garder ?' })).toBeVisible();
    // Behind the choice, or it could still be pressed.
    const isCovered = await page.locator('dialog').evaluate((dialog) => {
      const { x, y, width, height } = dialog.getBoundingClientRect();
      return !document.elementFromPoint(x + width / 2, y + height / 2)?.closest('dialog');
    });
    expect(isCovered).toBe(true);
    await button(page, 'Reprendre la version enregistrée').click();
    await expect(block(page, 'note')).toBeVisible();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.getByText(/^Enregistré/).first()).toBeFocused();
    expect(routes).toEqual([]);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    expect(bodyOf(routes[0]).document).toMatchObject({ title: 'Changé ailleurs', metadata: { revision: 2 } });
  });
  test('the version saved was asked for, and could not be opened', async ({ page, service }) => {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 413 : 'served');
    await frame(page, 'note').press('Delete');
    await online(page);
    await button(page, 'Choisir la version à garder').click();
    // Read, then out of reach: the page shown is no longer the one of the service, nor kept anywhere.
    service.fate = ({ name }) => (name === 'GET' ? 'served' : 'unreachable');
    await button(page, 'Reprendre la version enregistrée').click();
    await expect(page.getByRole('alert')).toContainText('n’a pas pu être ouverte');
    const { routes } = await exportsOf(page);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(/^Export non lancé : l’infographie n’est pas ouverte/);
    expect(routes).toEqual([]);
  });
});

test.describe('an export on its way', () => {
  test('from a page that only reads, stops with the page once it is taken over', async ({
    context,
    page,
  }) => {
    await open(page);
    const second = await context.newPage();
    await second.goto(`/e/${ID}`);
    await signIn(second);
    await expect(second.getByText('Lecture seule : ouverte dans un autre onglet')).toBeVisible();
    const { routes, files, stopped } = await exportsOf(second);
    await openDialog(second);
    await inside(second, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    await give(routes[0] as Route);
    await expect.poll(() => files).toEqual(['Bilan.pdf']);
    await inside(second, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(2);
    await button(second, 'Reprendre ici').click();
    await expect(second.locator('dialog')).toHaveCount(0);
    await expect.poll(() => stopped.length).toBe(1);
    await give(routes[1] as Route).catch(() => {});
    await second.waitForTimeout(200);
    expect(files).toHaveLength(1);
  });
  for (const [way, title, leave] of [
    ['signing out', 'Connexion', (page: Page) => button(page, 'Se déconnecter').click()],
    [
      'leaving for the library',
      'Bibliothèque',
      (page: Page) =>
        page.evaluate(() => {
          history.pushState(null, '', '/');
          dispatchEvent(new PopStateEvent('popstate'));
        }),
    ],
  ] as const)
    test(`stops without a file nor an error when ${way}`, async ({ page }) => {
      await open(page);
      const { routes, files, stopped } = await exportsOf(page);
      await openDialog(page);
      await inside(page, 'Exporter').click();
      await expect.poll(() => routes.length).toBe(1);
      await page.evaluate(() => {
        const alerts: string[] = [];
        Object.assign(window, { alerts });
        new MutationObserver(() => {
          const text = document.querySelector('[role=alert]')?.textContent;
          if (text) alerts.push(text);
        }).observe(document, { subtree: true, childList: true, characterData: true });
      });
      await leave(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect.poll(() => stopped.length).toBe(1);
      await give(routes[0] as Route).catch(() => {});
      await page.waitForTimeout(200);
      expect(files).toEqual([]);
      expect(await page.evaluate(() => (window as unknown as { alerts: string[] }).alerts)).toEqual([]);
    });
  test('says that the session ended meanwhile, and the page stays', async ({ page, portal }) => {
    await open(page);
    const { routes, files } = await exportsOf(page);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    portal.oauth.options.failure = 'refused';
    await routes[0]?.fulfill({ status: 401, json: { error: 'unauthenticated' } });
    await expect(alert(page)).toHaveText(
      'Votre session a expiré. Reconnectez-vous, puis exportez de nouveau.',
    );
    await expect(button(page, 'Se reconnecter')).toBeVisible();
    await expect(block(page, 'intro')).toBeVisible();
    expect(files).toEqual([]);
  });
});

test.describe('the dialog in the editor', () => {
  test('is reached, used and closed with the keyboard alone', async ({ page }) => {
    await open(page);
    await button(page, 'Annuler (Ctrl+Z)').focus();
    // Each button of the bar, one by one, and « Exporter… » the last.
    const buttons = page
      .getByRole('toolbar')
      .filter({ has: opener(page) })
      .getByRole('button');
    await expect(buttons).toHaveCount(8);
    await expect(buttons.nth(6)).toHaveText('Aperçu…');
    for (const one of (await buttons.all()).slice(1)) {
      await page.keyboard.press('ArrowRight');
      await expect(one).toBeFocused();
    }
    await expect(opener(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByRole('heading', { name: 'Exporter la page' })).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await inside(page, 'Fermer').press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
  });
  test('comes back to the front when its button is pressed again', async ({ page }) => {
    await open(page);
    await openDialog(page);
    await opener(page).press('Enter');
    await expect.poll(() => dialog(page).evaluate((e) => e.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(opener(page)).toBeFocused();
  });
  test('keeps its keys from the page', async ({ page }) => {
    await open(page);
    await frame(page, 'note').press('ArrowUp');
    const words = () => page.locator('[data-line]').allTextContents();
    await expect.poll(words).toEqual(['À noter', 'Les ateliers']);
    await expect(frame(page, 'note')).toHaveAttribute('aria-pressed', 'true');
    await openDialog(page);
    const KEYS = ['Delete', 'ArrowDown', 'Control+z', 'Control+0', 'Control+1'];
    const zoom = page.getByRole('button', { name: 'Taille réelle' });
    const before = await zoom.innerText();
    for (const key of KEYS) await page.keyboard.press(key);
    // A click on its text, then its open list, which is drawn elsewhere.
    await dialog(page).click({ position: { x: 4, y: 4 } });
    for (const key of KEYS) await page.keyboard.press(key);
    await dialog(page)
      .getByRole('combobox', { name: /Fichier/ })
      .click();
    await expect(listbox(page)).toBeVisible();
    for (const key of KEYS) await page.keyboard.press(key);
    await page.keyboard.press('Escape');
    await expect(listbox(page)).toHaveCount(0);
    expect(await words()).toEqual(['À noter', 'Les ateliers']);
    await expect(zoom).toHaveText(before);
    await expect(frame(page, 'note')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog(page)).toBeVisible();
  });
  test('leads to the block to correct, and its closing goes back there', async ({ page, service }) => {
    seed(service, [text('intro', 0, 'Les ateliers'), text('note', 1, LONG, 80)]);
    await open(page);
    const { routes } = await exportsOf(page);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Export non lancé/);
    await dialog(page)
      .getByRole('button', { name: /^Sélectionner le bloc Les ateliers ont/ })
      .first()
      .click();
    await expect(frame(page, 'note')).toBeFocused();
    await expect(frame(page, 'note')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog(page)).toBeVisible();
    await inside(page, 'Fermer').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(frame(page, 'note')).toBeFocused();
    // Gone meanwhile: back to the button.
    await openDialog(page);
    await dialog(page)
      .getByRole('button', { name: /^Sélectionner le bloc Les ateliers ont/ })
      .first()
      .click();
    await page.keyboard.press('Delete');
    await expect(block(page, 'note')).toHaveCount(0);
    await inside(page, 'Fermer').click();
    await expect(opener(page)).toBeFocused();
    expect(routes).toEqual([]);
  });
  test('is loaded when it is asked for; a failure is said, and another press works', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (request) => {
      if (MODULE.test(request.url())) asked.push(request.url());
    });
    await page.route(MODULE, (route) => route.abort());
    await open(page);
    await expect(opener(page)).toBeVisible();
    expect(asked).toEqual([]);
    await opener(page).click();
    await expect(announced(page)).toHaveText(
      'La fenêtre d’export n’a pas pu être chargée. Vérifiez votre connexion, puis réessayez.',
    );
    await expect(opener(page)).toBeFocused();
    await page.unroute(MODULE);
    await opener(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(announced(page)).toHaveText('');
  });
  test('that comes late takes nothing from the text being typed', async ({ page }) => {
    const held = Promise.withResolvers<void>();
    await page.route(MODULE, async (route) => {
      await held.promise;
      await route.fallback();
    });
    await open(page);
    await opener(page).click();
    await expect(announced(page)).toHaveText('Chargement…');
    await write(page, 'intro', ' ré');
    held.resolve();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.type('unis');
    await expect(typing(page)).toHaveText('Les ateliers réunis');
    // The bar of the text may cover the top of it, or the buttons: it goes as soon as the person comes to the dialog.
    const { height = 0 } = (await dialog(page).boundingBox()) ?? {};
    await dialog(page).click({ position: { x: 8, y: height - 8 } });
    await expect(page.getByRole('toolbar', { name: 'Mise en forme du texte' })).toHaveCount(0);
    await inside(page, 'Fermer').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
  });
});

test.describe('an export asked for never ends without a word', () => {
  /** With a change that waits on this device, and a service that no longer answers. */
  async function reopenInSilence(page: Page, service: FakeService) {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await frame(page, 'note').press('Delete');
    await expect(page.getByText(/^Enregistré sur cet appareil/).first()).toBeVisible();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
    let tries = 0;
    service.fate = ({ name }) => {
      if (name === 'PUT lock') tries++;
      return 'unreachable';
    };
    await enter(page);
    await openDialog(page);
    // The wait doubles after each try: the next one is 4 s away.
    await expect.poll(() => tries, { timeout: 10_000 }).toBe(3);
    service.fate = () => 'served';
  }
  test('before the page is open again: the dialog says to wait, and stays', async ({ page, service }) => {
    await reopenInSilence(page, service);
    const { routes } = await exportsOf(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(
      'Export non lancé : l’infographie n’est pas encore ouverte. MapStudio essaie de l’ouvrir : exportez dès qu’elle le sera.',
    );
    await expect(dialog(page)).toBeVisible();
    expect(routes).toEqual([]);
  });
  test('when the page opens again by itself, which closes the dialog', async ({ page, service }) => {
    await reopenInSilence(page, service);
    const { routes } = await exportsOf(page);
    const lost = page.getByRole('status').filter({ hasText: 'La fenêtre d’export s’est fermée' });
    await expect(lost).toHaveCount(0);
    await online(page);
    await expect(lost).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await expectAccessible(page);
    await openDialog(page);
    await expect(lost).toHaveCount(0);
    await inside(page, 'Exporter').click();
    await expect.poll(() => routes.length).toBe(1);
    expect(wordsIn(routes[0])).toEqual(['Les ateliers']);
    // Closed by the person: nothing to say.
    await inside(page, 'Annuler l’export').click();
    await inside(page, 'Fermer').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(lost).toHaveCount(0);
  });
  test('when a newer application has saved the page: the dialog says to reload', async ({
    page,
    service,
  }) => {
    await reopenInSilence(page, service);
    service.fate = ({ name }) => {
      if (name === 'GET') Object.assign(service.find(ID).definition, { schemaVersion: 999 });
      return 'served';
    };
    await online(page);
    await expect(page.getByText('Lecture seule : MapStudio doit être rechargé')).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(/^Export non lancé : .* Rechargez l’application\.$/);
  });
  test('when the page was deleted elsewhere: the dialog names the only choice', async ({ page, service }) => {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    service.definitions.clear();
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(
      /^Export non lancé : .* supprimée ailleurs\. Choisissez « Garder ma version » en haut de la page/,
    );
    await expect(button(page, 'Garder ma version')).toBeVisible();
    expect(routes).toEqual([]);
  });
  test('its failure goes away once the page is saved', async ({ page, service }) => {
    await open(page);
    await frame(page, 'note').press('Delete');
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(alert(page)).toHaveText(/MapStudio ne répond pas/);
    service.fate = () => 'served';
    await online(page);
    await expect(page.getByText(/^Enregistré à/).first()).toBeVisible();
    await expect(alert(page)).toHaveCount(0);
    await expect(dialog(page)).toBeVisible();
  });
});

test.describe('while the page is being saved', () => {
  /** The export waits for the answer returned. */
  async function saving(page: Page, service: FakeService) {
    await open(page);
    const { routes } = await exportsOf(page);
    await frame(page, 'note').press('Delete');
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'PATCH' ? answer.promise : 'served');
    await openDialog(page);
    await inside(page, 'Exporter').click();
    await expect(said(page)).toHaveText(/^Enregistrement de vos dernières modifications/);
    return { routes, answer };
  }
  for (const way of ['cancelled', 'closed'] as const)
    test(`an export ${way} is not sent, and the page is saved`, async ({ page, service }) => {
      const { routes, answer } = await saving(page, service);
      await inside(page, 'Annuler l’export').click();
      await expect(said(page)).toHaveText('Export annulé.');
      if (way === 'closed') await page.keyboard.press('Escape');
      answer.resolve('served');
      await expect(page.getByText(/^Enregistré à/).first()).toBeVisible();
      await page.waitForTimeout(200);
      expect(routes).toEqual([]);
      expect(wordsSaved(service)).toEqual(['Les ateliers']);
      if (way === 'closed') await expect(opener(page)).toBeFocused();
      else await expect(said(page)).toHaveText('Export annulé.');
    });
  test('a conflict stops the export, and the dialog says what to choose', async ({ page, service }) => {
    const { routes, answer } = await saving(page, service);
    // Saved meanwhile by another device, which has left.
    service.find(ID).revision++;
    answer.resolve('served');
    await expect(alert(page)).toHaveText(/^Export non lancé : .* Choisissez d’abord la version à garder/);
    await expect(button(page, 'Choisir la version à garder')).toBeVisible();
    expect(routes).toEqual([]);
  });
});

for (const [width, height] of [
  [1280, 720],
  // The same window at 200 %.
  [640, 360],
] as const)
  test(`the dialog opens under its button, inside a window of ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await openDialog(page);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const boxOf = async (locator: ReturnType<Page['locator']>) => {
      const { x, y, width, height } = (await locator.boundingBox()) as NonNullable<
        Awaited<ReturnType<typeof locator.boundingBox>>
      >;
      return { left: x, top: y, right: x + width, bottom: y + height };
    };
    const [shown, press, bar] = [
      await boxOf(dialog(page)),
      await boxOf(opener(page)),
      await boxOf(page.getByRole('toolbar', { name: 'Outils de la page' })),
    ];
    expect(shown.top).toBeGreaterThanOrEqual(bar.bottom);
    expect(shown.top - bar.bottom).toBeLessThan(24);
    expect(shown.left).toBeLessThan(press.right);
    expect(shown.right).toBeGreaterThan(press.left);
    expect(shown.left).toBeGreaterThanOrEqual(0);
    expect(shown.right).toBeLessThanOrEqual(width);
    expect(shown.bottom).toBeLessThanOrEqual(height);
  });

// A window of 1280 × 800 at 200 %, then at 400 %.
for (const [width, height] of [
  [640, 400],
  [320, 200],
] as const)
  test.describe(`the dialog in a window of ${width} × ${height}`, () => {
    test.beforeEach(async ({ page, service }) => {
      seed(
        service,
        ['intro', 'one', 'two', 'three', 'four'].map((id, order) => text(id, order, LONG, 4)),
      );
      await page.setViewportSize({ width, height });
      await open(page);
      await openDialog(page);
      await expect(dialog(page).getByRole('heading', { level: 2 })).toBeInViewport();
    });
    test('hides no block that the Tab key reaches', async ({ page }) => {
      const seen: string[] = [];
      for (let i = 0; i < 60 && seen.length < 5; i++) {
        await page.keyboard.press('Tab');
        const stop = await page.evaluate(() => {
          const focused = document.activeElement as HTMLElement;
          if (focused.dataset.frame === undefined) return null;
          const { left, right, top, bottom } = focused.getBoundingClientRect();
          // Every part of it in the window: a dialog over a corner hides it too.
          const [first, last] = [Math.max(top, 0), Math.min(bottom, innerHeight)];
          const points = [left + 3, (left + right) / 2, right - 3].flatMap((x) =>
            [first + 3, (first + last) / 2, last - 3].map((y) => [x, y] as const),
          );
          const covers = points
            .map(([x, y]) => document.elementFromPoint(x, y)?.closest('dialog, [role="dialog"]'))
            .filter(Boolean);
          return { id: focused.dataset.frame, isShown: last > first, hidden: covers.length };
        });
        if (!stop) continue;
        expect(stop).toMatchObject({ isShown: true, hidden: 0 });
        seen.push(stop.id);
      }
      expect(seen).toEqual(['intro', 'one', 'two', 'three', 'four']);
    });
    test('goes away with the wheel, and comes back whole', async ({ page }) => {
      const shown = () =>
        dialog(page).evaluate((element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return Math.max(0, Math.min(bottom, innerHeight) - Math.max(top, 0));
        });
      const wheel = async (step: number, isDone: () => Promise<boolean>) => {
        // Over the dialog too, which scrolls first.
        await page.mouse.move(width / 2, height / 2);
        await expect(async () => {
          await page.mouse.wheel(0, step);
          expect(await isDone()).toBe(true);
        }).toPass({ timeout: 5000, intervals: [50] });
      };
      await wheel(60, async () => (await shown()) === 0);
      const isAt = (name: string) =>
        inside(page, name).evaluate((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          const there = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          return top >= 0 && bottom <= innerHeight && element.contains(there);
        });
      await wheel(-30, () => isAt('Exporter'));
      await wheel(-30, () =>
        dialog(page)
          .getByRole('heading', { level: 2 })
          .evaluate((element) => element.getBoundingClientRect().top >= 0),
      );
      // Forward again: its last buttons are not cut.
      await wheel(30, () => isAt('Exporter'));
      await wheel(30, () => isAt('Fermer'));
    });
    test('keeps in view the button that was pressed', async ({ page }) => {
      const { routes } = await exportsOf(page);
      await inside(page, 'Exporter').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => routes.length).toBe(1);
      // Its seconds and its message are there: the button is lower.
      await expect(dialog(page).getByText('Temps écoulé')).toBeVisible();
      await expect(inside(page, 'Exporter')).toBeInViewport({ ratio: 1 });
      // The end takes them away, or puts others: nobody has scrolled, the button stays.
      await give(routes[0] as Route);
      await expect(said(page)).toContainText('a commencé');
      await expect(inside(page, 'Exporter')).toBeInViewport({ ratio: 1 });
    });
    test('leaves alone who has scrolled away during the export', async ({ page }) => {
      const { routes } = await exportsOf(page);
      await inside(page, 'Exporter').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => routes.length).toBe(1);
      await expect(dialog(page).getByText('Temps écoulé')).toBeVisible();
      const button = async () => Math.round((await inside(page, 'Exporter').boundingBox())?.y ?? 0);
      // Its top is cut, the rest of the dialog is still there.
      await page.mouse.move(5, height - 5);
      await page.mouse.wheel(0, (await button()) + 12);
      await expect.poll(button).toBe(-12);
      await expect(dialog(page)).toBeInViewport();
      await give(routes[0] as Route);
      await expect(said(page)).toContainText('a commencé');
      // The browser makes up for what goes away above.
      expect(Math.abs((await button()) + 12)).toBeLessThanOrEqual(2);
    });
  });

test('the panel of a text says how to open it, and no longer once it is open', async ({ page }) => {
  await open(page);
  const hint = page.getByText('double-cliquez dessus');
  await frame(page, 'intro').press('Enter');
  await expect(typing(page)).toBeFocused();
  await expect(hint).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(hint).toBeVisible();
});
