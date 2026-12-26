import { PORTAL } from '@mapstudio/auth/testing';
import {
  CHARTER_SKIN,
  DEFAULT_CHARTER,
  type Definition,
  newDefinition,
  type OwnSkin,
  type Right,
  type Skin,
  type SlotId,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { createFakeCatalogue, type FakeCatalogue } from '../src/admin/testing/catalogue.ts';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const LOGO = '00000000-0000-4000-8000-0000000000aa';
const APP = '1'.repeat(32);
const DRAFT = '2'.repeat(32);
const HIDDEN = '3'.repeat(32);
const GROUPED = {
  id: APP,
  type: 'Web Experience',
  title: 'Suivi des ateliers',
  modified: Date.UTC(2025, 5, 3),
};
// Yellow: no text can be read in it.
const YELLOW = '#ffd400';
const ITEM = {
  theme: 'themes/workshop/',
  customTheme: { colors: { primary: YELLOW } },
  widgets: { one: { config: { text: 'Suivi des ateliers' } } },
};
const VARIABLES = {
  colors: { primary: '#2e6f57', secondary: '#b7bdb2', dark: '#23281f' },
  body: { bg: '#ffffff', color: '#23281f' },
  typography: { fontFamilyBase: 'Workshop Sans, sans-serif' },
};
const skinOf = (id: string, changes: Partial<Skin> = {}): Skin => ({
  ...{ id, version: 1, name: `Habillage ${id}`, base: 'institutional', charter: DEFAULT_CHARTER },
  ...changes,
});
const coloured = (primary: string) => ({
  ...DEFAULT_CHARTER,
  colors: { ...DEFAULT_CHARTER.colors, primary },
});

type Service = {
  catalogue: FakeCatalogue;
  own: Skin[];
  /** Those that somebody can read, whoever imported them. */
  readable: Skin[];
  rights: Right[];
  /** Everything that the service receives. */
  sent: { method: string; path: string; body: unknown }[];
  /** What the Portal is asked for, but for the sign-in. */
  asked: string[];
  hasBase: boolean;
};
async function simulate(context: BrowserContext, portal: Portal): Promise<Service> {
  const service: Service = {
    ...{ catalogue: createFakeCatalogue(['settings']), own: [], readable: [], rights: [] },
    ...{ sent: [], asked: [], hasBase: true },
  };
  const { catalogue } = service;
  portal.settings = () => ({
    ...{ rights: service.rights, ownSkins: service.own, indicators: [REPAIRS] },
    skins: catalogue.offered('skin'),
  });
  const isSignedIn = (headers: Record<string, string>) =>
    portal.oauth.accessTokens.has((headers['x-esri-authorization'] ?? '').replace(/^Bearer /, ''));
  await context.route('**/api/{skins,catalogue,assets}/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (!isSignedIn(request.headers()))
      return route.fulfill({ status: 401, json: { error: 'unauthenticated' } });
    const read = service.readable.find(({ id, version }) => pathname.endsWith(`/skin/${id}/${version}`));
    if (read)
      return route.fulfill({
        json: {
          ...{ kind: 'skin', id: read.id, version: read.version, retired: false },
          ...{ createdAt: '2026-01-01T00:00:00.000Z', content: read },
        },
      });
    if (pathname.endsWith(`/assets/${LOGO}`))
      return route.fulfill({
        json: {
          tag: 'svg',
          attributes: { viewBox: '0 0 10 10' },
          children: [{ tag: 'path', attributes: { d: 'M0 0H10V10Z' }, children: [] }],
        },
      });
    const method = request.method();
    const body = method === 'POST' ? request.postDataJSON() : null;
    service.sent.push({ method, path: pathname, body });
    if (pathname.includes('/catalogue/')) {
      const response = await catalogue.fetch(request.url(), {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return route.fulfill({ status: response.status, json: await response.json() });
    }
    const [, , , id = '', isPromotion] = pathname.split('/');
    if (method === 'DELETE') {
      service.own = service.own.filter((skin) => skin.id !== id);
      return route.fulfill({ status: 204 });
    }
    const skin = service.own.find((one) => one.id === id);
    if (isPromotion && skin) return route.fulfill({ status: 201, json: { ...skin, id: 'skin-1' } });
    return route.fulfill({ status: 404, json: { error: 'not-found' } });
  });
  for (const path of ['skins', 'assets'])
    await context.route(`**/api/${path}`, async (route) => {
      const request = route.request();
      if (!isSignedIn(request.headers()))
        return route.fulfill({ status: 401, json: { error: 'unauthenticated' } });
      const body = request.postDataJSON();
      service.sent.push({ method: request.method(), path: `/api/${path}`, body });
      if (path === 'assets') return route.fulfill({ status: 201, json: { id: LOGO, width: 10, height: 10 } });
      if (service.own.length >= 20) return route.fulfill({ status: 429, json: { error: 'quota' } });
      const skin: Skin = { ...(body as OwnSkin), id: `own-${crypto.randomUUID()}`, version: 1 };
      service.own = [...service.own, skin];
      return route.fulfill({ status: 201, json: skin });
    });
  // The Portal: a search, two items, their data, and the public files of the applications.
  const headers = { 'access-control-allow-origin': '*' };
  const refused = { error: { code: 400, message: 'Item does not exist or is inaccessible.' } };
  await context.route(`${PORTAL}/{sharing/rest/search,sharing/rest/content,apps}/**`, answer);
  await context.route(`${PORTAL}/sharing/rest/search?*`, answer);
  async function answer(route: import('@playwright/test').Route) {
    const request = route.request();
    if (request.method() === 'OPTIONS')
      return route.fulfill({ headers: { ...headers, 'access-control-allow-headers': '*' } });
    const { href, pathname, searchParams } = new URL(request.url());
    service.asked.push(href);
    const params = new URLSearchParams(request.postData() ?? '');
    if (pathname.startsWith(`${new URL(PORTAL).pathname}/apps/`)) {
      if (pathname.endsWith('/experience/'))
        return route.fulfill({
          headers,
          contentType: 'text/html',
          body: '<script src="../cdn/1234/a.js"></script>',
        });
      return service.hasBase
        ? route.fulfill({ headers, json: VARIABLES })
        : route.fulfill({ headers, status: 404, body: '' });
    }
    const [id, isData] = pathname.split('/content/items/')[1]?.split('/') ?? [];
    const words = searchParams.get('q') ?? params.get('q') ?? '';
    if (id === undefined)
      return route.fulfill({
        headers,
        json: {
          results: words.includes('introuvable')
            ? []
            : [GROUPED, { ...GROUPED, id: DRAFT, title: 'Brouillon' }],
        },
      });
    if (id === HIDDEN) return route.fulfill({ headers, json: refused });
    if (isData) return route.fulfill({ headers, json: id === DRAFT ? { __not_publish: true } : ITEM });
    return route.fulfill({ headers, json: { ...GROUPED, id } });
  }
  return service;
}
const test = served.extend<{ skins: Service }>({
  skins: [async ({ context, portal }, use) => use(await simulate(context, portal)), { auto: true }],
});

const placed = (id: string, slot: SlotId) =>
  ({
    id,
    mode: 'locked',
    alt: null,
    group: null,
    placement: { mode: 'grid', slot, order: 0, span: null },
  }) as const;
const seeded = (theme: string): Definition => {
  const definition = newDefinition('page-1');
  return {
    ...definition,
    parameters: { ...definition.parameters, theme, period: { kind: 'year', year: 2024 } },
    pages: [
      {
        id: 'page-1',
        grid: null,
        blocks: [
          {
            ...{ ...placed('title', 'banner'), type: 'text', role: 'title' },
            text: [{ kind: 'body', align: 'left', runs: [{ text: 'Les ateliers' }] }],
          },
          {
            ...{ ...placed('text', 'main'), type: 'text', role: 'body' },
            text: [{ kind: 'body', align: 'left', runs: [{ text: 'Un texte à lire' }] }],
          },
          // Its panel has a band of the main colour.
          dataBlock('kpi', 'figure', REPAIRS),
        ],
      },
    ],
  };
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const group = (page: Page) => page.getByRole('radiogroup', { name: 'Habillage' });
// On the page itself, and not in the list of the skins.
const painted = (page: Page, color: string) =>
  page.locator(`[data-block="figure"] [fill="${color}"]`).first();
const choice = (page: Page, name: string) => group(page).getByRole('radio', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Importer un thème' });
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.locator('[data-block="title"]')).toBeVisible();
  await expect(group(page)).toBeVisible();
}
async function startImport(page: Page) {
  await button(page, 'Importer un thème…').click();
  await expect(dialog(page).getByRole('heading', { name: 'Choisissez une application' })).toBeFocused();
}
/** With the keyboard alone. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test('a theme is imported, named and applied with the keyboard, and nothing of the application leaves', async ({
  page,
  portal,
  service,
  skins,
}) => {
  service.seed(ID, seeded('institutional@1'));
  await open(page);
  // From the list of the skins: in the page, the Tab key selects the blocks.
  await choice(page, 'Institutionnel').focus();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Importer un thème…')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { name: 'Choisissez une application' })).toBeFocused();
  const app = dialog(page).getByRole('button', { name: /Suivi des ateliers.*3 juin 2025/ });
  await expect(app).toBeVisible();
  await expectAccessible(page);
  await tabTo(page, app);
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByRole('heading', { name: 'Vérifiez le résultat' })).toBeFocused();
  // What is corrected, beside what the theme says.
  const primary = dialog(page).getByRole('listitem').filter({ hasText: 'Couleur principale' });
  await expect(primary).toContainText(/#ffd400 → #[0-9a-f]{6}/);
  await expect(primary).toContainText('Assombrie pour rester lisible.');
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'Police des textes' })).toContainText(
    'Workshop Sans devient Source Sans 3',
  );
  await expectAccessible(page);
  const name = dialog(page).getByRole('textbox', { name: 'Nom de l’habillage' });
  await expect(name).toHaveValue('');
  await tabTo(page, button(page, 'Enregistrer et appliquer'));
  await page.keyboard.press('Enter');
  await expect(name).toBeFocused();
  await expect(dialog(page)).toContainText('Écrivez un nom');
  await page.keyboard.type('Atelier jaune');
  const asked = skins.asked.length;
  await tabTo(page, button(page, 'Enregistrer et appliquer'));
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(choice(page, 'Atelier jaune')).toBeChecked();
  // The areas have the colour of the theme, and what is written on them can be read.
  await expect(painted(page, YELLOW)).toBeAttached();
  await expect(page.getByText(/contraste/i)).toHaveCount(0);
  await expectAccessible(page);
  expect(skins.asked).toHaveLength(asked);
  const [own] = skins.own;
  await expect
    .poll(async () => {
      await online(page);
      return service.find(ID).definition.parameters.theme;
    })
    .toBe(`${own?.id}@1`);
  expect(skins.sent).toEqual([
    {
      ...{ method: 'POST', path: '/api/skins' },
      body: { name: 'Atelier jaune', base: 'institutional', charter: expect.anything() },
    },
  ]);
  expect(JSON.stringify([skins.sent, service.find(ID).definition])).not.toMatch(
    new RegExp(`Suivi|${APP}|portal\\.example`),
  );
  await expectNoLeak(page, portal);
  // Found again, and undone in one step.
  await page.keyboard.press('Control+z');
  await expect(choice(page, 'Institutionnel')).toBeChecked();
});

test('what cannot be imported says why', async ({ page, service, skins }) => {
  service.seed(ID, seeded('editorial@1'));
  skins.hasBase = false;
  skins.own = Array.from({ length: 20 }, (_, i) => skinOf(`own-${i}`, { name: `Importé ${i}` }));
  await open(page);
  await startImport(page);
  const search = dialog(page).getByRole('textbox', { name: 'Titre ou identifiant de l’application' });
  await search.fill('introuvable');
  await expect(dialog(page).getByRole('status').first()).toContainText('Aucune application trouvée');
  await search.fill(HIDDEN);
  await expect(dialog(page).getByRole('alert').first()).toContainText(
    'Vous n’avez pas accès à cette application',
  );
  await search.fill('');
  // After an update, the file that reads the themes may be gone.
  const file = /\/assets\/charter-.*\.js/;
  await page.route(file, (route) => route.abort());
  await dialog(page)
    .getByRole('button', { name: /Suivi des ateliers/ })
    .click();
  await expect(dialog(page).getByRole('alert').first()).toContainText('Rechargez la page');
  await page.unroute(file);
  await dialog(page)
    .getByRole('button', { name: /Brouillon/ })
    .click();
  await expect(dialog(page).getByRole('alert').first()).toHaveText(
    'Publiez d’abord cette application, puis réessayez.',
  );
  // Without the variables of its base, the import goes on, and tells what is missing.
  await dialog(page)
    .getByRole('button', { name: /Suivi des ateliers/ })
    .click();
  await expect(dialog(page).getByRole('listitem').filter({ hasText: 'Police des textes' })).toContainText(
    'Absente du thème',
  );
  await dialog(page).getByRole('textbox').fill('Un de trop');
  await button(page, 'Enregistrer et appliquer').click();
  await expect(dialog(page).getByRole('alert')).toContainText('Vous avez déjà 20 habillages personnels');
  // One taken away leaves its place. Without the right, nobody gives a skin to everyone.
  await button(page, 'Choisir une autre application').click();
  await expect(button(page, 'Proposer à toute l’organisation : Importé 3')).toHaveCount(0);
  await button(page, 'Retirer : Importé 3').click();
  await expect(dialog(page)).toContainText('19 sur 20');
  await expectAccessible(page);
  await button(page, 'Annuler').click();
  await expect(choice(page, 'Importé 3')).toHaveCount(0);
  await expect(choice(page, 'Importé 4')).toHaveCount(1);
  expect(service.find(ID).definition.parameters.theme).toBe('editorial@1');
});

test('the person in charge gives their own skin to everyone', async ({ page, service, skins }) => {
  service.seed(ID, seeded('editorial@1'));
  skins.rights = ['settings'];
  skins.own = [skinOf('own-1', { name: 'Importé' })];
  await open(page);
  await startImport(page);
  await button(page, 'Proposer à toute l’organisation : Importé').click();
  await expect(dialog(page)).toContainText('« Importé » est proposé à toute l’organisation');
  expect(skins.sent.at(-1)).toEqual({ method: 'POST', path: '/api/skins/own-1/promote', body: {} });
});

test('an infographic keeps the version that it was made with, and the skin of someone else', async ({
  page,
  service,
  skins,
}) => {
  const RED = '#a01030';
  skins.catalogue.seed(
    'skin',
    skinOf(CHARTER_SKIN, { version: 2, name: 'Charte', charter: coloured('#106030') }),
  );
  skins.readable = [
    skinOf(CHARTER_SKIN, { name: 'Charte', charter: coloured(RED) }),
    skinOf('own-9', { name: 'Habillage personnel', charter: coloured('#7010a0') }),
  ];
  service.seed(ID, seeded(`${CHARTER_SKIN}@1`));
  await open(page);
  await expect(painted(page, RED)).toBeAttached();
  const older = group(page).getByRole('radio', { checked: true });
  await expect(older).toHaveAccessibleDescription(/Une version plus récente existe/);
  // The charter comes first.
  await expect(group(page).getByRole('radio').first()).not.toBeChecked();
  await expect(group(page).getByRole('radio').first()).toHaveAccessibleName('Charte');
  await expectAccessible(page);
  service.seed('00000000-0000-4000-8000-000000000002', seeded('own-9@1'));
  await page.goto('/e/00000000-0000-4000-8000-000000000002');
  await expect(choice(page, 'Habillage personnel')).toBeChecked();
  await expect(painted(page, '#7010a0')).toBeAttached();
  await expect(page.getByText('L’habillage de cette infographie n’est plus disponible')).toHaveCount(0);
});

test('a service that hiccups does not change the skin of a page, which waits for its own', async ({
  page,
  context,
  service,
  skins,
}) => {
  const VIOLET = '#7010a0';
  skins.readable = [skinOf('own-9', { charter: coloured(VIOLET) })];
  let isDown = true;
  await context.route('**/api/catalogue/skin/own-9/1', (route) =>
    isDown ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.fallback(),
  );
  service.seed(ID, seeded('own-9@1'));
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText(/n’a pas pu être lu.*ni affichée ni exportée/);
  await expect(button(page, 'Exporter…')).toHaveCount(0);
  await expect(page.getByText(/n’est plus disponible/)).toHaveCount(0);
  await expectAccessible(page);
  await button(page, 'Réessayer').click();
  await expect(page.getByRole('alert')).toBeVisible();
  isDown = false;
  // By itself.
  await expect(painted(page, VIOLET)).toBeAttached({ timeout: 20_000 });
  await expect(page.getByText(/n’a pas pu être lu/)).toHaveCount(0);
  await expect(button(page, 'Exporter…')).toBeVisible();
});

