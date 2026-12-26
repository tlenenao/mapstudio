import type { Indicator, Subject, Zoning } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { answerQuery, type LayerRow } from '../../data/src/testing/layer.ts';
import { createFakeCatalogue, type FakeCatalogue } from '../src/admin/testing/catalogue.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible, listbox } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn } from './portal.ts';

const WORKSHOP: Subject = { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null };
const ZONE: Zoning = {
  ...{ id: 'zone', singular: 'zone', plural: 'Zones', codeField: 'code', nameField: 'name', parent: null },
  ...{ source: REPAIRS.source, denominators: [], hasShapes: false },
};
// In December 2025: the last whole month of the clock of the tests.
const ROWS: LayerRow[] = Array.from({ length: 12 }, (_, i) => ({
  ...{ OBJECTID: i + 1, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
  repaired_on: Date.UTC(2025, 11, 5 + i),
}));

/** The writes that reach the service, and what happens to them. */
type Fate = 'served' | 'silent' | 'answer lost';
/** `until`: what the publications and the trials wait for. */
type Service = FakeCatalogue & { fate: Fate; until: Promise<void> };

async function simulate(context: BrowserContext, portal: Portal): Promise<Service> {
  const service: Service = Object.assign(createFakeCatalogue(), {
    fate: 'served' as Fate,
    until: Promise.resolve(),
  });
  service.seed('subject', WORKSHOP);
  service.seed('indicator', REPAIRS);
  portal.settings = () => ({
    rights: service.rights,
    zonings: [ZONE],
    subjects: service.offered('subject'),
    indicators: service.offered('indicator'),
  });
  await context.route('**/api/catalogue/**', async (route) => {
    const request = route.request();
    const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    if (!portal.oauth.accessTokens.has(token))
      return route.fulfill({ status: 401, json: { error: 'unauthenticated' } });
    if (service.fate === 'silent') return route.abort();
    if (request.method() === 'POST') await service.until;
    const body = request.postData();
    const response = await service.fetch(request.url(), {
      method: request.method(),
      ...(body ? { body } : {}),
    });
    if (service.fate === 'answer lost' && request.method() === 'POST') {
      service.fate = 'served';
      return route.abort();
    }
    return route.fulfill({ status: response.status, json: await response.json() });
  });
  // The recordings only know 2024.
  await context.route(`${REPAIRS.source.layerUrl}/query`, async (route) => {
    if (portal.down.layers) return route.fallback();
    await service.until;
    const params = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
    const headers = { 'access-control-allow-origin': '*' };
    await route.fulfill({ headers, json: answerQuery(ROWS, params, { maxRecordCount: 1000 }) });
  });
  return service;
}
const test = served.extend<{ catalogue: Service }>({
  catalogue: [
    async ({ context, portal, service: _ }, use) => {
      await use(await simulate(context, portal));
    },
    { auto: true },
  ],
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const choice = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name });
const heading = (page: Page, name: string) => page.getByRole('heading', { name });
const says = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const last = (service: Service, id: string) => service.rows.filter((each) => each.id === id).at(-1);
const publications = (service: Service) => service.written.filter(({ path }) => !path.endsWith('/retire'));

async function open(page: Page, which: 'Sujets' | 'Indicateurs' = 'Sujets') {
  await page.goto('/admin');
  await signIn(page);
  await expect(heading(page, 'Gestion du catalogue')).toBeVisible();
  if (which === 'Indicateurs') await tab(page, which).click();
  await expect(page.getByRole('list', { name: which })).toBeVisible();
}
async function edit(page: Page, name: 'Atelier' | 'Réparations') {
  await open(page, name === 'Atelier' ? 'Sujets' : 'Indicateurs');
  await press(page, `Modifier « ${name} »`);
  await expect(heading(page, `Modifier « ${name} »`)).toBeFocused();
}
/** With the keyboard alone. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}
/** What the service is asked waits, until the function that this gives is called. */
function hold(service: Service): () => void {
  let release = () => {};
  service.until = new Promise((resolve) => {
    release = resolve;
  });
  return release;
}
const elsewhere = (service: Service, changes: Partial<Subject>) =>
  service.seed('subject', { ...WORKSHOP, version: 2, ...changes });

test.describe('the access', () => {
  test('without a right: no link, a page that says so, and nothing is written', async ({
    page,
    catalogue,
  }) => {
    catalogue.rights = [];
    await page.goto('/');
    await signIn(page);
    await expect(heading(page, 'Bibliothèque')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Gérer le catalogue' })).toHaveCount(0);
    await page.goto('/admin');
    await expect(heading(page, 'Vous n’avez pas accès à cet écran')).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expectAccessible(page);
    expect(catalogue.written).toEqual([]);
  });
  test('from the library, and back', async ({ page, portal }) => {
    await page.goto('/');
    await signIn(page);
    await page.getByRole('link', { name: 'Gérer le catalogue' }).click();
    await expect(heading(page, 'Gestion du catalogue')).toBeVisible();
    await page.getByRole('link', { name: 'Revenir à la bibliothèque' }).click();
    await expect(heading(page, 'Bibliothèque')).toBeVisible();
    await expectNoLeak(page, portal);
  });
  test('the tabs with the keyboard', async ({ page }) => {
    await open(page);
    await tab(page, 'Sujets').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Indicateurs')).toBeFocused();
    await expect(tab(page, 'Indicateurs')).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, 'Réparations')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(tab(page, 'Sujets')).toBeFocused();
    await expect(row(page, 'Atelier')).toBeVisible();
  });
  test('all the tabs fit in a narrow window', async ({ page, catalogue }) => {
    catalogue.rights = ['indicators', 'settings'];
    // A window of 640 pixels at a zoom of 200 %.
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page);
    await expect(page.getByRole('tab')).toHaveCount(7);
    for (const one of await page.getByRole('tab').all())
      expect((await one.boundingBox())?.width).toBeGreaterThan(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await test.info().attach('tabs', { body: await page.screenshot(), contentType: 'image/png' });
  });
  test('each tab, list and form, is accessible', async ({ page }) => {
    await open(page);
    await expectAccessible(page);
    await press(page, 'Créer un sujet');
    await press(page, 'Publier la version 1');
    await says(page, 'Remplissez ce champ.');
    await expectAccessible(page);
    await press(page, 'Fermer sans publier');
    await tab(page, 'Indicateurs').click();
    await expect(row(page, 'Réparations')).toBeVisible();
    await expectAccessible(page);
    await press(page, 'Modifier « Réparations »');
    await says(page, /^Couche lue/);
    await expectAccessible(page);
    await press(page, 'Fermer sans publier');
    await press(page, 'Créer un indicateur');
    await press(page, 'Essayer l’indicateur');
    await says(page, 'Remplissez ce champ.');
    await expectAccessible(page);
  });
});

test.describe('the forms, which come after the list', () => {
  const FORMS = /\/assets\/forms-.*\.js$/;
  test('that did not load: the focus goes to what says so, and the tab leads back to the list', async ({
    page,
  }) => {
    await page.route(FORMS, (route) => route.abort());
    await open(page);
    await press(page, 'Modifier « Atelier »');
    await expect(page.getByRole('alert')).toContainText('Le formulaire n’a pas pu être chargé.');
    await expect(page.locator(':focus')).toContainText('Le formulaire n’a pas pu être chargé.');
    await tab(page, 'Sujets').click();
    await expect(row(page, 'Atelier')).toBeVisible();
    await expect(heading(page, 'Sujets')).toBeFocused();
    await page.unroute(FORMS);
    await press(page, 'Modifier « Atelier »');
    await expect(heading(page, 'Modifier « Atelier »')).toBeFocused();
    // The same with a form, which asks first when something was typed.
    await field(page, 'Nom').fill('Atelier du port');
    await tab(page, 'Sujets').click();
    await press(page, 'Rester');
    await expect(field(page, 'Nom')).toHaveValue('Atelier du port');
    await tab(page, 'Sujets').click();
    await press(page, 'Quitter sans publier');
    await expect(row(page, 'Atelier')).toBeVisible();
  });
  test('are asked for before any press; one that is late keeps its place', async ({ page }) => {
    let come = () => {};
    const ready = new Promise<void>((resolve) => {
      come = resolve;
    });
    let asked = 0;
    await page.route(FORMS, async (route) => {
      asked++;
      await ready;
      await route.continue();
    });
    await open(page);
    await expect.poll(() => asked).toBe(1);
    // There before its text, or it may not be announced.
    const region = page.getByRole('tabpanel').getByRole('status').first();
    await region.evaluate((element) => element.setAttribute('data-before', ''));
    await press(page, 'Modifier « Atelier »');
    await expect(page.getByRole('tabpanel').locator('[data-before]')).toHaveText('Chargement…');
    await expect(page.getByRole('tabpanel').getByRole('status')).toHaveText('Chargement…');
    come();
    await expect(heading(page, 'Modifier « Atelier »')).toBeFocused();
  });
  test('that did not load say so, and what was typed comes back after a reload', async ({ page }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Atelier du port');
    await page.route(FORMS, (route) => route.abort());
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Le formulaire n’a pas pu être chargé.');
    await expectAccessible(page);
    page.once('dialog', (dialog) => dialog.dismiss());
    await tab(page, 'Indicateurs').click();
    await expect(tab(page, 'Sujets')).toHaveAttribute('aria-selected', 'true');
    await page.unroute(FORMS);
    await press(page, 'Recharger la page');
    await expect(field(page, 'Nom')).toHaveValue('Atelier du port');
  });
});

test.describe('an indicator', () => {
  test('is created with the keyboard alone, then offered in the editor', async ({ page, catalogue }) => {
    await open(page, 'Indicateurs');
    const type = async (name: string, text: string) => {
      await tabTo(page, field(page, name));
      await page.keyboard.type(text);
    };
    const pick = async (name: string, value: string) => {
      await tabTo(page, choice(page, name));
      for (let i = 0; i < 20 && (await choice(page, name).inputValue()) !== value; i++)
        await page.keyboard.press('ArrowDown');
      await expect(choice(page, name)).toHaveValue(value);
    };
    await tabTo(page, button(page, 'Créer un indicateur'));
    await page.keyboard.press('Enter');
    await expect(heading(page, 'Nouvel indicateur')).toBeFocused();
    await type('Nom', 'Délai moyen');
    await tabTo(page, field(page, 'Identifiant'));
    await expect(field(page, 'Identifiant')).toHaveValue('delai-moyen');
    await pick('Sujet', 'workshop');
    await type('Définition', 'Attente avant la réparation.');
    await type('Adresse de la couche', REPAIRS.source.layerUrl);
    await type('Nom de la source', 'Suivi des réparations');
    await says(page, /^Couche lue/);
    // Nothing computes these yet.
    for (const value of ['min', 'max', 'stddev'])
      await expect(choice(page, 'Calcul').locator(`option[value=${value}]`)).toHaveCount(0);
    await pick('Calcul', 'mean');
    await pick('Champ à calculer', 'wait_min');
    await tabTo(page, page.getByRole('radio', { name: 'Un champ de la couche donne la date' }));
    await page.keyboard.press('Space');
    await pick('Champ de la date', 'repaired_on');
    await pick('Ce que contient ce champ', 'day');
    await pick('Zones', 'zone_code');
    await type('Unité (facultatif)', 'min');
    await type('Chiffres après la virgule', '1');
    await pick('Peut-on additionner les valeurs ?', 'ratio');
    await pick('Sens d’une hausse', 'down-is-good');
    const radios = page.getByRole('group', { name: 'Protection des petits effectifs' }).getByRole('radio');
    // Nothing is chosen for the person.
    await expect(radios).toHaveCount(2);
    for (const radio of await radios.all()) await expect(radio).not.toBeChecked();
    await tabTo(page, radios.first());
    await page.keyboard.press('Space');
    await type('Seuil', '5');
    await says(page, 'Un autre indicateur lit cette couche : il sera protégé aussi.');
    await expect(button(page, 'Publier la version 1')).toHaveCount(0);
    await tabTo(page, button(page, 'Essayer l’indicateur'));
    await page.keyboard.press('Enter');
    const result = page.getByText(/^Essai terminé/);
    await expect(result).toContainText('Total : 5,0');
    await expect(result).toContainText('décembre 2025');
    await expect(result).toBeFocused();
    await tabTo(page, button(page, 'Publier la version 1'));
    await page.keyboard.press('Enter');
    await says(page, /« Délai moyen » : version 1 publiée/);
    await expect(heading(page, 'Indicateurs')).toBeFocused();
    expect(last(catalogue, 'delai-moyen')?.content).toMatchObject({
      version: 1,
      subject: 'workshop',
      measure: { kind: 'mean', field: 'wait_min' },
      date: { field: 'repaired_on', precision: 'day', finest: 'day' },
      entityFields: { zone: 'zone_code' },
      disclosureThreshold: 5,
    });
    expect(publications(catalogue)).toHaveLength(1);
    await page.reload();
    await expect(row(page, 'Atelier')).toBeVisible();
    await expect(page.getByText('Votre saisie non publiée est reprise.')).toHaveCount(0);
    await offers(page, ['Délai moyen', 'Réparations']);
  });
  /** What the editor offers, in a new infographic. */
  async function offers(page: Page, names: string[]) {
    await page.goto('/');
    await press(page, 'Page vide');
    await press(page, 'Chiffre clé');
    await page.getByRole('combobox', { name: 'Indicateur' }).click();
    await expect(listbox(page).getByRole('option')).toHaveText(names);
    await page.keyboard.press('Escape');
  }

  test('an empty answer: said under the field, which takes the focus, and nothing is lost', async ({
    page,
    catalogue,
  }) => {
    await edit(page, 'Réparations');
    await field(page, 'Définition').fill('');
    await field(page, 'Nom').fill('Réparations faites');
    await press(page, 'Essayer l’indicateur');
    await expect(field(page, 'Définition')).toBeFocused();
    await expect(field(page, 'Définition')).toHaveAccessibleDescription(/Remplissez ce champ\.$/);
    await says(page, 'L’essai n’a pas été lancé : corrigez les champs signalés.');
    await expect(field(page, 'Nom')).toHaveValue('Réparations faites');
    await field(page, 'Définition').fill('Vélos réparés.');
    await expect(field(page, 'Définition')).not.toHaveAccessibleDescription(/Remplissez/);
    expect(catalogue.written).toEqual([]);
  });
  test('a layer that does not answer: said, and its fields are typed', async ({ page, portal }) => {
    portal.down.layers = true;
    await edit(page, 'Réparations');
    await says(page, 'Le serveur de données ne répond pas. Écrivez les noms des champs, ou réessayez.');
    await expect(field(page, 'Champ de la date')).toHaveValue('repaired_on');
    await expectAccessible(page);
    portal.down.layers = false;
    await press(page, 'Réessayer');
    await expect(choice(page, 'Champ de la date')).toHaveValue('repaired_on');
  });
  test('an address without the number of a layer: said, and its fields are typed', async ({ page }) => {
    await edit(page, 'Réparations');
    await says(page, /^Couche lue/);
    await field(page, 'Adresse de la couche').fill('https://portal.example/server/FeatureServer');
    await says(page, /ne se termine pas par le numéro d’une couche/);
    await expect(field(page, 'Champ de la date')).toHaveValue('repaired_on');
  });
  test('the end of a trial is announced, and leaves the focus where the person took it', async ({
    page,
    catalogue,
  }) => {
    await edit(page, 'Réparations');
    const release = hold(catalogue);
    await press(page, 'Essayer l’indicateur');
    await field(page, 'Unité (facultatif)').focus();
    release();
    const result = page.getByRole('status').filter({ hasText: 'Essai terminé.' });
    await expect(result).toContainText('Les champs des zonages et des regroupements n’ont pas été essayés.');
    await expect(button(page, 'Publier la version 2')).toBeVisible();
    await expect(field(page, 'Unité (facultatif)')).toBeFocused();
  });
  test('a trial that fails does not show what the server says, and publishing then asks for another action', async ({
    page,
    catalogue,
  }) => {
    catalogue.seed('indicator', { ...REPAIRS, version: 2, measure: { kind: 'sum', field: 'gone' } });
    await edit(page, 'Réparations');
    await expect(choice(page, 'Champ à calculer')).toHaveValue('gone');
    await field(page, 'Nom').fill('Pièces');
    await press(page, 'Essayer l’indicateur');
    await says(page, /Un champ de cet indicateur n’existe pas dans la couche\./);
    await expect(button(page, 'Publier la version 3')).toHaveCount(0);
    // Any change asks for another trial.
    await field(page, 'Nom').fill('Pièces changées');
    await expect(button(page, 'Publier quand même')).toHaveCount(0);
    await press(page, 'Essayer l’indicateur');
    await press(page, 'Publier quand même');
    await says(page, 'Champs changés : Nom.');
    expect(last(catalogue, 'repairs')).toMatchObject({ version: 3 });
  });
  test('retired, it leaves the editor, then comes back', async ({ page, catalogue }) => {
    catalogue.seed('indicator', { ...REPAIRS, id: 'parts', name: 'Pièces' });
    await open(page, 'Indicateurs');
    await press(page, 'Retirer « Réparations »');
    await says(page, /« Réparations » est retiré/);
    await expect(row(page, 'Réparations')).toContainText('Retiré');
    await offers(page, ['Pièces']);
    await page.goto('/admin');
    await tab(page, 'Indicateurs').click();
    await press(page, 'Remettre « Réparations »');
    await says(page, /« Réparations » est remis/);
    await offers(page, ['Pièces', 'Réparations']);
  });
  test('published while retired, it stays so, and the person is told', async ({ page, catalogue }) => {
    await open(page, 'Indicateurs');
    await press(page, 'Retirer « Réparations »');
    await press(page, 'Modifier « Réparations »');
    await field(page, 'Nom').fill('Vélos réparés');
    await press(page, 'Essayer l’indicateur');
    await press(page, 'Publier la version 2');
    await says(page, /Il est toujours retiré/);
    expect(last(catalogue, 'repairs')).toMatchObject({ version: 2, retired: true });
  });
  test('what the service refuses is said on its field', async ({ page, portal, catalogue }) => {
    catalogue.seed('indicator', { ...REPAIRS, version: 2, entityFields: { gone: 'zone_code' } } as Indicator);
    await page.route('**/api/catalogue/indicator', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 400, json: { error: 'invalid', path: '/content/entityFields/gone' } })
        : route.fallback(),
    );
    await edit(page, 'Réparations');
    await field(page, 'Nom').fill('Vélos');
    await press(page, 'Essayer l’indicateur');
    await press(page, 'Publier la version 3');
    await expect(choice(page, 'gone')).toBeFocused();
    await expect(choice(page, 'gone')).toHaveAccessibleDescription(/MapStudio refuse cette réponse/);
    await expect(field(page, 'Nom')).toHaveValue('Vélos');
    await expectNoLeak(page, portal);
  });
  test('groupings are added and taken away with the focus', async ({ page }) => {
    await edit(page, 'Réparations');
    await says(page, /^Couche lue/);
    await press(page, 'Ajouter un regroupement');
    const added = page.getByRole('group', { name: 'Regroupement 3' });
    await expect(added.getByRole('textbox', { name: 'Nom du regroupement' })).toBeFocused();
    await page.keyboard.type('Type de panne');
    await page.keyboard.press('Tab');
    await expect(added.getByRole('textbox', { name: 'Identifiant' })).toHaveValue('type-de-panne');
    await press(page, 'Enlever : Regroupement 1');
    await expect(button(page, 'Ajouter un regroupement')).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Nom du regroupement' })).toHaveCount(2);
    await expect(page.getByRole('textbox', { name: 'Nom du regroupement' }).last()).toHaveValue(
      'Type de panne',
    );
    // The values of a grouping are a list inside the list: each has its own button, and its own items.
    const first = page.getByRole('group', { name: 'Regroupement 1' });
    const last = page.getByRole('group', { name: 'Regroupement 2' });
    for (const grouping of [first, last]) {
      await grouping.getByRole('button', { name: 'Ajouter une valeur' }).click();
      await expect(grouping.getByRole('textbox', { name: 'Valeur dans la couche' })).toBeFocused();
    }
    await last.getByRole('button', { name: 'Enlever : Valeur 1' }).click();
    await expect(last.getByRole('button', { name: 'Ajouter une valeur' })).toBeFocused();
  });
});

