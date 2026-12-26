import { type Block, type BlockOf, type Definition, newDefinition, pageOf } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import type { FakeModels } from './models.ts';
import { signIn } from './portal.ts';
import { openWorkshop, WORKSHOP } from './workshop.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const GROUP = { id: 'a'.repeat(32), title: 'Ateliers' };
const at = (y: number, height = 25) =>
  ({
    mode: 'free',
    slot: null,
    density: null,
    rect: { x: 15, y, width: 80, height },
    rotation: 0,
    z: 0,
  }) as const;
const words = (id: string, text: string, y: number, height = 25): Block => ({
  ...{ id, type: 'text', role: 'body', mode: 'locked', alt: null, group: null, placement: at(y, height) },
  text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
});
function page(...more: Block[]): Definition {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Vélos de la zone' };
  Object.assign(definition.parameters, {
    ...{ subject: WORKSHOP, period: { kind: 'last-complete', unit: 'month' } },
  });
  const total = { ...dataBlock('kpi', 'total', LOCATED), placement: at(30, 40) } as Block;
  pageOf(definition).blocks.push(total, ...more);
  return definition;
}
const LONG =
  'Les réparations de l’atelier ont progressé grâce à l’élargissement des horaires, et à l’accueil de chaque personne.';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const box = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const sheet = (page: Page) => page.getByRole('region', { name: 'Page', exact: true });
async function openEditor(page: Page, id = ID) {
  await page.goto(`/e/${id}`);
  await signIn(page);
  await expect(sheet(page)).toBeVisible();
}
const panel = (page: Page) => page.getByRole('dialog', { name: 'Enregistrer comme modèle' });
async function openPanel(page: Page) {
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Enregistrer comme modèle…' }).click();
  await expect(panel(page).getByRole('textbox', { name: 'Nom' })).toBeVisible();
}
const saved = (page: Page) => panel(page).getByRole('status').filter({ hasText: 'est enregistré' });
const inGroup = (context: BrowserContext) =>
  context.route('**/portal/sharing/rest/community/self*', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { username: 'demo', groups: [GROUP] },
    }),
  );