for (const [status, error, reason] of [
  [401, 'unauthenticated', 'Votre session a expiré'],
  [403, 'forbidden', 'MapStudio a refusé de lire l’habillage'],
] as const)
  test(`a skin that is refused with ${status} is not asked for again: the person signs in again`, async ({
    page,
    context,
    service,
    skins,
  }) => {
    const VIOLET = '#7010a0';
    skins.readable = [skinOf('own-9', { charter: coloured(VIOLET) })];
    let asked = 0;
    let isRefused = true;
    await context.route('**/api/catalogue/skin/own-9/1', (route) => {
      asked += 1;
      return isRefused ? route.fulfill({ status, json: { error } }) : route.fallback();
    });
    service.seed(ID, seeded('own-9@1'));
    await page.goto(`/e/${ID}`);
    await signIn(page);
    const alert = page.getByRole('alert').filter({ hasText: 'ni affichée ni exportée' });
    await expect(alert).toBeVisible();
    const first = asked;
    // Longer than before the first of the other tries.
    await page.waitForTimeout(3500);
    expect(asked).toBe(first);
    await expect(alert).toContainText(reason);
    await expect(alert).not.toContainText('réessaie');
    await expectAccessible(page);
    isRefused = false;
    // The Portal knows the person, and sends them back to the same page.
    await button(page, 'Se reconnecter').first().click();
    await expect(painted(page, VIOLET)).toBeAttached({ timeout: 20_000 });
    await expect(alert).toHaveCount(0);
  });