test.describe('what is typed is never lost', () => {
  test('published elsewhere: read again, then taken back', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    elsewhere(catalogue, { name: 'Ailleurs' });
    await press(page, 'Publier la version 2');
    await says(page, /Quelqu’un a publié la version 2 pendant votre saisie.*diffère par : Nom\./);
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await expectAccessible(page);
    await press(page, 'Voir la version publiée');
    await expect(field(page, 'Nom')).toHaveValue('Ailleurs');
    await press(page, 'Reprendre ma saisie');
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await press(page, 'Publier la version 3');
    await says(page, 'Champs changés : Nom.');
    expect(last(catalogue, 'workshop')).toMatchObject({ version: 3, content: { name: 'Ma saisie' } });
  });
  test('two other versions read since: what was typed comes back first', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    elsewhere(catalogue, { name: 'Ailleurs' });
    await press(page, 'Publier la version 2');
    await press(page, 'Voir la version publiée');
    await choice(page, 'Version').selectOption('1');
    await press(page, 'Revenir à la version 1');
    // `press` alone would not see that the form has changed.
    await expect(field(page, 'Nom')).toHaveValue('Atelier');
    await press(page, 'Reprendre ma saisie');
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await press(page, 'Reprendre ma saisie');
    await expect(field(page, 'Nom')).toHaveValue('Atelier');
    await press(page, 'Reprendre ma saisie');
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
  });
  test('an untouched form that closes leaves what another tab keeps', async ({ page, context }) => {
    const other = await context.newPage();
    await edit(other, 'Atelier');
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    await press(other, 'Fermer sans publier');
    await expect(row(other, 'Atelier')).toBeVisible();
    await page.reload();
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
  });
  test('taken back on an older version than the published one: said', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    elsewhere(catalogue, { name: 'Ailleurs' });
    await page.reload();
    await says(page, /part de la version 1, et la version 2 est publiée depuis/);
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
  });
  test('nobody leaves a publication on its way', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    const release = hold(catalogue);
    await press(page, 'Publier la version 2');
    await says(page, 'Publication en cours…');
    for (const leave of [
      tab(page, 'Indicateurs'),
      page.getByRole('link', { name: 'Revenir à la bibliothèque' }),
      button(page, 'Fermer sans publier'),
    ])
      await leave.click({ force: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(heading(page, 'Modifier « Atelier »')).toBeVisible();
    release();
    await says(page, /« Ma saisie » : version 2 publiée/);
  });
  test('an answer that comes once the screen is gone changes nothing', async ({ page, catalogue }) => {
    await page.goto('/');
    await signIn(page);
    await page.getByRole('link', { name: 'Gérer le catalogue' }).click();
    await press(page, 'Modifier « Atelier »');
    await field(page, 'Nom').fill('Ma saisie');
    const release = hold(catalogue);
    await press(page, 'Publier la version 2');
    await says(page, 'Publication en cours…');
    await page.goBack();
    await expect(heading(page, 'Bibliothèque')).toBeVisible();
    await page.goForward();
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    const answer = page.waitForResponse((response) => response.request().method() === 'POST');
    release();
    await answer;
    await page.reload();
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await press(page, 'Publier la version 2');
    await says(page, /« Ma saisie » : version 2 publiée/);
    expect(catalogue.rows.filter(({ id }) => id === 'workshop')).toHaveLength(2);
  });
  test('created, the answer lost, then corrected: a choice, and no second entry', async ({
    page,
    catalogue,
  }) => {
    await open(page);
    await press(page, 'Créer un sujet');
    await field(page, 'Nom').fill('Velos');
    catalogue.fate = 'answer lost';
    await press(page, 'Publier la version 1');
    await says(page, /La publication n’a pas été confirmée/);
    await field(page, 'Nom').fill('Vélos');
    await press(page, 'Publier la version 1');
    await says(page, /La version 1 est déjà publiée, sans doute par votre premier envoi/);
    await press(page, 'Garder ma saisie et remplacer');
    await press(page, 'Publier la version 2');
    await says(page, /« Vélos » : version 2 publiée/);
    expect(catalogue.rows.map(({ id, version }) => `${id}@${version}`)).toEqual(
      expect.arrayContaining(['velos@1', 'velos@2']),
    );
    expect(catalogue.rows).toHaveLength(4);
  });
  test('the same, with another identifier: no second entry either', async ({ page, catalogue }) => {
    await open(page);
    await press(page, 'Créer un sujet');
    await field(page, 'Nom').fill('Velos');
    catalogue.fate = 'answer lost';
    await press(page, 'Publier la version 1');
    await says(page, /La publication n’a pas été confirmée/);
    await field(page, 'Nom').fill('Vélos');
    await field(page, 'Identifiant').fill('velos-1');
    await press(page, 'Publier la version 1');
    await says(page, /La version 1 est déjà publiée, sans doute par votre premier envoi/);
    await press(page, 'Garder ma saisie et remplacer');
    await press(page, 'Publier la version 2');
    await says(page, /« Vélos » : version 2 publiée/);
    expect(catalogue.rows.map(({ id }) => id)).not.toContain('velos-1');
  });
  test('an identifier held by someone else, after a first try that never arrived: theirs stays', async ({
    page,
    catalogue,
  }) => {
    await open(page);
    await press(page, 'Créer un sujet');
    await field(page, 'Nom').fill('Workshop');
    catalogue.fate = 'silent';
    await press(page, 'Publier la version 1');
    await says(page, /La publication n’a pas été confirmée/);
    // Without an answer about the first try, nothing else is sent.
    await press(page, 'Publier la version 1');
    await says(page, /La publication n’a pas été confirmée/);
    expect(publications(catalogue)).toHaveLength(0);
    catalogue.fate = 'served';
    await press(page, 'Publier la version 1');
    await expect(field(page, 'Identifiant')).toBeFocused();
    await expect(field(page, 'Identifiant')).toHaveAccessibleDescription(/déjà pris/);
    await expect(button(page, 'Garder ma saisie et remplacer')).toHaveCount(0);
    await field(page, 'Identifiant').fill('workshop-2');
    await press(page, 'Publier la version 1');
    await says(page, /« Workshop » : version 1 publiée/);
    expect(catalogue.rows.filter(({ id }) => id === 'workshop')).toHaveLength(1);
    expect(last(catalogue, 'workshop')).toMatchObject({ version: 1, content: WORKSHOP });
  });
  test('a first try that never arrived, then a version of a colleague: theirs is not called ours', async ({
    page,
    catalogue,
  }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    catalogue.fate = 'silent';
    await press(page, 'Publier la version 2');
    await says(page, /La publication n’a pas été confirmée/);
    catalogue.fate = 'served';
    elsewhere(catalogue, { name: 'Ailleurs' });
    await press(page, 'Publier la version 2');
    await says(page, /Quelqu’un a publié la version 2 pendant votre saisie/);
    await expect(page.getByText(/votre premier envoi/)).toHaveCount(0);
  });
  test('published elsewhere: kept, and published over it', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    elsewhere(catalogue, { name: 'Ailleurs' });
    await press(page, 'Publier la version 2');
    await press(page, 'Garder ma saisie et remplacer');
    expect(last(catalogue, 'workshop')).toMatchObject({ version: 2 });
    await press(page, 'Publier la version 3');
    await says(page, /« Ma saisie » : version 3 publiée/);
  });
  test('an identifier already taken', async ({ page, catalogue }) => {
    await open(page);
    await press(page, 'Créer un sujet');
    await field(page, 'Nom').fill('Workshop');
    await press(page, 'Publier la version 1');
    await expect(field(page, 'Identifiant')).toBeFocused();
    await expect(field(page, 'Identifiant')).toHaveAccessibleDescription(/déjà pris/);
    expect(last(catalogue, 'workshop')).toMatchObject({ version: 1, content: WORKSHOP });
  });
  test('an answer lost: the second attempt publishes nothing twice', async ({ page, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    catalogue.fate = 'answer lost';
    await press(page, 'Publier la version 2');
    await says(page, /La publication n’a pas été confirmée/);
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await press(page, 'Publier la version 2');
    await says(page, /« Ma saisie » : version 2 publiée/);
    expect(last(catalogue, 'workshop')).toMatchObject({ version: 2 });
    expect(catalogue.rows.filter(({ id }) => id === 'workshop')).toHaveLength(2);
  });
  test('a session lost: signed in again, the form is as it was', async ({ page, portal, catalogue }) => {
    await edit(page, 'Atelier');
    await field(page, 'Nom').fill('Ma saisie');
    portal.oauth.accessTokens.clear();
    portal.oauth.options.failure = 'refused';
    await press(page, 'Publier la version 2');
    await says(page, /Votre session a expiré\. Votre travail est conservé\./);
    // Its write has just begun.
    await field(page, 'Description (facultatif)').press('a');
    await says(page, /Votre session a expiré\. Votre travail est conservé\./);
    portal.oauth.options.failure = 'none';
    await press(page, 'Se reconnecter');
    await says(page, 'Votre saisie non publiée est reprise.');
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await expectNoLeak(page, portal);
    await press(page, 'Publier la version 2');
    await says(page, /« Ma saisie » : version 2 publiée/);
    expect(publications(catalogue)).toHaveLength(1);
  });
  test('a reload, then the button « Back »', async ({ page }) => {
    await page.goto('/');
    await signIn(page);
    await page.getByRole('link', { name: 'Gérer le catalogue' }).click();
    await press(page, 'Créer un sujet');
    await field(page, 'Nom').fill('Ma saisie');
    await page.reload();
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    await page.goBack();
    await expect(heading(page, 'Bibliothèque')).toBeVisible();
    await page.goForward();
    await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
  });
  test('leaving asks, whatever the way', async ({ page }) => {
    await edit(page, 'Atelier');
    // Nothing typed, nothing to ask.
    await press(page, 'Fermer sans publier');
    await press(page, 'Modifier « Atelier »');
    await field(page, 'Nom').fill('Ma saisie');
    const dialog = page.getByRole('dialog', { name: 'Quitter sans publier ?' });
    for (const leave of [
      button(page, 'Fermer sans publier'),
      tab(page, 'Indicateurs'),
      page.getByRole('link', { name: 'Revenir à la bibliothèque' }),
    ]) {
      await leave.click();
      await expect(dialog).toBeVisible();
      await press(page, 'Rester');
      await expect(field(page, 'Nom')).toHaveValue('Ma saisie');
    }
    await tab(page, 'Indicateurs').click();
    await expectAccessible(page);
    await press(page, 'Quitter sans publier');
    await expect(row(page, 'Réparations')).toBeVisible();
    await expect(tab(page, 'Indicateurs')).toBeFocused();
    await page.reload();
    await expect(row(page, 'Atelier')).toBeVisible();
  });
});

