import { type Block, newDefinition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { draftsOf, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const HOLDER = `/tests/pages/save.html?id=${ID}`;
const titled = (text: string) => ({ ...newDefinition('page-1'), title: { mode: 'auto' as const, text } });
const test = served.extend({
  service: async ({ service }, use) => {
    service.seed(ID, titled('Bilan'));
    service.find(ID).updatedAt = '2026-01-15T07:42:00.000Z';
    await use(service);
  },
});
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const field = (page: Page) => page.getByRole('textbox', { name: 'Titre' });
const editable = (page: Page) => page.getByTestId('editable');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const says = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
/** Sends now, and tries again now, as when the network is back. */
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const titleIn = (service: FakeService, id = ID) => service.find(id).definition.title.text;
const elsewhere = (service: FakeService) =>
  service.elsewhere(ID, [{ op: 'replace', path: '/title/text', value: 'Changé ailleurs' }]);
const count = (service: FakeService, name: string) => service.names().filter((each) => each === name).length;

async function signedIn(page: Page): Promise<void> {
  await page.goto('/');
  await signIn(page);
  await expect(heading(page)).toHaveText('Bibliothèque');
}
/** The page of the tests: the real save, around one field. */
async function open(page: Page): Promise<void> {
  await signedIn(page);
  await page.goto(HOLDER);
  await expect(field(page)).toBeVisible();
}
/** Opened with a change that never left this device, after another device changed the infographic. */
async function openInConflict(page: Page, service: FakeService): Promise<void> {
  await open(page);
  service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
  await field(page).fill('Ma version');
  await says(page, 'Enregistré sur cet appareil');
  await page.goto('/');
  await expect(heading(page)).toHaveText('Bibliothèque');
  service.fate = () => 'served';
  elsewhere(service);
  await page.goto(HOLDER);
  await expect(page.getByRole('alert')).toContainText('modifiée ailleurs');
}

test.describe('the save', () => {
  test('a stored infographic that nobody can read: says so, without a retry that would never end', async ({
    page,
    service,
  }) => {
    await signedIn(page);
    service.fate = ({ name }) => (name === 'GET' ? 500 : 'served');
    await page.goto(HOLDER);
    await expect(page.getByRole('alert')).toContainText('MapStudio ne sait plus lire cette infographie');
    await expect(page.getByRole('alert')).not.toContainText('ne répond pas');
    await expect(button(page, 'Réessayer')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Revenir à la bibliothèque' })).toBeVisible();
    await expectAccessible(page);
  });
  test('says where the work is, at each step', async ({ page, service }) => {
    await open(page);
    await says(page, 'Enregistré à 08:42');
    await expectAccessible(page);
    await field(page).fill('Bilan annuel');
    await says(page, 'Enregistré sur cet appareil');
    expect(titleIn(service)).toBe('Bilan');
    await online(page);
    await says(page, 'Enregistré à 10:00');
    expect(titleIn(service)).toBe('Bilan annuel');
    // Neither the token nor anything of the session is in the draft.
    expect(JSON.stringify(await draftsOf(page))).not.toMatch(/access-\d|refresh-\d/);
  });
  test('a change, then a reload at once: nothing is lost, and the page is still editable', async ({
    page,
    service,
  }) => {
    await open(page);
    await field(page).fill('Bilan annuel');
    await page.reload();
    await expect(field(page)).toHaveValue('Bilan annuel');
    await expect(editable(page)).toHaveText('modifiable');
    await field(page).fill('Bilan annuel, suite');
    await online(page);
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel, suite');
    expect(service.log).toHaveLength(2);
  });
  test('sends when the tab is hidden', async ({ page, service }) => {
    await open(page);
    await field(page).fill('Bilan annuel');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel');
  });
  test('a tab closed while the service is silent, then opened again: shown, then taken back', async ({
    context,
    page,
    service,
  }) => {
    await open(page);
    service.fate = () => 'unreachable';
    await field(page).fill('Bilan annuel');
    await says(page, 'Enregistré sur cet appareil');
    await page.close();
    // The outage lasts: the lock, which could not be given back, expires.
    service.find(ID).lock = null;
    const again = await context.newPage();
    await open(again);
    await expect(field(again)).toHaveValue('Bilan annuel');
    await expect(editable(again)).toHaveText('lecture seule');
    await says(again, /^Lecture seule : MapStudio ne répond pas/);
    await expectAccessible(again);
    service.fate = () => 'served';
    await online(again);
    await says(again, /^Une modification de votre dernière visite/);
    await expect(editable(again)).toHaveText('modifiable');
    await expect(field(again)).toHaveValue('Bilan annuel');
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel');
    await press(again, 'Fermer');
    await expect(again.getByText(/dernière visite/)).toHaveCount(0);
    // The button is gone: the keyboard goes on from the state.
    await expect(again.getByText(/^Enregistré/).first()).toBeFocused();
  });
  test('announces a failure and the return, not each save', async ({ page, service }) => {
    await open(page);
    await page.evaluate(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      new MutationObserver(() => {
        const text = document.querySelector('[role=status]')?.textContent ?? '';
        if (text !== heard.at(-1)) heard.push(text);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    for (const text of ['a', 'b']) {
      await field(page).fill(text);
      await online(page);
      await expect.poll(() => titleIn(service)).toBe(text);
    }
    expect((await heard()).filter(Boolean)).toEqual([]);
    service.fate = () => 'unreachable';
    await field(page).fill('c');
    await online(page);
    await says(page, /MapStudio ne répond pas, nouvel essai automatique/);
    service.fate = () => 'served';
    await online(page);
    await expect.poll(() => titleIn(service)).toBe('c');
    await expect
      .poll(async () => (await heard()).filter(Boolean))
      .toEqual([
        'Enregistré sur cet appareil. MapStudio ne répond pas, nouvel essai automatique.',
        'MapStudio répond de nouveau, tout est enregistré.',
      ]);
  });
  test('cannot be opened: said, then offered again', async ({ page, service }) => {
    await signedIn(page);
    service.fate = () => 'unreachable';
    await page.goto(HOLDER);
    await expect(page.getByRole('alert')).toContainText('MapStudio ne répond pas');
    await says(page, 'Non ouverte');
    await expectAccessible(page);
    service.fate = () => 'served';
    await button(page, 'Réessayer').press('Enter');
    await expect(field(page)).toHaveValue('Bilan');
    await expect(page.getByText('Enregistré à 08:42')).toBeFocused();
  });
  test('an infographic that is gone leads back to the library', async ({ page, service }) => {
    await signedIn(page);
    service.definitions.clear();
    await page.goto(HOLDER);
    await expect(page.getByRole('alert')).toContainText('n’existe pas, ou plus');
    await expect(page.getByRole('link', { name: 'Revenir à la bibliothèque' })).toHaveAttribute('href', '/');
  });
});

test.describe('two tabs', () => {
  test('the second reads, then takes over without any loss', async ({ context, page, service }) => {
    await open(page);
    await field(page).fill('Bilan annuel');
    await says(page, 'Enregistré sur cet appareil');
    const second = await context.newPage();
    await open(second);
    await says(second, 'Lecture seule : ouverte dans un autre onglet');
    await expect(editable(second)).toHaveText('lecture seule');
    await expect(field(second)).toHaveValue('Bilan');
    await expectAccessible(second);
    await button(second, 'Reprendre ici').press('Enter');
    await expect(editable(second)).toHaveText('modifiable');
    await expect(field(second)).toHaveValue('Bilan annuel');
    await expect(second.getByText(/^Enregistré/).first()).toBeFocused();
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel');
  });
  test('another device takes over: says what waits here, which is found again', async ({ page, service }) => {
    await open(page);
    await field(page).fill('Bilan annuel');
    await says(page, 'Enregistré sur cet appareil');
    service.find(ID).lock = { tab: 'another device', expires: Date.parse('2030-01-01') };
    await online(page);
    await says(page, 'Lecture seule : ouverte ailleurs, une modification pas encore enregistrée');
    await says(page, /Votre dernière modification n’était pas encore enregistrée.*gardée sur cet appareil/);
    await expectAccessible(page);
    await press(page, 'Reprendre ici');
    await expect(field(page)).toHaveValue('Bilan annuel');
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel');
  });
  test('what is written nowhere is offered a copy before taking over again', async ({
    context,
    page,
    service,
  }) => {
    await open(page);
    const second = await context.newPage();
    await open(second);
    await press(second, 'Reprendre ici');
    await expect(editable(second)).toHaveText('modifiable');
    // The first learns it at its next change.
    await field(page).fill('Écrit nulle part');
    await says(page, /ne sont écrites nulle part/);
    await expect(editable(page)).toHaveText('lecture seule');
    await press(page, 'Reprendre ici');
    const dialog = page.getByRole('dialog', { name: 'Garder vos dernières modifications ?' });
    await expect(dialog).toContainText('Une modification de cet onglet n’est écrite nulle part');
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(button(page, 'Reprendre ici')).toBeFocused();
    await press(page, 'Reprendre ici');
    await press(page, 'Garder ma version dans une copie');
    await says(page, /Vous travaillez maintenant dans la copie/);
    await expect(field(page)).toHaveValue('Écrit nulle part');
    await expect(editable(page)).toHaveText('modifiable');
    expect(service.definitions.size).toBe(2);
    expect(titleIn(service)).toBe('Bilan');
    // The other tab was not disturbed.
    await field(second).fill('Suite');
    await online(second);
    await expect.poll(() => titleIn(service)).toBe('Suite');
  });
});

test('a map that the service refuses: the choice says what to do', async ({ page, service }) => {
  await open(page);
  service.fate = ({ name }) => (name === 'PATCH' ? 422 : 'served');
  await field(page).fill('Avec une carte');
  await online(page);
  await says(page, 'Non enregistré : refusé par MapStudio');
  await press(page, 'Choisir la version à garder');
  const dialog = page.getByRole('dialog', { name: 'Quelle version garder ?' });
  await expect(dialog).toContainText(/Une carte est refusée.*l’enregistrement reprendra.*trop grande/);
  await expectAccessible(page);
});

test.describe('a conflict', () => {
  test('is kept in a copy, with the keyboard only', async ({ page, service }) => {
    await openInConflict(page, service);
    await says(page, 'Non enregistré : modifiée ailleurs');
    await expect(field(page)).toHaveValue('Ma version');
    await expectAccessible(page);
    await button(page, 'Choisir la version à garder').press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Quelle version garder ?' });
    await expect(dialog).toBeVisible();
    await expectAccessible(page);
    // The focus is in the dialog and stays there.
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(button(page, 'Choisir la version à garder')).toBeFocused();
    await page.keyboard.press('Enter');
    await button(page, 'Garder ma version dans une copie').press('Enter');
    await says(page, /Vous travaillez maintenant dans la copie/);
    await expect(dialog).toHaveCount(0);
    await expect(field(page)).toHaveValue('Ma version');
    await expect(page.getByText(/^Enregistré/).first()).toBeFocused();
    expect(titleIn(service)).toBe('Changé ailleurs');
    expect([...service.definitions.keys()].map((id) => titleIn(service, id)).sort()).toEqual([
      'Changé ailleurs',
      'Ma version',
    ]);
  });
  test('a conflict after a newer version of the application was installed: the choice still opens', async ({
    page,
    service,
  }) => {
    const file = /\/assets\/ChoiceDialog-.*\.js/;
    const loaded = page.waitForResponse(file);
    await open(page);
    await loaded;
    await page.route(file, (route) => route.fulfill({ status: 404 }));
    elsewhere(service);
    await field(page).fill('Ma version');
    await says(page, 'Enregistré sur cet appareil');
    await online(page);
    await press(page, 'Reprendre ici');
    await button(page, 'Choisir la version à garder').press('Enter');
    await expect(page.getByRole('dialog', { name: 'Quelle version garder ?' })).toBeVisible();
  });
  test('a choice that cannot be loaded: said, and the same button tries again', async ({ page, service }) => {
    const file = /\/assets\/ChoiceDialog-.*\.js/;
    await page.route(file, (route) => route.abort());
    await openInConflict(page, service);
    const choose = button(page, 'Choisir la version à garder');
    await choose.press('Enter');
    await expect(page.getByRole('alert').last()).toContainText('Vérifiez votre connexion, puis réessayez');
    await expect(choose).toBeFocused();
    await expectAccessible(page);
    await page.unroute(file);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Quelle version garder ?' })).toBeVisible();
    await expect(page.getByText('Vérifiez votre connexion')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(choose).toBeFocused();
  });
  test('a copy whose answer is lost: said as it is, and nothing is given up', async ({ page, service }) => {
    await openInConflict(page, service);
    service.fate = ({ name }) => (name === 'POST /' ? 'lost' : 'served');
    await press(page, 'Choisir la version à garder');
    await press(page, 'Garder ma version dans une copie');
    await expect(page.getByRole('alert').last()).toContainText('elle existe peut-être déjà');
    await expectAccessible(page);
    expect(count(service, 'POST /')).toBe(1);
    await press(page, 'Annuler');
    await expect(field(page)).toHaveValue('Ma version');
    expect(await draftsOf(page)).toMatchObject([{ pending: [{}] }]);
  });
  test('two presses make one copy', async ({ page, service }) => {
    await openInConflict(page, service);
    await press(page, 'Choisir la version à garder');
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'POST /' ? answer.promise : 'served');
    // The keyboard: the button moves under the pointer when the copy begins.
    await button(page, 'Garder ma version dans une copie').press('Enter');
    await says(page, 'Copie en cours…');
    await page.keyboard.press('Enter');
    answer.resolve('served');
    await says(page, /Vous travaillez maintenant dans la copie/);
    expect(count(service, 'POST /')).toBe(1);
  });
  test('the version saved, only once it can be read', async ({ page, service }) => {
    await openInConflict(page, service);
    service.fate = () => 'unreachable';
    await press(page, 'Choisir la version à garder');
    await expect(page.getByRole('dialog')).toContainText('abandonne votre dernière modification');
    await press(page, 'Reprendre la version enregistrée');
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
      'n’a pas pu être lue : MapStudio ne répond pas',
    );
    await expectAccessible(page);
    expect(await draftsOf(page)).toMatchObject([{ pending: [{}] }]);
    await expect(field(page)).toHaveValue('Ma version');
    // Read, then out of reach.
    service.fate = ({ name }) => (name === 'GET' ? 'served' : 'unreachable');
    await press(page, 'Reprendre la version enregistrée');
    await expect(page.getByRole('alert')).toContainText('n’a pas pu être ouverte');
    await expect(page.getByText(/^Enregistré/)).toHaveCount(0);
    await expect(editable(page)).toHaveText('lecture seule');
    service.fate = () => 'served';
    await press(page, 'Réessayer');
    await expect(field(page)).toHaveValue('Changé ailleurs');
    await expect(editable(page)).toHaveText('modifiable');
  });
  test('undone here before an update, and changed elsewhere: says so', async ({ page, service }) => {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await field(page).fill('X');
    await field(page).fill('Bilan');
    await says(page, 'Enregistré sur cet appareil');
    await page.goto('/');
    await expect(heading(page)).toHaveText('Bibliothèque');
    // As the first version of the application would have left it.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const opening = indexedDB.open('mapstudio');
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const writing = opening.result.transaction('drafts', 'readwrite');
            writing.objectStore('drafts').openCursor().onsuccess = ({ target }) => {
              const cursor = (target as IDBRequest<IDBCursorWithValue | null>).result;
              if (!cursor) return;
              const { mentions: _, tables: __, ...definition } = cursor.value.base.definition;
              const base = { ...cursor.value.base, definition: { ...definition, schemaVersion: 1 } };
              cursor.update({ ...cursor.value, base });
            };
            writing.oncomplete = () => {
              opening.result.close();
              resolve();
            };
          };
        }),
    );
    service.fate = () => 'served';
    elsewhere(service);
    await page.goto(HOLDER);
    await expect(page.getByRole('alert')).toContainText('modifiée ailleurs depuis votre dernière visite');
    await expect(field(page)).toHaveValue('Bilan');
    await press(page, 'Choisir la version à garder');
    await press(page, 'Reprendre la version enregistrée');
    await expect(field(page)).toHaveValue('Changé ailleurs');
  });
  test('deleted elsewhere: only a copy is offered, and nothing is lost', async ({ page, service }) => {
    await open(page);
    await field(page).fill('Ma version');
    await says(page, 'Enregistré sur cet appareil');
    service.definitions.clear();
    await online(page);
    await expect(page.getByRole('alert')).toContainText('Cette infographie a été supprimée ailleurs');
    await expectAccessible(page);
    await press(page, 'Garder ma version');
    await expect(button(page, 'Reprendre la version enregistrée')).toHaveCount(0);
    await expect(page.getByRole('dialog')).not.toContainText('version enregistrée');
    await press(page, 'Garder ma version dans une copie');
    await says(page, /Vous travaillez maintenant dans la copie/);
    await expect(field(page)).toHaveValue('Ma version');
  });
  test('a copy that ends after the person has left leads nowhere', async ({ page, service }) => {
    await openInConflict(page, service);
    await press(page, 'Choisir la version à garder');
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'POST /' ? answer.promise : 'served');
    await press(page, 'Garder ma version dans une copie');
    await says(page, 'Copie en cours…');
    await page.evaluate(() => void dispatchEvent(new PopStateEvent('popstate')));
    await expect(heading(page)).toHaveText('Ailleurs');
    const created = page.waitForResponse((response) => response.request().method() === 'POST');
    answer.resolve('served');
    await (await created).finished();
    await page.waitForTimeout(200);
    expect(page.url()).toContain(HOLDER);
  });
  test('a change that the service refuses', async ({ page, service }) => {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 413 : 'served');
    await field(page).fill('Trop grand');
    await online(page);
    await expect(page.getByRole('alert')).toHaveText(
      /^Le service refuse vos dernières modifications. Elles sont conservées sur cet appareil./,
    );
    await expectAccessible(page);
  });
  test('a map that the service refuses: said, then saved with the next change', async ({ page, service }) => {
    await open(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 422 : 'served');
    await field(page).fill('Refusé');
    await online(page);
    await expect(page.getByRole('alert')).toContainText(
      'pour enregistrer vos dernières modifications. Elles sont conservées sur cet appareil.',
    );
    service.fate = () => 'served';
    await field(page).fill('Corrigé');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await online(page);
    await expect.poll(() => titleIn(service)).toBe('Corrigé');
  });
});

