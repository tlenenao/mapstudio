import { type Ops, QUOTAS, type Quotas, quotaRequestSchema } from '@mapstudio/core';
import type { BrowserContext, Page } from '@playwright/test';
import { createFakeCatalogue } from '../src/admin/testing/catalogue.ts';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

type Measure = Ops['measures'][number];
const measure = (name: string, budget: number | null, p75: number | null, count = 40): Measure => ({
  ...{ name, count, budget, p75 },
  within: count === 0 || budget === null ? null : p75 !== null && p75 <= budget ? 0.98 : 0.6,
});
const NONE = [
  measure('open', 2000, null, 0),
  measure('interaction', 200, null, 0),
  measure('query', 1500, null, 0),
];
const FINE = [measure('open', 2000, 1000), measure('interaction', 200, 100), measure('query', 1500, 500)];

type Fate = 'served' | 'silent' | 'answer lost';
/** The supervision and the quotas of the service, in memory. */
async function simulate(context: BrowserContext) {
  const ops: Ops = {
    ...{ since: '2025-12-17', days: 30, exports: { running: 1 }, failures: [], databaseBytes: 1_250_000_000 },
    measures: [...FINE, measure('export-pdf', null, 10_000)],
  };
  const fake = {
    ops,
    quotas: [] as Quotas['quotas'],
    fate: 'served' as Fate,
    calls: [] as string[],
    // The service answers once it is over.
    held: Promise.resolve(),
  };
  const catalogue = createFakeCatalogue(['settings']);
  await context.route('**/api/catalogue/**', async (route) => {
    const response = await catalogue.fetch(route.request().url(), { method: route.request().method() });
    return route.fulfill({ status: response.status, json: await response.json() });
  });
  await context.route(/\/api\/(ops|quotas)$/, async (route) => {
    const request = route.request();
    fake.calls.push(`${request.method()} ${new URL(request.url()).pathname.slice(5)}`);
    await fake.held;
    if (fake.fate === 'silent') return route.abort();
    if (request.url().endsWith('/ops')) return route.fulfill({ json: fake.ops });
    if (request.method() === 'PUT') {
      const { username, kind, value } = quotaRequestSchema.parse(request.postDataJSON());
      const others = fake.quotas.filter((one) => one.username !== username || one.kind !== kind);
      fake.quotas = value === null ? others : [...others, { username, kind, value }];
      if (fake.fate === 'answer lost') {
        fake.fate = 'served';
        return route.abort();
      }
    }
    return route.fulfill({ json: { defaults: QUOTAS, quotas: fake.quotas } });
  });
  return fake;
}
const test = served.extend<{ fake: Awaited<ReturnType<typeof simulate>> }>({
  fake: [
    async ({ context, portal, service: _ }, use) => {
      portal.settings = () => ({ rights: ['settings'] });
      await use(await simulate(context));
    },
    { auto: true },
  ],
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tab = (page: Page) => page.getByRole('tab', { name: 'Exploitation' });
const rows = (page: Page, table: string) => page.getByRole('table', { name: table }).locator('tbody tr');
const speeds = (page: Page) => rows(page, 'Temps mesurés');
const quotas = (page: Page) => rows(page, 'Quotas en vigueur');
const says = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();
const fill = async (page: Page, name: string, value: string) => {
  await page.getByRole('textbox', { name: 'Nom de la personne (facultatif)' }).fill(name);
  await page.getByRole('textbox', { name: 'Limite' }).fill(value);
};
async function open(page: Page): Promise<void> {
  await page.goto('/admin');
  await signIn(page);
  await tab(page).click();
  await expect(page.getByRole('heading', { name: 'Exploitation' })).toBeVisible();
  await expect(speeds(page).first()).toBeVisible();
}

test('all is well: said in words, with the time of the reading, and nobody is named', async ({
  page,
  portal,
}, info) => {
  await open(page);
  await expect(speeds(page)).toHaveCount(4);
  for (const i of [0, 1, 2]) await expect(speeds(page).nth(i)).toContainText('Dans le budget de');
  await expect(speeds(page).nth(3)).toContainText('Pas de budget unique');
  await says(page, 'Aucun échec compté depuis le 17 décembre 2025.');
  await says(page, /^Lu à 10:00/);
  await says(page, /1 export en cours.*1,25 Go/);
  await expect(quotas(page)).toHaveText([/Tout le monde.*Exports par jour.*30/, /Tout le monde.*200/]);
  await expectAccessible(page);
  await info.attach('operations', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  // A window of 640 pixels at a zoom of 200 %.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expectNoLeak(page, portal);
});

test('the furthest from its budget comes first, and no measure is not a zero', async ({
  page,
  fake,
}, info) => {
  fake.ops.measures = [
    ...[measure('export-pdf', null, 60_000), measure('open', 2000, null, 0), measure('query', 1500, 1000)],
    measure('interaction', 200, 300),
  ];
  fake.ops.failures = [
    { name: 'error-editor', count: 2 },
    { name: 'export-failed-busy', count: 12 },
    { name: 'export-failed-later', count: 1 },
  ];
  await open(page);
  await expect(speeds(page).nth(0)).toContainText(/Geste.*300 ms.*Au-delà du budget de 200 ms/);
  await expect(speeds(page).nth(1)).toContainText('Dans le budget de 1,5 s');
  await expect(speeds(page).nth(3)).toContainText('Pas encore de mesure');
  await expect(speeds(page).nth(3)).not.toContainText(/0/);
  // The most frequent first. A name that this page does not know is shown as it is.
  await expect(rows(page, 'Échecs comptés')).toHaveText([
    /Export.*12/,
    /Erreur.*éditeur.*2/,
    /export-failed-later.*1/,
  ]);
  await expectAccessible(page);
  // Slower than what the service measures.
  fake.ops.measures = [measure('query', 1500, 2000), measure('open', 2000, null)];
  await button(page, 'Actualiser').click();
  await expect(speeds(page).nth(0)).toContainText(/plus de 1 min.*Au-delà du budget de 2 s/);
  await info.attach('beyond', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await expect(button(page, 'Actualiser')).toBeFocused();
  // Read when the person asks, and never alone.
  expect(fake.calls.filter((one) => one === 'GET ops')).toHaveLength(2);
  fake.ops.measures = NONE;
  await button(page, 'Actualiser').click();
  await expect(speeds(page)).toContainText(Array(3).fill('Pas encore de mesure'));
});

test('a quota with the keyboard alone, for a name that nobody checks, then taken away', async ({
  page,
  fake,
}) => {
  await page.goto('/admin');
  await signIn(page);
  await page.getByRole('tab').first().focus();
  await page.keyboard.press('End');
  await expect(tab(page)).toBeFocused();
  await expect(quotas(page)).toHaveCount(2);
  const next = async (role: 'textbox' | 'combobox' | 'button', name: string) => {
    const target = page.getByRole(role, { name, exact: true });
    for (let i = 0; i < 20 && !(await target.evaluate((one) => one === document.activeElement)); i++)
      await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
  };
  await says(page, /MapStudio ne vérifie pas ce nom/);
  await next('textbox', 'Nom de la personne (facultatif)');
  await page.keyboard.type('nobody.yet');
  await next('combobox', 'Quota');
  await page.keyboard.press('ArrowDown');
  await next('textbox', 'Limite');
  await page.keyboard.type('5,5');
  await page.keyboard.press('Enter');
  await says(page, 'Écrivez un nombre entier entre 0 et 100 000.');
  expect(fake.calls).not.toContain('PUT quotas');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await says(page, 'Quota enregistré.');
  expect(fake.quotas).toEqual([{ username: 'nobody.yet', kind: 'storage-mb', value: 0 }]);
  await expect(quotas(page).nth(2)).toContainText(/nobody\.yet.*Images.*0.*interdit/);
  await expectAccessible(page);
  await next('button', 'Retirer le quota « Images déposées, en Mo » de nobody.yet');
  await page.keyboard.press('Enter');
  await says(page, 'Quota retiré.');
  await expect(quotas(page)).toHaveCount(2);
  // Its button is gone.
  await expect(page.getByRole('heading', { name: 'Quotas' })).toBeFocused();
  expect(fake.quotas).toEqual([]);
});

test('a quota for everyone takes the place of that of MapStudio', async ({ page }) => {
  await open(page);
  await fill(page, '', '10');
  await button(page, 'Enregistrer le quota').click();
  await expect(quotas(page)).toHaveText([/Tout le monde.*Exports.*10.*Retirer/, /Tout le monde.*200/]);
});

test('an answer that is lost: told, and read again before another try', async ({ page, fake }) => {
  await open(page);
  fake.fate = 'answer lost';
  await fill(page, 'amber', '10');
  await button(page, 'Enregistrer le quota').click();
  await expect(page.getByRole('alert')).toContainText('n’a pas confirmé le changement');
  await expect(page.getByRole('alert')).toContainText('Le tableau vient d’être relu');
  await expect(quotas(page).filter({ hasText: 'amber' })).toContainText('10');
  await expectAccessible(page);
  // Not even the reading comes back: the next press reads, and sends nothing before.
  fake.fate = 'silent';
  await fill(page, 'amber', '12');
  await button(page, 'Enregistrer le quota').click();
  await expect(page.getByRole('alert')).toContainText('n’a pas pu être relu');
  fake.calls.length = 0;
  await button(page, 'Enregistrer le quota').click();
  await expect.poll(() => fake.calls).toEqual(['GET ops', 'GET quotas']);
  await expect(page.getByRole('alert')).toContainText('n’a pas pu être relu');
  fake.fate = 'served';
  await button(page, 'Enregistrer le quota').click();
  await expect(page.getByRole('alert')).toContainText('Le tableau vient d’être relu');
  expect(fake.quotas).toMatchObject([{ value: 10 }]);
  await button(page, 'Enregistrer le quota').click();
  await says(page, 'Quota enregistré.');
  expect(fake.quotas).toMatchObject([{ value: 12 }]);
});

test('a reading that fails keeps what was read, and its time', async ({ page, fake }) => {
  fake.fate = 'silent';
  await page.goto('/admin');
  await signIn(page);
  await tab(page).click();
  await expect(page.getByRole('alert')).toContainText('MapStudio ne répond pas');
  await expectAccessible(page);
  fake.fate = 'served';
  await button(page, 'Actualiser').click();
  await expect(speeds(page)).toHaveCount(4);
  await expect(page.getByRole('alert')).toHaveCount(0);
  fake.fate = 'silent';
  await button(page, 'Actualiser').click();
  await expect(page.getByRole('alert')).toContainText('MapStudio ne répond pas');
  await expect(speeds(page)).toHaveCount(4);
  await says(page, /^Lu à 10:00/);
});

test('without the right to change the settings: no such tab', async ({ page, portal, fake }) => {
  portal.settings = () => ({ rights: ['indicators'] });
  await page.goto('/admin');
  await signIn(page);
  await expect(page.getByRole('tab')).toHaveText(['Sujets', 'Indicateurs']);
  expect(fake.calls).toEqual([]);
});

const typed = async (page: Page, name: string, limit: string) => {
  await expect(page.getByRole('textbox', { name: 'Nom de la personne (facultatif)' })).toHaveValue(name);
  await expect(page.getByRole('textbox', { name: 'Limite' })).toHaveValue(limit);
};
test('a quota that is typed is not lost with its tab, nor its failure', async ({ page, fake }) => {
  await open(page);
  const other = page.getByRole('tab', { name: 'Politiques des couches' });
  // Its own tab, or another one when nothing is typed: nothing to ask.
  await fill(page, 'amber', '12');
  await tab(page).click();
  await typed(page, 'amber', '12');
  await other.click();
  const question = page.getByRole('dialog', { name: 'Quitter sans publier ?' });
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await typed(page, 'amber', '12');
  const held = Promise.withResolvers<void>();
  fake.held = held.promise;
  fake.fate = 'silent';
  await button(page, 'Enregistrer le quota').click();
  await expect(other).toHaveAttribute('aria-disabled', 'true');
  await other.click({ force: true });
  held.resolve();
  await expect(page.getByRole('alert')).toContainText('n’a pas confirmé le changement');
  await other.click();
  await button(page, 'Quitter sans publier').click();
  await expect(other).toHaveAttribute('aria-selected', 'true');
  fake.fate = 'served';
  await tab(page).click();
  await typed(page, '', '');
  await other.click();
  await expect(other).toHaveAttribute('aria-selected', 'true');
});
test('a session lost: signed in again, the quota is as it was typed', async ({ page, portal, fake }) => {
  await open(page);
  await fill(page, 'amber', '12');
  await page.getByRole('combobox', { name: 'Quota' }).selectOption('storage-mb');
  portal.oauth.accessTokens.clear();
  portal.oauth.options.failure = 'refused';
  await page
    .context()
    .route(/\/api\/quotas$/, (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }), {
      times: 1,
    });
  await button(page, 'Enregistrer le quota').click();
  await says(page, /Votre travail est conservé/);
  portal.oauth.options.failure = 'none';
  await button(page, 'Se reconnecter').click();
  await expect(tab(page)).toHaveAttribute('aria-selected', 'true');
  await typed(page, 'amber', '12');
  await expect(page.getByRole('combobox', { name: 'Quota' })).toHaveValue('storage-mb');
  await button(page, 'Enregistrer le quota').click();
  await says(page, 'Quota enregistré.');
  expect(fake.quotas).toEqual([{ username: 'amber', kind: 'storage-mb', value: 12 }]);
  // Nothing of it stays on this device.
  await page.reload();
  await expect(tab(page)).toHaveAttribute('aria-selected', 'false');
});
test('a quota sent during a reading leaves once it is over, and only once', async ({ page, fake }) => {
  await open(page);
  const held = Promise.withResolvers<void>();
  await fill(page, 'amber', '12');
  fake.calls.length = 0;
  fake.held = held.promise;
  await button(page, 'Actualiser').click();
  await button(page, 'Enregistrer le quota').dblclick();
  held.resolve();
  await says(page, 'Quota enregistré.');
  expect(fake.calls).toEqual(['GET ops', 'GET quotas', 'PUT quotas']);
  await expect(quotas(page).nth(2)).toContainText('amber');
});
test('on a narrow screen, a number stays on one line beside the longest names', async ({ page, fake }) => {
  fake.ops.measures = [
    measure('export-pdf-accessible', null, 60_000, 1234),
    measure('interaction', 200, 300),
  ];
  fake.ops.failures = [{ name: 'export-failed-map-refused', count: 1234 }];
  fake.quotas = [
    { username: 'someone_with.a-long-name@some-long-department.example', kind: 'storage-mb', value: 100_000 },
    { username: 'W'.repeat(128), kind: 'exports', value: 0 },
  ];
  await open(page);
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  // « 200 » on one line.
  const lines = await page.locator('td').evaluateAll((cells) =>
    cells
      .filter((cell) => /^[\d\s]+$/.test(cell.textContent ?? ''))
      .map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return new Set([...range.getClientRects()].map(({ top }) => top)).size;
      }),
  );
  expect(lines.length).toBeGreaterThan(3);
  expect(new Set(lines)).toEqual(new Set([1]));
  await expectAccessible(page);
});