test('from a model: two fields already filled, and one click makes the page', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  models.seed(page(), { name: 'Fiche de zone', description: 'Le mois, en une page.' });
  await tab.goto('/new');
  await signIn(tab);
  await expect(title(tab)).toHaveText('Ce que vous voulez montrer');
  await expect(tab.getByRole('heading', { name: 'Partir d’un modèle' })).toBeVisible();
  await expectAccessible(tab);
  await tab.getByRole('link', { name: /Fiche de zone/ }).click();
  await expect(title(tab)).toHaveText('Fiche de zone');
  await expect(title(tab)).toBeFocused();
  await expect(box(tab, 'Découpage')).toBeVisible();
  await expect(box(tab, 'Période').locator('option:checked')).toHaveText('Dernier mois complet');
  await expect(button(tab, 'Créer')).toBeEnabled();
  await expectAccessible(tab);

  await box(tab, 'Découpage').selectOption('zone');
  await box(tab, 'Zone').fill('Cob');
  await tab.getByRole('option', { name: 'Cobalt' }).click();
  await box(tab, 'Période').selectOption({ label: 'Dernière année complète' });
  await button(tab, 'Créer').click();
  await expect(tab).toHaveURL(/\/e\/[^/]+$/);
  await expect(sheet(tab)).toBeVisible();
  const [made] = [...service.definitions.values()];
  expect(made?.definition.parameters).toMatchObject({
    ...{ entity: { level: 'zone' }, period: { kind: 'last-complete', unit: 'year' } },
  });
});
test('a model that asks nothing: one click', async ({ page: tab, portal, models, service }) => {
  openWorkshop(portal);
  const id = models.seed(page(), { asks: [] });
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  await expect(tab.getByText('Rien à remplir')).toBeVisible();
  await expect(tab.getByRole('combobox')).toHaveCount(0);
  await button(tab, 'Créer').click();
  await expect(tab).toHaveURL(/\/e\/[^/]+$/);
  expect(service.definitions.size).toBe(1);
});
test('an indicator that is gone: another one is chosen already, and the page is whole', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const gone = { ...LOCATED, id: 'old-repairs', name: 'Anciennes réparations' };
  portal.versions = [{ content: gone, retired: true }];
  const lost = { ...dataBlock('kpi', 'lost', gone), placement: at(80, 40) } as Block;
  const id = models.seed(page(lost));
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  const choice = box(tab, 'À la place de « Anciennes réparations »');
  await expect(choice.locator('option:checked')).toHaveText(LOCATED.name);
  await expect(choice.locator('option').last()).toHaveText('Retirer ces blocs');
  await expect(button(tab, 'Créer')).toBeEnabled();
  await expectAccessible(tab);
  await button(tab, 'Créer').click();
  await expect(tab).toHaveURL(/\/e\/[^/]+$/);
  const [made] = [...service.definitions.values()];
  expect(made && pageOf(made.definition).blocks).toHaveLength(2);
  expect(JSON.stringify(made?.definition)).not.toContain('old-repairs');
});
test('a layer that is closed to the person: its indicator is replaced', async ({
  page: tab,
  portal,
  context,
  models,
}) => {
  openWorkshop(portal);
  const closed = 'https://portal.example/server/rest/services/Closed/FeatureServer/0';
  portal.indicators = [
    ...portal.indicators,
    { ...LOCATED, id: 'closed', name: 'Atelier fermé', source: { ...LOCATED.source, layerUrl: closed } },
  ];
  await context.route(`${closed}**`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { code: 403, message: 'no', details: [] } },
    }),
  );
  const shut = portal.indicators.at(-1) as typeof LOCATED;
  const lost = { ...dataBlock('kpi', 'lost', shut), placement: at(80, 40) } as Block;
  const id = models.seed(page(lost), { asks: [] });
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  const choice = box(tab, 'À la place de « Atelier fermé »');
  await expect(choice.locator('option:checked')).toHaveText(LOCATED.name);
  await expect(button(tab, 'Créer')).toBeEnabled();
});
test('a model that changed meanwhile is read again, and this is said', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const id = models.seed(page());
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  await expect(button(tab, 'Créer')).toBeEnabled();
  models.publish(id, { name: 'Fiche 2' });
  await button(tab, 'Créer').click();
  await expect(title(tab)).toHaveText('Fiche 2');
  await expect(tab.getByText('Ce modèle vient de changer')).toBeVisible();
  expect(service.definitions.size).toBe(0);
  await button(tab, 'Créer').click();
  await expect(tab).toHaveURL(/\/e\/[^/]+$/);
});
test('a model that is not there: said, with a way out', async ({ page: tab, portal, models: _ }) => {
  openWorkshop(portal);
  await tab.goto(`/new?model=${ID}`);
  await signIn(tab);
  await expect(tab.getByRole('alert')).toContainText('Ce modèle n’existe plus, ou il ne vous est pas ouvert');
  await expect(tab.getByRole('link', { name: 'Choisir un sujet' })).toHaveAttribute('href', '/new');
});
test('without a model, nothing is said of them; one can be deleted, and comes back', async ({
  page: tab,
  portal,
  models,
}) => {
  openWorkshop(portal);
  const read = () => tab.waitForResponse('**/api/models');
  const first = read();
  await tab.goto('/new');
  await signIn(tab);
  await expect(tab.getByRole('link', { name: /Atelier vélo/ })).toBeVisible();
  await first;
  await expect(tab.getByRole('heading', { name: 'Partir d’un modèle' })).toHaveCount(0);

  const id = models.seed(page());
  await tab.reload();
  await button(tab, 'Supprimer « Fiche »').click();
  await expect(tab.getByRole('link', { name: /Fiche/ })).toHaveCount(0);
  expect(models.kept.get(id)?.isDeleted).toBe(true);
  await button(tab, 'Annuler').click();
  await expect(tab.getByRole('link', { name: /Fiche/ })).toBeVisible();
  expect(models.kept.get(id)?.isDeleted).toBe(false);
});
test('the models ask for an indicator: each one may take the place of its own', async ({
  page: tab,
  portal,
  models,
}) => {
  openWorkshop(portal);
  const twin = { ...LOCATED, id: 'other-repairs', name: 'Autres réparations' };
  portal.indicators = [...portal.indicators, twin];
  const id = models.seed(page(), { asks: ['layers'] });
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  const choice = box(tab, `Données de « ${LOCATED.name} »`);
  await expect(choice.locator('option')).toContainText([LOCATED.name, 'Autres réparations']);
  await expect(choice.locator('option:checked')).toHaveText(LOCATED.name);
  await expect(box(tab, 'Découpage')).toHaveCount(0);
  await expect(box(tab, 'Période')).toHaveCount(0);
  await expect(button(tab, 'Créer')).toBeEnabled();
});