test.describe('a storage that refuses everything', () => {
  test.beforeEach(({ context }) =>
    context.addInitScript(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    }),
  );
  test('is said, and the browser asks before closing only while a change is written nowhere', async ({
    page,
    service,
  }) => {
    await open(page);
    const asked: string[] = [];
    page.on('dialog', async (dialog) => {
      asked.push(dialog.type());
      await dialog.dismiss();
    });
    await says(page, /^Cet appareil ne peut rien conserver/);
    await expectAccessible(page);
    await field(page).fill('Envoyé aussitôt');
    await expect.poll(() => titleIn(service)).toBe('Envoyé aussitôt');
    service.fate = () => 'unreachable';
    await field(page).fill('Écrit nulle part');
    await says(page, /^Non enregistré\. MapStudio ne répond pas/);
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toEqual(['beforeunload']);
    // The person stayed. Signing out asks as well.
    await press(page, 'Se déconnecter');
    await expect.poll(() => asked).toEqual(['beforeunload', 'confirm']);
    await expect(field(page)).toHaveValue('Écrit nulle part');
    service.fate = () => 'served';
    await online(page);
    await expect.poll(() => titleIn(service)).toBe('Écrit nulle part');
    await says(page, 'Enregistré à 10:00');
    await page.goto('/');
    await expect(heading(page)).toHaveText('Bibliothèque');
    expect(asked).toHaveLength(2);
  });
});

