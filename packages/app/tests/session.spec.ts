import type { Page } from '@playwright/test';
import { expect, expectAccessible, test as guarded } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn, simulatePortal } from './portal.ts';

const test = guarded.extend<{ portal: Portal }>({
  portal: async ({ context, problems }, use) => {
    // After the guard: its routes come first.
    expect(problems).toEqual([]);
    await use(await simulatePortal(context));
  },
});
const HOLDER = '/tests/pages/session.html';
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const values = (page: Page) => page.getByTestId('values');
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const stored = (page: Page) => page.evaluate(() => sessionStorage.getItem('mapstudio.session'));
/** No answer: only the page can end these requests. */
const holdQueries = ({ pathname }: URL) => (pathname.endsWith('/query') ? new Promise(() => {}) : undefined);
/** The page of the tests, signed in. */
async function open(page: Page) {
  await page.goto(HOLDER);
  await signIn(page);
  // The address of the test page belongs to another document.
  await expect(title(page)).toHaveText('Page introuvable');
  await page.goto(HOLDER);
  await expect(title(page)).toHaveText('Session');
}

test('signs in, returns to the page, and leaves no code behind', async ({ page, portal, baseURL }) => {
  await page.goto('/e/some-id?x=1');
  await expect(title(page)).toHaveText('Connexion');
  await expectAccessible(page);
  await signIn(page);
  await expect(title(page)).toHaveText('Éditeur');
  await expect(page).toHaveURL(`${baseURL}/e/some-id?x=1`);
  expect(portal.addresses.some((address) => address.includes('/auth/callback?code='))).toBe(true);
  await expectNoLeak(page, portal);
  await page.goBack();
  await expect(title(page)).toHaveText('Éditeur');
  expect(page.url()).not.toMatch(/code|state/);
  await page.goForward();
  await expect(title(page)).toHaveText('Éditeur');
  expect(page.url()).not.toMatch(/code|state/);
});
test('waits for a slow Portal', async ({ page, portal }) => {
  const answer = Promise.withResolvers<void>();
  await page.goto('/');
  portal.before = ({ pathname }) => (pathname.endsWith('/token') ? answer.promise : undefined);
  await signIn(page);
  await expect(title(page)).toHaveText('Connexion en cours');
  await expectAccessible(page);
  answer.resolve();
  await expect(title(page)).toHaveText('Bibliothèque');
});
for (const failure of ['refused', 'denied'] as const)
  test(`says that the sign-in was refused (${failure}), then returns to the page asked for`, async ({
    page,
    portal,
    baseURL,
  }) => {
    await page.goto('/e/some-id');
    portal.oauth.options.failure = failure;
    await signIn(page);
    await expect(page.getByRole('alert')).toHaveText('Le Portal a refusé la connexion.');
    await expect(page).toHaveURL(`${baseURL}/auth/callback`);
    await expect(title(page)).toBeFocused();
    await expectAccessible(page);
    portal.oauth.options.failure = 'none';
    await signIn(page);
    await expect(title(page)).toHaveText('Éditeur');
  });
