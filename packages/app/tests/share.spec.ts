import { type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { BrowserContext, Page } from '@playwright/test';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import type { FakeService } from '../src/persistence/testing/service.ts';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const SERVICES = 'https://portal.example/server/rest/services';
const groupId = (i: number) => i.toString(16).padStart(32, '0');
const GROUPS = ['Ateliers', 'Écoles', 'Vélos'].map((title, i) => ({ id: groupId(i + 1), title }));
type Item = { id: string; type: string; title: string; url: string; access: string; groups: string[] };
const item = (name: string, access: string, groups: string[] = []): Item => ({
  ...{ id: groupId(name.length + 500), type: 'Map Service', title: name, access, groups },
  url: `${SERVICES}/${name}/MapServer`,
});
const indicators = ['Repairs', 'Lamp', 'Chairs'].map(
  (name, i): Indicator => ({
    ...{ ...REPAIRS, id: `figure-${i}`, name },
    source: { layerUrl: `${SERVICES}/${name}/MapServer/0`, label: `Suivi ${name}` },
  }),
);

/** What the Portal says of the person, and of the items. Null: it does not answer. */
async function portalSays(
  context: BrowserContext,
  { groups, items }: { groups: object[] | null; items: Item[] | null },
): Promise<void> {
  const headers = { 'access-control-allow-origin': '*' };
  await context.route('**/portal/sharing/rest/community/self*', (route) =>
    groups ? route.fulfill({ headers, json: { username: 'demo', groups } }) : route.fulfill({ status: 503 }),
  );
  await context.route('**/portal/sharing/rest/search*', (route) => {
    if (!items) return route.fulfill({ status: 503, headers });
    const q = new URL(route.request().url()).searchParams.get('q')?.toLowerCase() ?? '';
    const group = /group:"([^"]+)"/.exec(q)?.[1];
    const results = items.filter(
      ({ title, groups }) => q.includes(`"${title.toLowerCase()}"`) && (!group || groups.includes(group)),
    );
    return route.fulfill({ headers, json: { results } });
  });
}
function seed(service: FakeService, changes: object = {}): void {
  const definition = newDefinition('page-1');
  definition.title = { mode: 'auto', text: 'Bilan' };
  for (const [i, indicator] of indicators.entries())
    pageOf(definition).blocks.push(dataBlock('kpi', `block-${i}`, indicator));
  service.seed(ID, definition);
  Object.assign(service.find(ID), changes);
}
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Partager « Bilan »' });
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const right = (page: Page, group: string) =>
  dialog(page).getByRole('combobox', { name: `Droit de « ${group} »` });
const shares = (service: FakeService) => service.find(ID).shares;
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'Partager « Bilan »' }).press('Enter');
  await expect(dialog(page)).toBeVisible();
}
const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });

test.beforeEach(({ portal }) => {
  portal.indicators = indicators;
});