test('saved as a model: what stays is shown first, then it goes to a group', async ({
  page: tab,
  portal,
  context,
  models,
  service,
}) => {
  openWorkshop(portal);
  await inGroup(context);
  const cobalt = page(
    words('how', 'Comment lire la page', 80),
    words('said', 'Cobalt en tête', 120),
    words('law', 'Selon la charte de 2024', 160),
    {
      ...{
        id: 'code',
        type: 'qr',
        mode: 'locked',
        alt: null,
        group: null,
        url: 'https://workshop.example/1',
      },
      placement: {
        mode: 'free',
        slot: null,
        density: null,
        rect: { x: 120, y: 30, width: 30, height: 30 },
        rotation: 0,
        z: 0,
      },
    },
  );
  cobalt.parameters.entity = { level: 'zone', code: 'Z05' };
  service.seed(ID, cobalt);
  await openEditor(tab);
  await openPanel(tab);
  await expect(panel(tab).getByRole('textbox', { name: 'Nom' })).toHaveValue('Vélos de la zone');
  const kept = panel(tab).getByRole('list', { name: 'Textes gardés tels quels' }).getByRole('listitem');
  await expect(kept.filter({ hasText: 'Comment lire la page' })).not.toContainText('contient');
  await expect(kept.filter({ hasText: 'charte de 2024' })).toContainText('contient un chiffre');
  await expect(kept.filter({ hasText: 'Cobalt en tête' })).toContainText('contient le nom du lieu');
  await expect(panel(tab)).toContainText('Le code QR ne sera pas gardé');
  await expectAccessible(tab);
  // Only those who set the organisation up give it one.
  await expect(box(tab, 'Qui peut s’en servir').locator('option')).toHaveText([
    'Moi seulement',
    'Le groupe « Ateliers »',
  ]);
  await box(tab, 'Qui peut s’en servir').selectOption({ label: 'Le groupe « Ateliers »' });
  // The second half fails: only it is asked again.
  models.failing.push(/^PUT .*scope$/);
  await button(tab, 'Enregistrer').click();
  await expect(panel(tab).getByRole('alert')).toContainText(
    'Le modèle est enregistré, mais pour vous seulement',
  );
  await button(tab, 'Réessayer').click();
  await expect(saved(tab)).toContainText('« Vélos de la zone »');
  expect(models.calls).toMatchObject([
    { path: '/api/models', body: { definition: ID, revision: 1, asks: ['entity', 'period'] } },
    { method: 'PUT', body: { scope: 'group', group: GROUP.id } },
    { method: 'PUT', body: { scope: 'group', group: GROUP.id } },
  ]);
  expect(models.kept.size).toBe(1);
  expect(JSON.stringify([...models.kept.values()])).not.toContain('workshop.example');
});
test('a new version of a model: its own answers are there', async ({
  page: tab,
  portal,
  context,
  models,
  service,
}) => {
  openWorkshop(portal);
  await inGroup(context);
  const id = models.seed(page(), { name: 'Fiche de zone', description: 'Le mois', asks: ['period'] });
  models.seed(page(), { name: 'D’une autre personne', canEdit: false });
  service.seed(ID, page());
  await openEditor(tab);
  await openPanel(tab);
  await expect(panel(tab)).not.toContainText('code QR');
  await expect(box(tab, 'Modèle').locator('option')).toHaveText(['Nouveau modèle', 'Fiche de zone']);
  await box(tab, 'Modèle').selectOption('Fiche de zone');
  await expect(panel(tab).getByRole('textbox', { name: 'Description' })).toHaveValue('Le mois');
  await expect(panel(tab).getByRole('checkbox', { name: 'Le lieu' })).not.toBeChecked();
  await button(tab, 'Enregistrer').click();
  await expect(saved(tab)).toContainText('version 2');
  expect(models.kept.get(id)?.versions).toHaveLength(2);
});
for (const [name, height, isRefused] of [
  ['a blocking point stops a model of the organisation, and is named', 5, true],
  ['a page without one goes to the organisation', 60, false],
] as const)
  test(name, async ({ page: tab, portal, context, models, service }) => {
    openWorkshop(portal);
    const { settings } = portal;
    portal.settings = () => ({ ...settings(), rights: ['settings'] });
    await inGroup(context);
    service.seed(ID, page(words('long', LONG, 80, height)));
    await openEditor(tab);
    await openPanel(tab);
    await expect(button(tab, 'Enregistrer')).toBeEnabled();
    await box(tab, 'Qui peut s’en servir').selectOption({ label: 'Toute l’organisation' });
    if (isRefused) {
      await expect(panel(tab).getByRole('alert')).toContainText('texte trop long pour sa place');
      await expect(button(tab, 'Enregistrer')).toBeDisabled();
      await expectAccessible(tab);
      expect(models.calls).toEqual([]);
      return;
    }
    await expect(button(tab, 'Enregistrer')).toBeEnabled();
    await button(tab, 'Enregistrer').click();
    await expect(saved(tab)).toBeVisible();
    expect(models.calls.at(-1)?.body).toEqual({ scope: 'organisation', version: 1 });
  });