test('says it again when the sign-in cannot start twice', async ({ page, portal }) => {
  await page.goto('/');
  await expect(title(page)).toBeFocused();
  await page.evaluate(() => {
    crypto.subtle.digest = () => Promise.reject(new Error('no digest'));
  });
  await signIn(page);
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(/ne répond pas/);
  // A new element: a screen reader does not repeat one that stays the same.
  await alert.evaluate((element) => element.setAttribute('data-first', ''));
  await signIn(page);
  await expect(page.locator('[data-first]')).toHaveCount(0);
  await expect(alert).toHaveText(/ne répond pas/);
  await expectNoLeak(page, portal);
});
test('an address close to that of the return does not wait for ever', async ({ page, portal, baseURL }) => {
  await page.goto('/Auth/callback/?code=x&state=y');
  await expect(title(page)).toHaveText('Connexion');
  await expect(page).toHaveURL(`${baseURL}/`);
  await expectNoLeak(page, portal);
});
test('says that the service is silent, and goes on once it answers', async ({ page, portal }) => {
  portal.down.service = true;
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(/ne répond pas/);
  await expectAccessible(page);
  portal.down.service = false;
  await press(page, 'Réessayer');
  await expect(title(page)).toHaveText('Connexion');
});
test('a reload, or another address, keeps the session', async ({ page, portal }) => {
  await page.goto('/');
  await signIn(page);
  await expect(title(page)).toHaveText('Bibliothèque');
  for (let i = 0; i < 5; i++) {
    await page.reload();
    await expect(title(page)).toHaveText('Bibliothèque');
  }
  await page.goto('/e/some-id');
  await expect(title(page)).toHaveText('Éditeur');
  await expectNoLeak(page, portal);
});
test('a Portal that is silent on a reload is named', async ({ page, portal }) => {
  await page.goto('/');
  await signIn(page);
  await expect(title(page)).toHaveText('Bibliothèque');
  portal.oauth.options.failure = 'http-500';
  await page.reload();
  // After the attempts of the renewal, 4 seconds.
  await expect(page.getByRole('alert')).toHaveText(/^Le Portal ne répond pas/, { timeout: 10_000 });
  portal.oauth.options.failure = 'none';
  await press(page, 'Réessayer');
  await expect(title(page)).toHaveText('Bibliothèque');
});
test('a session that the Portal ends leaves the page and its work', async ({ page, portal, baseURL }) => {
  await open(page);
  await expect(values(page)).toHaveText('a 240');
  await press(page, 'Ajouter');
  portal.oauth.options.failure = 'refused';
  await press(page, 'Renouveler');
  await expect(page.getByTestId('session')).toHaveText('perdue');
  await expect(title(page)).toHaveText('Session');
  await expect(values(page)).toHaveText('a 240 | b 240');
  await expect(page).toHaveURL(`${baseURL}${HOLDER}`);
});
test('a duplicated tab signs in on its own, and the first one keeps its session', async ({
  page,
  portal,
}) => {
  await open(page);
  const before = await stored(page);
  const opening = page.waitForEvent('popup');
  // Without noopener: the browser copies sessionStorage, as when it duplicates a tab.
  await page.evaluate(() => void window.open('/tests/pages/schema.html'));
  const copy = await opening;
  await expect(copy.getByRole('main')).toHaveText(/^valid/);
  expect(await stored(copy)).toBe(before);
  await copy.goto(HOLDER);
  await expect(title(copy)).toHaveText('Connexion');
  expect(await stored(copy)).toBeNull();

  await press(page, 'Renouveler');
  await expect(page.getByTestId('session')).toHaveText('renouvelée');
  await signIn(copy);
  await expect(title(copy)).toHaveText('Page introuvable');
  await press(page, 'Renouveler');
  await expect(page.getByTestId('session')).toHaveText('renouvelée');
  await expect(values(page)).toHaveText('a 240');
  expect(portal.oauth.refreshTokens.size).toBe(2);
});
test('signs out: stops the requests, and leaves nothing', async ({ page, portal }) => {
  await open(page);
  await expect(values(page)).toHaveText('a 240');
  portal.before = holdQueries;
  const aborted = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/query'));
  const sent = page.waitForRequest(/\/query$/);
  await press(page, '2023');
  await expect(values(page)).toHaveText('a (240)');
  await sent;
  await press(page, 'Se déconnecter');
  await aborted;
  await expect(page.getByRole('status')).toHaveText(/session du Portal peut rester ouverte/);
  await expectAccessible(page);
  await expect.poll(() => portal.oauth.refreshTokens.size).toBe(0);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  await expect(title(page)).toHaveText('Connexion');
  await expectNoLeak(page, portal);
  await page.reload();
  await expect(title(page)).toHaveText('Connexion');
  await expect(page.getByRole('status')).toHaveCount(0);
});

test.describe('the data of the blocks', () => {
  test('are asked once for two equal blocks, and give the same Map until one changes', async ({
    page,
    portal,
  }) => {
    await open(page);
    await expect(values(page)).toHaveText('a 240');
    // One for the fingerprint, one for the value.
    expect(portal.queries).toHaveLength(2);
    const maps = await page.getByTestId('maps').textContent();
    for (let i = 1; i <= 3; i++) {
      await press(page, 'Dessiner');
      await expect(page.getByTestId('renders')).toHaveText(`${i}`);
    }
    await expect(page.getByTestId('maps')).toHaveText(maps ?? '');
    await press(page, 'Ajouter');
    await expect(values(page)).toHaveText('a 240 | b 240');
    expect(portal.queries).toHaveLength(2);
    await expectNoLeak(page, portal);
  });
  test('only keep the last of three quick changes', async ({ page, portal }) => {
    await open(page);
    await expect(values(page)).toHaveText('a 240');
    portal.before = holdQueries;
    const aborted: string[] = [];
    page.on('requestfailed', (request) => {
      aborted.push(new URLSearchParams(request.postData() ?? '').get('where') ?? '');
    });
    for (const year of ['2022', '2023']) {
      const sent = page.waitForRequest((request) => !!request.postData()?.includes(`${year}-01-01`));
      await press(page, year);
      await sent;
    }
    await expect(values(page)).toHaveText('a (240)');
    await press(page, '2024');
    await expect(values(page)).toHaveText('a 240');
    await expect.poll(() => aborted.filter((where) => /202[23]-01-01/.test(where)).length).toBe(2);
  });
  test('say what failed, then come back', async ({ page, portal }) => {
    portal.down.layers = true;
    await open(page);
    await expect(values(page)).toHaveText('a Le serveur de données ne répond pas.');
    portal.down.layers = false;
    await press(page, 'Réessayer');
    await expect(values(page)).toHaveText('a 240');
  });
  test('name an indicator that is gone', async ({ page, portal }) => {
    portal.indicators = [];
    await open(page);
    await expect(values(page)).toHaveText('a Cet indicateur n’est plus disponible.');
  });
});