test('each change is sent at once and can be undone; what the group lacks is named', async ({
  page,
  context,
  portal,
  service,
}) => {
  seed(service);
  await portalSays(context, {
    groups: GROUPS,
    items: [item('Repairs', 'shared', [groupId(1)]), item('Lamp', 'public'), item('Chairs', 'private')],
  });
  await open(page);
  await expect(dialog(page)).toContainText('Personne d’autre que vous ne la voit.');
  await expectAccessible(page);
  await button(page, 'Ajouter « Ateliers »').press('Enter');
  await expect(right(page, 'Ateliers')).toHaveValue('read');
  await expect(right(page, 'Ateliers')).toBeFocused();
  await expect(dialog(page).getByText('« Ateliers » peut consulter l’infographie.')).toBeVisible();
  await expect(dialog(page).getByText('Ce groupe n’a pas accès à : « Suivi Chairs ».')).toBeVisible();
  await expect(dialog(page).getByText(/tout le monde/i)).toHaveCount(0);
  expect(shares(service)).toEqual([{ group: groupId(1), canEdit: false }]);
  await expectAccessible(page);
  await shot(page, 'warning');

  await right(page, 'Ateliers').selectOption('Peut modifier');
  await expect(dialog(page).getByText('« Ateliers » peut modifier l’infographie.')).toBeVisible();
  expect(shares(service)).toEqual([{ group: groupId(1), canEdit: true }]);
  // Withdrawn, then given again with the same right.
  await button(page, 'Retirer « Ateliers »').press('Enter');
  await expect(dialog(page).getByText('« Ateliers » n’a plus accès à l’infographie.')).toBeVisible();
  await expect(right(page, 'Ateliers')).toHaveCount(0);
  expect(shares(service)).toEqual([]);
  await button(page, 'Annuler').press('Enter');
  await expect(right(page, 'Ateliers')).toHaveValue('edit');
  await expect.poll(() => shares(service)).toEqual([{ group: groupId(1), canEdit: true }]);
  await expect(button(page, 'Annuler')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: 'Bilan' })).toContainText(', partagée');
  await expectNoLeak(page, portal);
});
test('a Portal that does not say who reads the layers: not verified, and shared all the same', async ({
  page,
  context,
  service,
}) => {
  seed(service);
  await portalSays(context, { groups: GROUPS, items: null });
  await open(page);
  await button(page, 'Ajouter « Écoles »').click();
  await expect(
    dialog(page).getByText('Accès non vérifié pour : « Suivi Repairs », « Suivi Lamp », « Suivi Chairs ».'),
  ).toBeVisible();
  expect(shares(service)).toEqual([{ group: groupId(2), canEdit: false }]);
  await shot(page, 'unverified');
});
test('a person without a group is told whom to ask', async ({ page, context, service }) => {
  seed(service);
  await portalSays(context, { groups: [], items: [] });
  await open(page);
  await expect(dialog(page)).toContainText('Demandez à la personne qui gère le Portal');
  await expect(dialog(page).getByRole('searchbox')).toHaveCount(0);
  await expectAccessible(page);
});
test('many groups: found without their accents, and the twenty-first is refused', async ({
  page,
  context,
  service,
}) => {
  const groups = Array.from({ length: 25 }, (_, i) => ({ id: groupId(i + 1), title: `École ${i + 1}` }));
  seed(service, {
    ...{ shared: true, shares: groups.slice(0, 20).map(({ id }) => ({ group: id, canEdit: false })) },
  });
  await portalSays(context, { groups, items: [] });
  await open(page);
  await dialog(page).getByRole('searchbox', { name: 'Rechercher parmi vos groupes' }).fill('ecole 21');
  await button(page, 'Ajouter « École 21 »').click();
  await expect(dialog(page).getByRole('alert')).toContainText('avec 20 groupes au plus');
  expect(shares(service)).toHaveLength(20);
  expect(service.names()).not.toContain('PUT shares');
  await expectAccessible(page);
});
test('a change that fails is taken back, and says why; a group that was left can go', async ({
  page,
  context,
  service,
}) => {
  seed(service, { shared: true, shares: [{ group: groupId(99), canEdit: true }] });
  await portalSays(context, { groups: GROUPS, items: [] });
  await open(page);
  await expect(right(page, 'Groupe que vous avez quitté')).toHaveValue('edit');
  service.fate = ({ name }) => (name === 'PUT shares' ? 413 : 'served');
  await button(page, 'Ajouter « Vélos »').click();
  await expect(dialog(page).getByRole('alert')).toContainText(
    'Le partage n’a pas changé : MapStudio a refusé la demande',
  );
  await expect(right(page, 'Vélos')).toHaveCount(0);
  service.fate = () => 'served';
  await button(page, 'Retirer « Groupe que vous avez quitté »').click();
  await expect.poll(() => shares(service)).toEqual([]);
});
test('an answer that is lost: says that nobody knows, then reads the shares again', async ({
  page,
  context,
  service,
}) => {
  seed(service);
  await portalSays(context, { groups: GROUPS, items: [] });
  await open(page);
  await expect(dialog(page)).toContainText('les tableaux saisis à la main');
  const alert = dialog(page).getByRole('alert');
  // The change was made.
  service.fate = ({ name }) => (name === 'PUT shares' ? 'lost' : 'served');
  await button(page, 'Ajouter « Vélos »').click();
  await expect(alert).toContainText('La liste montre le partage tel qu’il est enregistré');
  await expect(right(page, 'Vélos')).toHaveValue('read');
  // It was not.
  service.fate = ({ name }) => (name === 'PUT shares' ? 'unreachable' : 'served');
  await button(page, 'Ajouter « Écoles »').click();
  await expect(right(page, 'Écoles')).toHaveCount(0);
  await expect(alert).toContainText('La liste montre le partage tel qu’il est enregistré');
  service.fate = ({ name }) => (name.endsWith('shares') ? 'unreachable' : 'served');
  await button(page, 'Retirer « Vélos »').click();
  await expect(alert).toContainText('Fermez cette boîte, puis rouvrez-la');
  await expect(right(page, 'Vélos')).toHaveValue('read');
});