test.describe('the versions', () => {
  test('are compared, and an old one fills the form without being published', async ({ page, catalogue }) => {
    elsewhere(catalogue, { name: 'Ateliers', description: 'Tous.' });
    await open(page);
    await press(page, 'Modifier « Ateliers »');
    await says(page, 'Changé depuis la version 1 : Nom, Description.');
    await press(page, 'Publier la version 3');
    await says(page, /Rien n’a changé depuis la version 2/);
    await choice(page, 'Version').selectOption('1');
    await says(page, 'Aucune version précédente à comparer.');
    await press(page, 'Revenir à la version 1');
    await expect(field(page, 'Nom')).toHaveValue('Atelier');
    expect(catalogue.written).toEqual([]);
    await press(page, 'Publier la version 3');
    await says(page, /« Atelier » : version 3 publiée/);
  });
  test('a raised threshold: what it changes is said first', async ({ page, catalogue }) => {
    const APPLIES = /Ce seuil s’appliquera aussi aux infographies existantes/;
    catalogue.rows.length = 0;
    catalogue.seed('subject', WORKSHOP);
    catalogue.seed('indicator', { ...REPAIRS, disclosureThreshold: 5 });
    await edit(page, 'Réparations');
    await field(page, 'Seuil').fill('4');
    await expect(page.getByText(APPLIES)).toHaveCount(0);
    await field(page, 'Seuil').fill('11');
    await says(page, APPLIES);
    await expectAccessible(page);
  });
  test('each version keeps its own threshold', async ({ page, catalogue }) => {
    catalogue.rows.length = 0;
    catalogue.seed('subject', WORKSHOP);
    catalogue.seed('indicator', { ...REPAIRS, disclosureThreshold: 5 });
    catalogue.seed('indicator', { ...REPAIRS, version: 2, disclosureThreshold: 11 });
    await edit(page, 'Réparations');
    await choice(page, 'Version').selectOption('1');
    await press(page, 'Revenir à la version 1');
    await expect(field(page, 'Seuil')).toHaveValue('5');
  });
  test('a version that cannot be read is not said to be missing', async ({ page, catalogue }) => {
    catalogue.rows.length = 0;
    catalogue.rows.push({ kind: 'subject', id: 'workshop', version: 1, retired: false, content: {} });
    elsewhere(catalogue, {});
    await edit(page, 'Atelier');
    await says(page, 'La version précédente n’a pas pu être lue : elle n’est pas comparée.');
  });
  test('one that the service cannot read is shown, and repaired by the next one', async ({
    page,
    catalogue,
  }) => {
    catalogue.rows.push({ kind: 'subject', id: 'broken', version: 4, retired: false, content: {} });
    await open(page);
    await expect(row(page, 'broken')).toContainText('MapStudio ne peut pas lire cette version.');
    await press(page, 'Réparer « broken »');
    await expect(heading(page, 'Réparer « broken »')).toBeFocused();
    await expect(field(page, 'Identifiant')).toHaveCount(0);
    await field(page, 'Nom').fill('Réparé');
    await press(page, 'Publier la version 5');
    await says(page, /« Réparé » : version 5 publiée/);
    expect(last(catalogue, 'broken')).toMatchObject({ version: 5, content: { name: 'Réparé' } });
  });
  test('without a projection for the maps of the zonings, the screen says which one serves', async ({
    page,
    portal,
  }) => {
    const { settings } = portal;
    const notice = page.getByText(/^Aucune projection n’est choisie/);
    portal.settings = () => ({ ...settings(), zonings: [{ ...ZONE, hasShapes: true }] });
    await open(page);
    await expect(notice).toBeVisible();
    await expectAccessible(page);
    portal.settings = () => ({ ...settings(), zonings: [{ ...ZONE, hasShapes: true }], projection: 3035 });
    await page.reload();
    await expect(row(page, 'Atelier')).toBeVisible();
    await expect(notice).toHaveCount(0);
  });
  test('a list that cannot be read is said, then read again', async ({ page, catalogue }) => {
    catalogue.fate = 'silent';
    await page.goto('/admin');
    await signIn(page);
    await expect(page.getByRole('alert')).toContainText('La liste n’a pas pu être lue');
    catalogue.fate = 'served';
    await press(page, 'Réessayer');
    await expect(row(page, 'Atelier')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});

test.describe('the policies of the layers', () => {
  const LAYER = REPAIRS.source.layerUrl;
  test.beforeEach(async ({ catalogue, context }) => {
    catalogue.rights = ['settings'];
    const headers = { 'access-control-allow-origin': '*' };
    const SERVICE = LAYER.replace(/\/\d+$/, '');
    const id = '0123456789abcdef0123456789abcdef';
    const item = {
      ...{ id, type: 'Feature Service' },
      title: 'Repair workshops',
      owner: 'demo',
      url: SERVICE,
    };
    await context.route('**/sharing/rest/search*', (route) =>
      route.fulfill({ headers, json: { total: 1, results: [item] } }),
    );
  });
  test('only for who may change the settings, from the library too', async ({ page }) => {
    await page.goto('/');
    await signIn(page);
    await page.getByRole('link', { name: 'Gérer le catalogue' }).click();
    await expect(page.getByRole('tab')).toHaveText([
      'Habillages',
      'Politiques des couches',
      'Transfert',
      'Journal',
      'Exploitation',
    ]);
    await tab(page, 'Politiques des couches').click();
    await says(page, /^Aucune politique pour l’instant/);
  });
  test('an indicator that is retired, or lowered since, is still to be signed for', async ({
    page,
    portal,
  }) => {
    const version = (id: string, name: string, disclosureThreshold: number | null, retired = false) => ({
      ...{ content: { ...REPAIRS, id, name, disclosureThreshold }, retired },
    });
    portal.versions = [
      version('repairs', 'Réparations', 7),
      version('repairs', 'Réparations', 11),
      version('old', 'Anciennes pannes', 5, true),
    ];
    await page.goto('/admin');
    await signIn(page);
    await tab(page, 'Politiques des couches').click();
    await press(page, 'Créer une politique');
    await field(page, 'Adresse de la couche').fill(LAYER);
    await says(page, /^Couche lue/);
    await press(page, 'Ajouter un accord');
    await page.getByRole('group', { name: 'Accord 1' }).getByRole('combobox', { name: 'Indicateur' }).click();
    for (const name of ['Réparations (seuil 11)', 'Anciennes pannes (seuil 5)'])
      await expect(page.getByRole('option', { name, exact: true })).toHaveCount(1);
    await expect(page.getByRole('option', { name: /seuil 7/ })).toHaveCount(0);
  });
  test('its fields come from the layer, each limit is asked for, and it is published', async ({
    page,
    portal,
    catalogue,
  }) => {
    await page.goto('/admin');
    await signIn(page);
    await tab(page, 'Politiques des couches').click();
    await press(page, 'Créer une politique');
    await press(page, 'Chercher');
    await press(page, 'Repair workshops');
    // The service is written: only the number of the layer is left to type.
    await expect(field(page, 'Adresse de la couche')).toBeFocused();
    await expect(field(page, 'Adresse de la couche')).toHaveValue(LAYER.replace(/\/\d+$/, ''));
    await expectAccessible(page);
    await says(page, /^Il manque le numéro de la couche/);
    await field(page, 'Adresse de la couche').press('End');
    await page.keyboard.type(`/${LAYER.split('/').at(-1)}`);
    await says(page, /^Couche lue/);
    await field(page, 'Identifiant').fill('repairs');
    await press(page, 'Publier la version 1');
    await says(page, 'Remplissez ce champ.');
    await expectAccessible(page);
    const limit = (name: string) => page.getByRole('group', { name, exact: true });
    await limit('Types de style').getByRole('radio', { name: 'Seulement ceux-ci' }).check();
    await says(page, 'Aucun type choisi : tous les types de style sont interdits.');
    await limit('Types de style').getByRole('checkbox', { name: 'Classes de couleurs' }).check();
    await limit('Couleurs').getByRole('radio', { name: 'Aucune limite' }).check();
    await limit('Taille des symboles').getByRole('radio', { name: 'Aucune limite' }).check();
    await limit('Champs des étiquettes').getByRole('radio', { name: 'Aucune limite' }).check();
    await limit('Champs des filtres').getByRole('radio', { name: 'Seulement ceux-ci' }).check();
    await limit('Champs des filtres')
      .getByRole('checkbox', { name: /^outcome / })
      .check();
    await expectAccessible(page);
    await press(page, 'Publier la version 1');
    await says(page, /« repairs » : version 1 publiée/);
    expect(last(catalogue, 'repairs')?.content).toEqual({
      ...{ id: 'repairs', version: 1, layer: LAYER, types: ['classes'], palettes: null, size: null },
      ...{ labelFields: null, filterFields: ['outcome'], expert: false, showsProtected: [] },
    });
    await press(page, 'Modifier « repairs »');
    await expect(heading(page, 'Modifier « repairs »')).toBeFocused();
    await expectNoLeak(page, portal);
  });
});