test('without the thresholds nor the skin, the page is closed with a single message', async ({
  page,
  context,
  service,
}) => {
  service.seed(ID, seeded('own-9@1'));
  await page.goto('/');
  await signIn(page);
  const link = page.locator(`a[href="/e/${ID}"]`).first();
  // The settings of the sign-in are read by now.
  await expect(link).toBeVisible();
  const outage = (route: Route) => route.fulfill({ status: 503, json: { error: 'unavailable' } });
  await context.route('**/api/settings', outage);
  await context.route('**/api/catalogue/skin/**', outage);
  await link.click();
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(1);
  await expect(page.getByText(/n’a pas pu être lu : MapStudio/)).toHaveCount(0);
  await expect(page.locator('[data-block]')).toHaveCount(0);
  await expect(button(page, 'Exporter…')).toHaveCount(0);
});

test('the form of a skin shows every colour that the page changes', async ({ page, skins }) => {
  skins.rights = ['settings'];
  await page.goto('/admin');
  await signIn(page);
  await button(page, 'Écrire la charte de l’organisation').click();
  const item = (text: RegExp) => page.getByRole('listitem').filter({ hasText: text });
  await page
    .getByRole('textbox', { name: 'Gris' })
    .fill(['#c0a0a0', '#b09090', '#a08080', '#909090', '#888888', '#808080'].join('\n'));
  await expect(item(/^Fonds, couleur 1 : ?#c0a0a0 → #[0-9a-f]{6}/)).toBeVisible();
  await expect(item(/^Traits, couleur 4 : ?#909090 → #[0-9a-f]{6}/)).toBeVisible();
  await expect(item(/^Textes discrets, couleur 3 : ?#a08080 → #[0-9a-f]{6}/)).toBeVisible();
  const series = page.getByRole('textbox', { name: 'Couleurs des graphiques' });
  await expect(page.getByText(/se ressemblent trop/)).toHaveCount(0);
  await series.fill(Array(8).fill('#ffd400').join('\n'));
  await expect(item(/^Couleur 1 : ?#ffd400 → #[0-9a-f]{6}/)).toBeVisible();
  await expect(page.getByText(/se ressemblent trop.* 1 et 5/)).toBeVisible();
  await expectAccessible(page);
});

test('a theme without a title font keeps the one of the style that is chosen', async ({
  page,
  service,
  skins,
}) => {
  service.seed(ID, seeded('institutional@1'));
  await open(page);
  await startImport(page);
  await dialog(page)
    .getByRole('button', { name: /Suivi des ateliers/ })
    .click();
  const font = dialog(page).getByRole('listitem').filter({ hasText: 'Police des titres' });
  await expect(font).toContainText('Workshop Sans devient Source Sans 3');
  await dialog(page).getByRole('radio', { name: 'Éditorial' }).click();
  await expect(font).toContainText('Workshop Sans devient Source Serif 4');
  await dialog(page).getByRole('radio', { name: 'Institutionnel' }).click();
  await dialog(page).getByRole('textbox').fill('Le mien');
  await button(page, 'Enregistrer et appliquer').click();
  await expect(dialog(page)).toBeHidden();
  expect(skins.own[0]?.charter.fonts.title).toBe('Source Sans 3');
});

test('the charter of the organisation is written with its logo, and new infographics have it', async ({
  page,
  service,
  skins,
}) => {
  skins.rights = ['settings'];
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
  await button(page, 'Écrire la charte de l’organisation').click();
  await expect(page.getByText('Identifiant').locator('..')).toContainText('charter');
  const accent = page.getByRole('textbox', { name: 'Accent' });
  await accent.fill('jaune');
  await button(page, 'Publier la version 1').click();
  await expect(accent).toBeFocused();
  await accent.fill(YELLOW);
  await expect(page.getByText(/#ffd400 → #[0-9a-f]{6}/)).toBeVisible();
  const choosing = page.waitForEvent('filechooser');
  await button(page, 'Choisir un logo').click();
  await (await choosing).setFiles({
    ...{ name: 'logo.svg', mimeType: 'image/svg+xml' },
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onclick="x()"><path d="M0 0H10V10Z"/></svg>',
    ),
  });
  await expect(page.getByRole('img', { name: 'Logo choisi' })).toBeVisible();
  // Cleaned like any other image.
  expect(JSON.stringify(skins.sent)).not.toContain('onclick');
  await expectAccessible(page);
  await button(page, 'Publier la version 1').click();
  await expect(page.getByText(/version 1 publiée/)).toBeVisible();
  const [charter] = skins.catalogue.offered('skin');
  expect(charter).toMatchObject({ id: CHARTER_SKIN, logo: LOGO, charter: { colors: { accent: YELLOW } } });
  await expect(button(page, 'Écrire la charte de l’organisation')).toHaveCount(0);

  await page.goto('/');
  await button(page, 'Page vide').click();
  await expect(page).toHaveURL(/\/e\//);
  const id = new URL(page.url()).pathname.split('/').at(-1) as string;
  expect(service.find(id).definition.parameters.theme).toBe(`${CHARTER_SKIN}@1`);
});

test('an image takes the logo of the organisation', async ({ page, service, skins }) => {
  skins.catalogue.seed('skin', skinOf(CHARTER_SKIN, { name: 'Charte', logo: LOGO }));
  service.seed(ID, seeded('editorial@1'));
  await open(page);
  await button(page, 'Image').focus();
  await page.keyboard.press('Enter');
  await button(page, 'Mettre le logo de l’organisation').click();
  await expect(button(page, 'Mettre le logo de l’organisation')).toHaveCount(0);
  await expect
    .poll(async () => {
      await online(page);
      return service.find(ID).definition.pages[0]?.blocks.find(({ type }) => type === 'image');
    })
    .toMatchObject({ asset: LOGO });
});

test('an earlier version of the page is compared in its own skin', async ({ page, service, skins }) => {
  const RED = '#a01030';
  skins.readable = [skinOf('own-9', { charter: coloured(RED) })];
  service.seed(ID, seeded('own-9@1'));
  await open(page);
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  const versions = page.getByRole('dialog', { name: 'Versions' });
  await versions.getByRole('textbox', { name: 'Nom de la version' }).fill('Janvier');
  await button(page, 'Nommer cette version').click();
  await expect(versions.getByRole('listitem')).toHaveCount(1);
  service.elsewhere(ID, [{ op: 'replace', path: '/parameters/theme', value: 'editorial@1' }]);
  // The page opens again without this skin.
  await page.reload();
  await expect(choice(page, 'Éditorial')).toBeChecked();
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  await versions.getByRole('button', { name: /^Comparer la version « Janvier »/ }).click();
  const drawn = (name: string | RegExp) =>
    versions.getByRole('figure', { name }).locator(`svg [fill="${RED}"]`);
  await expect(drawn(/^Janvier, le /).first()).toBeAttached();
  await expect(drawn('Page actuelle')).toHaveCount(0);
});

test('a version whose skin is gone says so when it is compared', async ({ page, service, skins }) => {
  skins.readable = [skinOf('own-9', { charter: coloured('#a01030') })];
  service.seed(ID, seeded('own-9@1'));
  await open(page);
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  const versions = page.getByRole('dialog', { name: 'Versions' });
  await versions.getByRole('textbox', { name: 'Nom de la version' }).fill('Janvier');
  await button(page, 'Nommer cette version').click();
  await expect(versions.getByRole('listitem')).toHaveCount(1);
  service.elsewhere(ID, [{ op: 'replace', path: '/parameters/theme', value: 'editorial@1' }]);
  skins.readable = [];
  await page.reload();
  await expect(choice(page, 'Éditorial')).toBeChecked();
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  await versions.getByRole('button', { name: /^Comparer la version « Janvier »/ }).click();
  await expect(versions.getByRole('figure', { name: 'Page actuelle' })).toBeVisible();
  await expect(versions.getByText(/n’est plus disponible/)).toHaveText(
    /« Janvier.* » : l’habillage de cette page n’est plus disponible/,
  );
  await expectAccessible(page);
});