test('an infographic of an older version: taken, or left aside', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const id = models.seed(page(words('how', 'Première façon', 80)));
  const answers = { entity: null, period: { kind: 'last-complete', unit: 'year' }, layers: {} } as const;
  const old = page(words('how', 'Première façon', 80));
  Object.assign(pageOf(old).blocks[1] as Block, { mode: 'auto' });
  service.seed(ID, old);
  models.origins.set(ID, { model: id, version: 1, answers });
  const read = tab.waitForResponse('**/api/definitions/*/model', { timeout: 30_000 });
  await openEditor(tab);
  await read;
  await expect(button(tab, 'Ignorer')).toHaveCount(0);

  models.publish(id, {
    definition: page(words('how', 'Deuxième façon', 80), words('more', 'Un ajout', 120)),
  });
  await tab.reload();
  await expect(button(tab, 'Ignorer')).toBeVisible();
  await expectAccessible(tab);
  await button(tab, 'Mettre à jour').click();
  await expect(sheet(tab)).toContainText('Deuxième façon');
  await expect(sheet(tab)).toContainText('Un ajout');
  await expect(tab.getByText('La page suit maintenant la dernière version du modèle')).toBeVisible();
  await expect.poll(() => models.origins.get(ID)?.version).toBe(2);
  // What the next version is compared with.
  expect(models.origins.get(ID)?.answers.period).toEqual({ kind: 'last-complete', unit: 'month' });
  // The period of the page is still its own.
  expect(service.find(ID).definition.parameters.period).toEqual({ kind: 'last-complete', unit: 'month' });

  models.publish(id);
  const { revision } = service.find(ID);
  await tab.reload();
  await button(tab, 'Ignorer').click();
  await expect.poll(() => models.origins.get(ID)?.version).toBe(3);
  await expect(button(tab, 'Ignorer')).toHaveCount(0);
  expect(service.find(ID).revision).toBe(revision);
});
const focused = (tab: Page) => tab.evaluate(() => document.activeElement?.textContent ?? '');
const ANSWERS = { entity: null, period: { kind: 'last-complete', unit: 'month' }, layers: {} } as const;
/** The page of a person, who moved a figure and added three blocks, and the next version of its model. */
function older(service: FakeService, models: FakeModels): Definition {
  const id = models.seed(page(words('how', 'Première façon', 80)));
  const mine = page(
    words('how', 'Première façon', 80),
    words('own', 'Mon paragraphe', 120),
    {
      ...{ id: 'code', type: 'qr', mode: 'locked', alt: null, group: null },
      placement: at(240),
      url: 'https://x.example/',
    },
    { ...dataBlock('kpi', 'mine', LOCATED), mode: 'locked', placement: at(160, 40) } as Block,
  );
  Object.assign(pageOf(mine).blocks[0] as Block, { placement: at(200, 40) });
  service.seed(ID, mine);
  models.origins.set(ID, { model: id, version: 1, answers: ANSWERS });
  models.publish(id, { definition: page(words('how', 'Deuxième façon', 80)) });
  return mine;
}
const follows = 'La page suit maintenant la dernière version du modèle';
const undo = (tab: Page) => tab.getByRole('button', { name: /^Annuler/ });