test.describe('the session', () => {
  test('signing out sends the last change, gives the lock back and leaves no content', async ({
    page,
    service,
  }) => {
    await open(page);
    await field(page).fill('Bilan annuel');
    await press(page, 'Se déconnecter');
    await expect(heading(page)).toHaveText('Connexion');
    expect(titleIn(service)).toBe('Bilan annuel');
    expect(service.find(ID).lock).toBeNull();
    expect(await draftsOf(page)).toEqual([{ tab: expect.any(String) }]);
  });
  test('expired, then signed in again: the same page, with its changes', async ({
    page,
    portal,
    service,
  }) => {
    await open(page);
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await field(page).fill('Bilan annuel');
    await online(page);
    await says(page, /^Enregistré sur cet appareil\. Votre session a expiré/);
    portal.oauth.options.failure = 'none';
    await press(page, 'Se reconnecter');
    // The address of the test page belongs to another document.
    await expect(heading(page)).toHaveText('Page introuvable');
    expect(page.url()).toContain(HOLDER);
    await page.reload();
    await expect(field(page)).toHaveValue('Bilan annuel');
    // Not « ouverte dans un autre onglet »: the other one was this page, before the sign-in.
    await expect(editable(page)).toHaveText('modifiable');
    await expect.poll(() => titleIn(service)).toBe('Bilan annuel');
  });
});

test.describe('the library', () => {
  test('lists the infographics, the newest first, with the time of the reader', async ({ page, service }) => {
    service.seed('00000000-0000-4000-8000-000000000002', titled('Plus ancien'));
    service.find('00000000-0000-4000-8000-000000000002').updatedAt = '2025-12-31T23:30:00.000Z';
    await signedIn(page);
    const items = page.getByRole('list', { name: 'Mes infographies' }).getByRole('listitem');
    await expect(items).toHaveText([
      /^BilanA4 portrait, modifiée à 08:42/,
      /^Plus ancienA4 portrait, modifiée le 1er janvier 2026 à 00:30/,
    ]);
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Bilan' }).press('Enter');
    await expect(page).toHaveURL(new RegExp(`/e/${ID}$`));
  });
  test('creates one in the format chosen, once, even with two presses', async ({ page, service }) => {
    service.definitions.clear();
    await signedIn(page);
    await says(page, /^Aucune infographie/);
    await expectAccessible(page);
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'POST /' ? answer.promise : 'served');
    await page.getByRole('combobox', { name: 'Format' }).selectOption('A3 paysage');
    await button(page, 'Page vide').dblclick();
    await says(page, 'Création en cours…');
    answer.resolve('served');
    await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
    expect(count(service, 'POST /')).toBe(1);
    const [created] = [...service.definitions.values()];
    expect(created?.definition.parameters.format).toBe('a3-landscape');
  });
  test('says that an infographic may exist when the answer is lost, and shows it', async ({
    page,
    service,
  }) => {
    service.definitions.clear();
    await signedIn(page);
    service.fate = ({ name }) => (name === 'POST /' ? 'lost' : 'served');
    await press(page, 'Page vide');
    await expect(page.getByRole('alert')).toContainText('existe peut-être déjà');
    await expect(page.getByRole('link', { name: 'Sans titre' })).toBeVisible();
    await expectAccessible(page);
    expect(count(service, 'POST /')).toBe(1);
  });
  test('says that nothing was created when the service refuses', async ({ page, service }) => {
    await signedIn(page);
    service.fate = ({ name }) => (name === 'POST /' ? 429 : 'served');
    await press(page, 'Page vide');
    await expect(page.getByRole('alert')).toContainText(
      'n’a pas été créée : MapStudio reçoit trop de demandes',
    );
  });
  test('a creation that ends after the person has left leads nowhere', async ({ page, service }) => {
    await signedIn(page);
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'POST /' ? answer.promise : 'served');
    await press(page, 'Page vide');
    await page.getByRole('link', { name: 'Bilan' }).click();
    await expect(heading(page)).toHaveText('Éditeur');
    const created = page.waitForResponse((response) => response.request().method() === 'POST');
    answer.resolve('served');
    await (await created).finished();
    await page.waitForTimeout(200);
    expect(page.url()).toMatch(new RegExp(`/e/${ID}$`));
  });
  test('a list that comes late erases neither the message of an action nor a newer list', async ({
    page,
    service,
  }) => {
    const [late, asked, answered] = Array.from({ length: 3 }, () => Promise.withResolvers<void>()) as [
      PromiseWithResolvers<void>,
      PromiseWithResolvers<void>,
      PromiseWithResolvers<void>,
    ];
    let first = true;
    await page.route(/\/api\/definitions(\?|$)/, async (route) => {
      if (route.request().method() !== 'GET' || !first) return route.fallback();
      first = false;
      const response = await route.fetch();
      asked.resolve();
      await late.promise;
      // The page may have given it up for the newer one.
      await route.fulfill({ response }).catch(() => {});
      answered.resolve();
    });
    await signedIn(page);
    await asked.promise;
    service.fate = ({ name }) => (name === 'POST /' ? 'lost' : 'served');
    await press(page, 'Page vide');
    await expect(page.getByRole('link', { name: 'Sans titre' })).toBeVisible();
    late.resolve();
    await answered.promise;
    await page.waitForTimeout(200);
    await expect(page.getByRole('alert')).toContainText('existe peut-être déjà');
    await expect(page.getByRole('link', { name: 'Sans titre' })).toBeVisible();
  });
  test('says that an infographic may exist, and reads the list again on request', async ({
    page,
    service,
  }) => {
    await signedIn(page);
    service.fate = ({ name }) => (name === 'POST /' ? 'lost' : 'unreachable');
    await press(page, 'Page vide');
    await expect(page.getByText(/existe peut-être déjà/)).toBeVisible();
    // The list is read again after the message: not before that has failed.
    await expect(button(page, 'Réessayer')).toBeVisible();
    service.fate = () => 'served';
    await press(page, 'Réessayer');
    await expect(page.getByRole('link', { name: 'Sans titre' })).toBeVisible();
    await expect(page.getByText(/existe peut-être déjà/)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(1);
  });
  test('a title of spaces still has a name, and a long word stays inside', async ({ page, service }) => {
    service.seed(ID, titled('   '));
    const long = '00000000-0000-4000-8000-000000000002';
    service.seed(long, titled('m'.repeat(200)));
    await signedIn(page);
    await expect(page.getByRole('link', { name: 'Sans titre' })).toBeVisible();
    await expect(button(page, 'Supprimer « Sans titre »')).toBeVisible();
    await page.setViewportSize({ width: 360, height: 700 });
    const isWider = () =>
      page.locator('main').evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(await isWider()).toBe(false);
    await press(page, `Supprimer « ${'m'.repeat(200)} »`);
    await says(page, /mmm » : déplacée dans la corbeille/);
    expect(await isWider()).toBe(false);
  });
  test.describe('late in the evening', () => {
    test.use({ fixedClock: false });
    test('gives the day once midnight has passed', async ({ page, service: _ }) => {
      await page.clock.install({ time: '2026-01-15T23:59:00+01:00' });
      await signedIn(page);
      await says(page, /modifiée à 08:42/);
      await page.clock.runFor(70_000);
      await says(page, /modifiée le 15 janvier 2026 à 08:42/);
    });
  });
  test('says that the service is silent, then reads again', async ({ page, service }) => {
    service.fate = () => 'unreachable';
    await signedIn(page);
    await expect(page.getByRole('alert')).toContainText('MapStudio ne répond pas');
    await expect(page.getByText(/^Aucune infographie/)).toHaveCount(0);
    await expectAccessible(page);
    service.fate = () => 'served';
    await press(page, 'Réessayer');
    await expect(page.getByRole('link', { name: 'Bilan' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    // Its button is gone.
    await expect(heading(page)).toBeFocused();
  });
});

test.describe('the editor', () => {
  const EDITOR = `/e/${ID}`;
  const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
  const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
  const linesOf = (page: Page, id: string) =>
    block(page, id)
      .locator('[data-line]')
      .evaluateAll((all) => all.map((one) => one.textContent));
  const text = (id: string, order: number, words: string): Block => ({
    id,
    mode: 'locked',
    alt: null,
    group: null,
    type: 'text',
    role: 'body',
    text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
    placement: { mode: 'grid', slot: 'main', order, span: null },
  });
  const LONG = 'Les ateliers ont rendu les objets réparés dans la semaine, sauf ceux qui attendaient. ';
  async function edit(page: Page): Promise<void> {
    await signedIn(page);
    await page.goto(EDITOR);
    await expect(button(page, 'Annuler (Ctrl+Z)')).toBeVisible();
  }
  const remove = async (page: Page, id: string) => {
    await page.locator(`[data-frame="${id}"]`).press('Delete');
    await expect(block(page, id)).toHaveCount(0);
  };
  test.beforeEach(({ service }) => {
    service.seed(ID, {
      ...titled('Bilan'),
      pages: [
        {
          id: 'page-1',
          grid: null,
          blocks: [
            text('intro', 0, LONG.repeat(3)),
            text('note', 1, 'À noter.'),
            // Under the others, so that they keep their width without it.
            { ...text('end', 0, 'Fin.'), placement: { mode: 'grid', slot: 'footer', order: 0, span: null } },
          ],
        },
      ],
    });
  });

  test('shows the infographic of the service, and keeps a change across a reload', async ({
    page,
    service,
  }) => {
    await edit(page);
    await expect(block(page, 'note')).toBeVisible();
    await says(page, /^Enregistré /);
    await expectAccessible(page);
    await remove(page, 'note');
    await page.reload();
    await expect(block(page, 'intro')).toBeVisible();
    await expect(block(page, 'note')).toHaveCount(0);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(2);
  });
  test('keeps a page added and its text across a reload at once', async ({ page, service }) => {
    await edit(page);
    await button(page, 'Ajouter une page').click();
    await button(page, 'Titre').click();
    await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
    await page.keyboard.type('La suite');
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(block(page, 'intro').first()).toBeVisible();
    await expect(page.getByText('Ouverte dans un autre onglet')).toHaveCount(0);
    await page.getByRole('option', { name: 'Page 2, La suite' }).click();
    await online(page);
    await expect
      .poll(() => JSON.stringify(service.find(ID).definition.pages.map(({ blocks }) => blocks.length)))
      .toBe('[3,1]');
  });
  test('keeps the last letters typed across a reload at once', async ({ page, service }) => {
    await edit(page);
    await page.getByRole('button', { name: 'Titre', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Texte', exact: true })).toBeFocused();
    await page.keyboard.type('La suite');
    await page.reload();
    await expect(block(page, 'intro').first()).toBeVisible();
    await expect(page.locator('[data-block]').filter({ hasText: 'La suite' }).first()).toBeVisible();
    await online(page);
    await expect.poll(() => JSON.stringify(service.find(ID).definition)).toContain('La suite');
  });
  // The browser orders nothing between the last requests of a page and the first ones of the next.
  test('a reload whose last requests arrive late: the change is there, and the page is still editable', async ({
    page,
    service,
  }) => {
    await edit(page);
    await says(page, /^Enregistré /);
    const [change, unlock] = [Promise.withResolvers<'served'>(), Promise.withResolvers<'served'>()];
    const held: string[] = [];
    service.fate = ({ name }) => {
      if (name === 'PATCH' && !held.includes(name)) {
        held.push(name);
        return change.promise;
      }
      if (name !== 'DELETE lock') return 'served';
      held.push(name);
      if (held.filter((each) => each === name).length === 1) return unlock.promise;
      // Chromium sends no other change to an address before the answer of the one on its way.
      change.resolve('served');
      return 'served';
    };
    await remove(page, 'note');
    await page.reload();
    await expect(block(page, 'intro')).toBeVisible();
    await expect(block(page, 'note')).toHaveCount(0);
    await expect(page.getByText('Ouverte dans un autre onglet')).toHaveCount(0);
    expect(held.toSorted()).toEqual(['DELETE lock', 'DELETE lock', 'PATCH']);
    // Too late: the lock is no longer that of the page that is gone.
    unlock.resolve('served');
    await remove(page, 'end');
    await online(page);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(1);
    expect(service.log).toHaveLength(2);
  });
  test('saves the lines of the page, and shows those saved', async ({ page, service }) => {
    await edit(page);
    await remove(page, 'note');
    await online(page);
    await expect.poll(() => service.find(ID).layout?.paragraphs.length).toBeGreaterThan(1);
    // Now that it has the width that the removed text left.
    const measured = await linesOf(page, 'intro');
    // As another browser may have cut it: the last word of a line goes down, one that is not cut by a hyphen.
    const lines = service.find(ID).layout?.paragraphs.find(({ lines }) => lines.length > 1)?.lines ?? [];
    const cut = lines.slice(0, -1).findIndex(({ runs }) => runs.length === 1);
    const [first, second] = [lines[cut]?.runs[0], lines[cut + 1]?.runs[0]];
    if (!first || !second) throw new Error('too short');
    const at = first.text.trimEnd().lastIndexOf(' ') + 1;
    second.text = first.text.slice(at) + second.text;
    first.text = first.text.slice(0, at);
    // Without the draft, whose lines come first.
    await page.goto('/');
    await expect(heading(page)).toHaveText('Bibliothèque');
    await press(page, 'Se déconnecter');
    await signIn(page);
    await expect(heading(page)).toHaveText('Bibliothèque');
    await page.goto(EDITOR);
    await expect(block(page, 'intro')).toBeVisible();
    const reopened = await linesOf(page, 'intro');
    expect(reopened[cut]).toBe(first.text);
    expect(reopened[cut]).not.toBe(measured[cut]);
    expect(reopened.join('')).toBe(measured.join(''));
    // The next change does not cut them again.
    await remove(page, 'end');
    await online(page);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(1);
    expect(service.find(ID).layout?.paragraphs[0]?.lines[cut]?.runs[0]?.text).toBe(first.text);
  });
  for (const missing of ['not there yet', 'failed'])
    test(`does not save the lines of a page whose data are ${missing}`, async ({ page, portal, service }) => {
      if (missing === 'failed') portal.down.layers = true;
      else
        portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
      await edit(page);
      await expect(block(page, 'note')).toBeVisible();
      await press(page, 'Chiffre clé');
      // With the block of its source.
      await expect(page.locator('[data-block]')).toHaveCount(5);
      if (missing === 'failed') await expect(button(page, 'Réessayer')).toBeVisible();
      await remove(page, 'note');
      await online(page);
      await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(4);
      // Those of the last whole page.
      expect(JSON.stringify(service.find(ID).layout)).toContain('À noter.');
    });
  test('saves the lines beside an indicator that is gone for good', async ({ page, portal, service }) => {
    portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
    await edit(page);
    await press(page, 'Chiffre clé');
    await expect(page.locator('[data-block]')).toHaveCount(5);
    portal.indicators = [];
    await page.reload();
    await expect(page.getByText('Cet indicateur n’est plus disponible.').first()).toBeVisible();
    await remove(page, 'note');
    await online(page);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(4);
    expect(JSON.stringify(service.find(ID).layout)).toContain('Fin.');
    expect(JSON.stringify(service.find(ID).layout)).not.toContain('À noter.');
  });
  test('read only, keeps the focus of the settings beside the page', async ({ context, page, portal }) => {
    // The year of a new block is not recorded.
    portal.before = ({ pathname }) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
    await edit(page);
    await press(page, 'Chiffre clé');
    await expect(settings(page).getByRole('heading', { level: 2 })).toBeFocused();
    const second = await context.newPage();
    await edit(second);
    await press(second, 'Reprendre ici');
    await expect(second.getByRole('button', { name: 'Chiffre clé', exact: true })).toBeVisible();
    // The first one learns it at its next change.
    const label = settings(page).getByRole('textbox', { name: 'Libellé' });
    await label.fill('Visites');
    await says(page, /^Lecture seule : ouverte ailleurs, /);
    await expect(label).toHaveCount(0);
    await expect(settings(page)).toBeFocused();
    await expectAccessible(page);
  });
  test('a conflict: the version of the service replaces the page', async ({ page, service }) => {
    await edit(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 'unreachable' : 'served');
    await remove(page, 'note');
    await says(page, 'Enregistré sur cet appareil');
    await page.goto('/');
    await expect(heading(page)).toHaveText('Bibliothèque');
    service.fate = () => 'served';
    elsewhere(service);
    await page.goto(EDITOR);
    await expect(page.getByRole('alert')).toContainText('modifiée ailleurs');
    await expect(block(page, 'intro')).toBeVisible();
    await expect(block(page, 'note')).toHaveCount(0);
    await expectAccessible(page);
    await press(page, 'Choisir la version à garder');
    await press(page, 'Reprendre la version enregistrée');
    await expect(block(page, 'note')).toBeVisible();
    await remove(page, 'end');
    await online(page);
    await expect.poll(() => service.find(ID).definition.pages[0]?.blocks.length).toBe(2);
    expect(titleIn(service)).toBe('Changé ailleurs');
  });
  test('a copy opens at its own address', async ({ page, service }) => {
    await edit(page);
    service.fate = ({ name }) => (name === 'PATCH' ? 413 : 'served');
    await remove(page, 'note');
    await online(page);
    await press(page, 'Choisir la version à garder');
    await press(page, 'Garder ma version dans une copie');
    await says(page, /Vous travaillez maintenant dans la copie/);
    const copy = [...service.definitions.keys()].find((id) => id !== ID);
    await expect(page).toHaveURL(new RegExp(`/e/${copy}$`));
    await expect(block(page, 'intro')).toBeVisible();
    await expect(block(page, 'note')).toHaveCount(0);
  });
  test('says that it cannot be opened, and still lets the person sign out', async ({ page, service }) => {
    await signedIn(page);
    service.definitions.clear();
    await page.goto(EDITOR);
    await expect(page.getByRole('alert')).toContainText('n’existe pas, ou plus');
    await expectAccessible(page);
    await press(page, 'Se déconnecter');
    await expect(heading(page)).toHaveText('Connexion');
  });
  test('a lost session promises nothing that is not true', async ({ context, page, portal }) => {
    await context.addInitScript(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await edit(page);
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await remove(page, 'note');
    await expect(page.getByRole('alert')).toContainText('ne sont enregistrées nulle part');
    await expect(page.getByRole('alert')).not.toContainText('Votre travail est conservé');
  });
  test('a lost session says the same thing while the person works', async ({ page, portal }) => {
    await edit(page);
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await remove(page, 'note');
    await online(page);
    await expect(page.getByRole('alert')).toContainText('Votre travail est conservé');
    await page.evaluate(() => {
      const said = new Set<string>();
      const read = () => said.add(document.querySelector('[role=alert]')?.textContent ?? '');
      new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true });
      Object.assign(window, { said });
    });
    await remove(page, 'end');
    await remove(page, 'intro');
    await page.waitForTimeout(200);
    const said = await page.evaluate(() => [...(window as unknown as { said: Set<string> }).said]);
    expect(said).toEqual([expect.stringContaining('Votre travail est conservé')]);
  });
  test('the service is back: the page is replaced, and the focus stays beside it', async ({
    page,
    service,
  }) => {
    await edit(page);
    // The page that goes gives its lock back.
    service.fate = ({ name }) => (name === 'DELETE lock' ? 'served' : 'unreachable');
    await page.reload();
    await says(page, /^Lecture seule : MapStudio ne répond pas/);
    await button(page, 'Se déconnecter').focus();
    service.fate = () => 'served';
    await online(page);
    await expect(page.getByText(/^Enregistré /)).toBeFocused();
  });
  test('signing out asks once before it loses a change, whatever is pressed', async ({
    context,
    page,
    service,
  }) => {
    await context.addInitScript(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    const asked: string[] = [];
    let accepts = false;
    page.on('dialog', (dialog) => {
      asked.push(dialog.type());
      return accepts ? dialog.accept() : dialog.dismiss();
    });
    await edit(page);
    const answer = Promise.withResolvers<'unreachable'>();
    service.fate = ({ name }) => (name === 'PATCH' ? answer.promise : 'served');
    await remove(page, 'note');
    await press(page, 'Se déconnecter');
    await expect(page.getByText('Déconnexion…')).toBeVisible();
    await press(page, 'Se déconnecter');
    answer.resolve('unreachable');
    await expect(page.getByText('Déconnexion…')).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(asked).toEqual(['confirm']);
    await expect(block(page, 'intro')).toBeVisible();
    accepts = true;
    await press(page, 'Se déconnecter');
    await expect(heading(page)).toHaveText('Connexion');
    expect(asked).toEqual(['confirm', 'confirm']);
  });
  test('the library says that it is signing out', async ({ page, service }) => {
    await edit(page);
    const answer = Promise.withResolvers<'served'>();
    service.fate = ({ name }) => (name === 'DELETE lock' ? answer.promise : 'served');
    await page.evaluate(() => {
      history.pushState(null, '', '/');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(heading(page)).toHaveText('Bibliothèque');
    await press(page, 'Se déconnecter');
    await says(page, 'Déconnexion…');
    await expectAccessible(page);
    answer.resolve('served');
    await expect(heading(page)).toHaveText('Connexion');
  });
  test('signing out from the library leaves no content', async ({ page }) => {
    await edit(page);
    await remove(page, 'note');
    await online(page);
    await says(page, 'Enregistré à 10:00');
    await page.goto('/');
    await expect(heading(page)).toHaveText('Bibliothèque');
    expect(await draftsOf(page)).toMatchObject([{ base: {} }]);
    await press(page, 'Se déconnecter');
    await expect(heading(page)).toHaveText('Connexion');
    expect(await draftsOf(page)).toEqual([{ tab: expect.any(String) }]);
  });
});