test('the new version of a model keeps what the person did, and is offered again once undone', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const mine = older(service, models);
  await openEditor(tab);
  await button(tab, 'Mettre à jour').click();
  await expect(tab.getByText(follows)).toBeVisible();
  // The buttons are gone: the keyboard goes on from what is said.
  await expect.poll(() => focused(tab)).toContain(follows);
  const now = pageOf(service.find(ID).definition).blocks;
  expect(now.map(({ id }) => id)).toEqual(['total', 'how', 'own', 'code', 'mine']);
  for (const id of ['own', 'code', 'mine'])
    expect(now.find((one) => one.id === id)).toEqual(pageOf(mine).blocks.find((one) => one.id === id));
  expect(now[0]?.placement).toEqual(at(200, 40));
  await expect(sheet(tab)).toContainText('Deuxième façon');

  await undo(tab).click();
  await expect(button(tab, 'Mettre à jour')).toBeVisible();
  await expect(sheet(tab)).toContainText('Première façon');
  await expect.poll(() => models.origins.get(ID)?.version).toBe(1);
  expect(pageOf(service.find(ID).definition)).toEqual(pageOf(mine));
  await tab.reload();
  await button(tab, 'Mettre à jour').click();
  await expect(sheet(tab)).toContainText('Deuxième façon');
  await expect.poll(() => models.origins.get(ID)?.version).toBe(2);
});
test('the service did not hear that the model is followed: undone, then asked again, the page changes', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  older(service, models);
  await openEditor(tab);
  models.failing.push(/^PUT .*model$/);
  await button(tab, 'Mettre à jour').click();
  await expect(tab.getByText('La page n’a pas pu suivre le modèle')).toBeVisible();
  await undo(tab).click();
  await expect(sheet(tab)).toContainText('Première façon');
  await button(tab, 'Mettre à jour').click();
  await expect(tab.getByText(follows)).toBeVisible();
  await expect(sheet(tab)).toContainText('Deuxième façon');
  await expect.poll(() => models.origins.get(ID)?.version).toBe(2);
});
test('a version left aside: the keyboard goes on from the top of the editor', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  older(service, models);
  await openEditor(tab);
  await button(tab, 'Ignorer').focus();
  await tab.keyboard.press('Enter');
  await expect(button(tab, 'Ignorer')).toHaveCount(0);
  await expect(title(tab)).toBeFocused();
  expect(models.origins.get(ID)).toMatchObject({ version: 2, taken: 1 });
});
test('a tab that another one replaced leaves nothing aside: the next version still changes the page', async ({
  page: tab,
  context,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  older(service, models);
  const { model } = models.origins.get(ID) as { model: string };
  await openEditor(tab);
  await expect(button(tab, 'Ignorer')).toBeVisible();
  const other = await context.newPage();
  await openEditor(other);
  await button(other, 'Reprendre ici').click();
  await button(other, 'Mettre à jour').click();
  await expect(other.getByText(follows)).toBeVisible();
  await expect.poll(() => models.origins.get(ID)).toMatchObject({ version: 2, taken: 2 });
  await button(tab, 'Ignorer').click();
  await expect(
    tab.getByText('Ce choix n’a pas été enregistré : cette page est ouverte ailleurs.'),
  ).toBeVisible();
  expect(models.origins.get(ID)).toMatchObject({ version: 2, taken: 2 });
  models.publish(model, { definition: page(words('how', 'Troisième façon', 80)) });
  await other.reload();
  await button(other, 'Mettre à jour').click();
  await expect(sheet(other)).toContainText('Troisième façon');
});
test('a version left aside, the next one undone: what the model changed since comes with it', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  older(service, models);
  await openEditor(tab);
  await button(tab, 'Ignorer').click();
  await expect(button(tab, 'Ignorer')).toHaveCount(0);
  const { model, ...aside } = structuredClone(models.origins.get(ID)) as { model: string };
  models.publish(model, { definition: page(words('how', 'Troisième façon', 80)) });
  await tab.reload();
  await button(tab, 'Mettre à jour').click();
  await expect(tab.getByText(follows)).toBeVisible();
  await undo(tab).click();
  await expect(sheet(tab)).toContainText('Première façon');
  await expect.poll(() => models.origins.get(ID)).toMatchObject(aside);
  await tab.reload();
  await button(tab, 'Mettre à jour').click();
  await expect(sheet(tab)).toContainText('Troisième façon');
});
test('the pages that the person moved stay so in a new version', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const two = (said: string) => {
    const definition = page(words('how', said, 80));
    definition.pages.push({ id: 'page-2', grid: null, blocks: [words('second', said, 80)] });
    return definition;
  };
  const id = models.seed(two('Première façon'));
  service.seed(ID, two('Première façon'));
  models.origins.set(ID, { model: id, version: 1, answers: ANSWERS });
  models.publish(id, { definition: two('Deuxième façon') });
  await openEditor(tab);
  await tab.getByRole('option', { name: /^Page 1/ }).click();
  await button(tab, 'Avancer').click();
  await button(tab, 'Mettre à jour').click();
  await expect(tab.getByText(follows)).toBeVisible();
  await expect.poll(() => models.origins.get(ID)?.version).toBe(2);
  const { definition } = service.find(ID);
  expect(definition.pages.map((one) => one.id)).toEqual(['page-2', 'page-1']);
  expect(JSON.stringify(definition)).not.toContain('Première façon');
});
test('the model changes meanwhile: the place and the period that were chosen stay', async ({
  page: tab,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  const id = models.seed(page());
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  await box(tab, 'Découpage').selectOption('zone');
  await box(tab, 'Zone').fill('Cob');
  await tab.getByRole('option', { name: 'Cobalt' }).click();
  await box(tab, 'Période').selectOption({ label: 'Dernière année complète' });
  models.publish(id, { name: 'Fiche 2' });
  await button(tab, 'Créer').click();
  await expect(tab.getByText('Ce modèle vient de changer')).toBeVisible();
  await expect(box(tab, 'Zone')).toHaveValue('Cobalt');
  await expect(box(tab, 'Période').locator('option:checked')).toHaveText('Dernière année complète');
  await button(tab, 'Créer').click();
  await expect(tab).toHaveURL(/\/e\/[^/]+$/);
  const [made] = [...service.definitions.values()];
  expect(made?.definition.parameters).toMatchObject({
    ...{ entity: { level: 'zone' }, period: { kind: 'last-complete', unit: 'year' } },
  });
});
test('a deleted model comes back: pressed twice, or without an answer', async ({
  page: tab,
  portal,
  models,
}) => {
  openWorkshop(portal);
  const id = models.seed(page());
  await tab.goto('/new');
  await signIn(tab);
  const back = tab.getByText('Le modèle « Fiche » est de retour.');
  await button(tab, 'Supprimer « Fiche »').click();
  await button(tab, 'Annuler').dblclick();
  await expect(back).toBeVisible();
  // Nothing comes after it.
  await tab.waitForLoadState('networkidle');
  await expect(back).toBeVisible();
  expect(models.calls.filter(({ path }) => path.endsWith('/restore'))).toHaveLength(1);

  await button(tab, 'Supprimer « Fiche »').click();
  const losing = async (route: Route) => {
    await route.fetch();
    await route.abort();
  };
  await tab.route('**/restore', losing, { times: 1 });
  await button(tab, 'Annuler').click();
  await expect(back).toBeVisible();
  await expect(tab.getByRole('link', { name: /Fiche/ })).toHaveCount(1);
  expect(models.kept.get(id)?.isDeleted).toBe(false);
});
test('what a model leaves out is said before it is saved', async ({
  page: tab,
  context,
  portal,
  service,
}) => {
  openWorkshop(portal);
  await inGroup(context);
  const definition = page(words('how', 'Comment lire', 80));
  definition.title.text = 'Bilan 2025 des vélos';
  service.seed(ID, definition);
  await openEditor(tab);
  await openPanel(tab);
  await expect(panel(tab).getByText('Textes retirés')).toBeVisible();
  await expect(panel(tab).getByRole('list', { name: 'Textes retirés' })).toHaveText(
    '« Bilan 2025 des vélos »',
  );
  await expect(panel(tab).getByRole('list', { name: 'Textes gardés' })).not.toContainText('Bilan');
  await expectAccessible(tab);
});
test('the thresholds and the check are those of every page', async ({
  page: tab,
  context,
  portal,
  models,
  service,
}) => {
  openWorkshop(portal);
  await inGroup(context);
  const { settings } = portal;
  portal.settings = () => ({
    ...{ ...settings(), rights: ['settings'] },
    thresholds: [{ layer: LOCATED.source.layerUrl, threshold: 5 }],
  });
  const year = { ...dataBlock('kpi', 'year', LOCATED), placement: at(80, 40) } as BlockOf<'kpi'>;
  if (year.data.from === 'catalogue') year.data.request.period = { kind: 'last-complete', unit: 'year' };
  const two = page();
  two.pages.push({ id: 'page-2', grid: null, blocks: [year] });
  const id = models.seed(two, { asks: ['period'] });
  await tab.goto(`/new?model=${id}`);
  await signIn(tab);
  await expect(tab.getByText('un seuil de protection empêche')).toBeVisible();

  const long = page();
  long.pages.push({ id: 'page-2', grid: null, blocks: [words('long', LONG, 80, 5)] });
  service.seed(ID, long);
  await tab.goto(`/e/${ID}`);
  await openPanel(tab);
  await box(tab, 'Qui peut s’en servir').selectOption({ label: 'Toute l’organisation' });
  await expect(panel(tab).getByRole('alert')).toContainText('texte trop long pour sa place');
  await expect(button(tab, 'Enregistrer')).toBeDisabled();
});
