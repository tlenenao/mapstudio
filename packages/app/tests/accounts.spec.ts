import type { AuditPage, TransferCounts } from '@mapstudio/core';
import type { BrowserContext, Page } from '@playwright/test';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, type Portal, signIn } from './portal.ts';

type Line = AuditPage['items'][number];
type Accounts = {
  known: string[];
  counts: TransferCounts;
  /** What was asked for, in order. */
  asked: string[];
  sent: unknown[];
  fate: 'served' | 'silent';
  lines: Line[];
  /** The answers wait for it. */
  held: Promise<void> | null;
};
const NONE = { definitions: 0, styles: 0, assets: 0, files: 0, models: 0 };

async function simulate(context: BrowserContext, portal: Portal): Promise<Accounts> {
  const accounts: Accounts = {
    known: ['amber', 'basil'],
    counts: { definitions: 12, styles: 3, assets: 1, files: 0, models: 0 },
    ...{ asked: [], sent: [], fate: 'served', lines: [], held: null },
  };
  portal.settings = () => ({ rights: ['settings'] });
  await context.route(/\/api\/(transfer|audit)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    accounts.asked.push(`${request.method()} ${url.pathname}${url.search}`);
    const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    if (!portal.oauth.accessTokens.has(token))
      return route.fulfill({ status: 401, json: { error: 'unauthenticated' } });
    if (accounts.fate === 'silent') return route.abort();
    await accounts.held;
    if (url.pathname === '/api/audit') {
      const [before, action] = [url.searchParams.get('before'), url.searchParams.get('action')];
      const items = accounts.lines
        .filter((line) => !before || Number(line.id) < Number(before))
        .filter((line) => !action || line.action === action);
      return route.fulfill({ json: { items: items.slice(0, 100) } });
    }
    const body = request.method() === 'POST' ? request.postDataJSON() : null;
    const from = body?.from ?? url.searchParams.get('from');
    for (const [name, path] of [
      [from, '/from'],
      [body?.to ?? from, '/to'],
    ])
      if (!accounts.known.includes(name))
        return route.fulfill({ status: 400, json: { error: 'invalid', path } });
    const { counts } = accounts;
    if (body) {
      if (JSON.stringify(body.counts) !== JSON.stringify(counts))
        return route.fulfill({ status: 409, json: { error: 'conflict' } });
      accounts.sent.push(body);
      accounts.counts = NONE;
    }
    return route.fulfill({ json: counts });
  });
  return accounts;
}
const test = served.extend<{ accounts: Accounts }>({
  accounts: [
    async ({ context, portal, service: _ }, use) => {
      await use(await simulate(context, portal));
    },
    { auto: true },
  ],
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const rows = (page: Page) => page.getByRole('row');
async function open(page: Page, tab: string) {
  await page.goto('/admin');
  await signIn(page);
  await page.getByRole('tab', { name: tab }).click();
}
/** For the person who reviews: only when a folder is given. */
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
async function fill(page: Page, from: string, to: string) {
  await field(page, 'Compte qui donne').fill(from);
  await field(page, 'Compte qui reçoit').fill(to);
}

test('who may not change the settings has neither tab', async ({ page, portal }) => {
  portal.settings = () => ({ rights: ['indicators'] });
  await page.goto('/admin');
  await signIn(page);
  await expect(page.getByRole('tab')).toHaveText(['Sujets', 'Indicateurs']);
});

test('a transfer: counted, confirmed with both names, done, with the keyboard alone', async ({
  page,
  accounts,
  portal,
}) => {
  await page.goto('/admin');
  await signIn(page);
  await page.getByRole('tab', { name: 'Habillages' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Politiques des couches' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Transfert' })).toBeFocused();
  await expect(field(page, 'Compte qui donne')).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Tab');
  await page.keyboard.type('amber');
  await page.keyboard.press('Tab');
  await page.keyboard.type(' basil ');
  await page.keyboard.press('Enter');
  await expect(
    page.getByText(/« amber » possède : 12 infographies.*3 styles de carte, 1 image, 0 fichier/),
  ).toBeVisible();
  await shoot(page, 'transfert');
  await button(page, 'Transférer…').press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Transférer tous ces contenus ?' });
  await expect(dialog).toContainText('Tout ce que possède « amber » appartiendra à « basil »');
  await expect(dialog).toContainText('partagée avec un groupe de « amber » lui reste accessible');
  await expectAccessible(page);
  await shoot(page, 'transfert-question');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Transférer…')).toBeFocused();
  expect(accounts.sent).toEqual([]);
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Transférer à « basil »' }).press('Enter');
  await expect(page.getByText(/^Transféré de « amber » à « basil » : 12 infographies/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(button(page, 'Transférer…')).toHaveCount(0);
  expect(accounts.sent).toMatchObject([{ from: 'amber', to: 'basil', counts: { definitions: 12 } }]);
  await expectNoLeak(page, portal);
});

test('a name that changes after the count is counted again', async ({ page, accounts }) => {
  await open(page, 'Transfert');
  await fill(page, 'amber', 'basil');
  await button(page, 'Compter ses contenus').click();
  await expect(button(page, 'Transférer…')).toBeVisible();
  await field(page, 'Compte qui donne').fill('basil');
  await expect(button(page, 'Transférer…')).toHaveCount(0);
  await button(page, 'Compter ses contenus').click();
  await expect(page.getByRole('alert')).toContainText('Les deux comptes sont les mêmes.');
  accounts.counts = NONE;
  await fill(page, 'basil', 'amber');
  await button(page, 'Compter ses contenus').click();
  await expect(page.getByText('« basil » ne possède rien')).toBeVisible();
  await expect(button(page, 'Transférer…')).toHaveCount(0);
});

test('contents that changed since the count are counted and asked again', async ({ page, accounts }) => {
  await open(page, 'Transfert');
  await fill(page, 'amber', 'basil');
  await button(page, 'Compter ses contenus').click();
  await button(page, 'Transférer…').click();
  accounts.counts = { definitions: 40, styles: 9, assets: 5, files: 2, models: 0 };
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Transférer à/ }).click();
  await expect(dialog).toContainText('Les contenus de « amber » ont changé depuis le comptage.');
  await expect(dialog).toContainText('40 infographies');
  expect(accounts.sent).toEqual([]);
  await shoot(page, 'transfert-change');
  await dialog.getByRole('button', { name: /^Transférer à/ }).click();
  await expect(page.getByText(/^Transféré de .* : 40 infographies/)).toBeVisible();
  // Given by someone else meanwhile: nothing is left to ask.
  accounts.counts = { definitions: 1, styles: 0, assets: 0, files: 0, models: 0 };
  await fill(page, 'amber', 'basil');
  await button(page, 'Compter ses contenus').click();
  await button(page, 'Transférer…').click();
  accounts.counts = NONE;
  await dialog.getByRole('button', { name: /^Transférer à/ }).click();
  await expect(page.getByText('« amber » ne possède rien : il n’y a rien à transférer.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test('what is typed during a count is kept, and the count forgotten', async ({ page, accounts }) => {
  await open(page, 'Transfert');
  await fill(page, 'amber', 'basil');
  const held = Promise.withResolvers<void>();
  accounts.held = held.promise;
  await button(page, 'Compter ses contenus').click();
  await expect(page.getByText('Comptage en cours…')).toBeVisible();
  await field(page, 'Compte qui reçoit').press('End');
  await field(page, 'Compte qui reçoit').pressSequentially('XY');
  await expect(field(page, 'Compte qui reçoit')).toHaveValue('basilXY');
  await expect(page.getByText('Comptage en cours…')).toHaveCount(0);
  const answered = page.waitForResponse(/api\/transfer/);
  held.resolve();
  await answered;
  await expect(button(page, 'Transférer…')).toHaveCount(0);
  await expect(page.getByText(/possède :/)).toHaveCount(0);
});

test('someone who never came is named, and an unsure transfer says so', async ({ page, accounts }) => {
  await open(page, 'Transfert');
  await fill(page, 'Amber', 'basil');
  await button(page, 'Compter ses contenus').click();
  await expect(page.getByRole('alert')).toContainText('« Amber » est inconnu de MapStudio');
  await fill(page, 'amber', 'cobalt');
  await button(page, 'Compter ses contenus').click();
  const send = async () => {
    await button(page, 'Transférer…').click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Transférer à/ })
      .click();
  };
  await send();
  await expect(page.getByRole('alert')).toContainText('« cobalt » est inconnu de MapStudio');
  expect(accounts.sent).toEqual([]);
  accounts.fate = 'silent';
  await send();
  await expect(page.getByRole('alert')).toContainText('il est peut-être fait');
  // Only a new count can tell.
  await expect(button(page, 'Transférer…')).toHaveCount(0);
});

const line = (id: number, changes: Partial<Line> = {}): Line => ({
  ...{ id: String(id), at: '2026-01-15T08:30:00.000Z', actor: 'amber', target: null },
  ...{ action: 'share', detail: { group: 'a'.repeat(32), canEdit: true } },
  ...changes,
});
test('the audit: who did what, by act, and the rest of it', async ({ page, accounts, portal }) => {
  const target = '00000000-0000-4000-8000-000000000001';
  accounts.lines = [
    line(153, { action: 'transfer', actor: 'jade', detail: { from: 'amber', to: 'basil' } }),
    line(152, { action: 'export', target, detail: { output: 'png', revision: 3 } }),
    line(151, { action: 'of-another-version', detail: { size: 2 } }),
    ...Array.from({ length: 150 }, (_, i) => line(150 - i)),
  ];
  await open(page, 'Journal');
  await expect(rows(page)).toHaveCount(101);
  await expect(rows(page).nth(1)).toHaveText(
    /le 15 janvier 2026 à 09:30.*jade.*Transfert.*de amber · à basil/,
  );
  await expect(rows(page).nth(2)).toHaveText(new RegExp(`Export.*${target}.*PNG.*révision 3`));
  await expect(rows(page).nth(3)).toHaveText(/of-another-version.*size : 2/);
  await expectAccessible(page);
  await shoot(page, 'journal');
  await button(page, 'Afficher la suite').press('Enter');
  await expect(rows(page)).toHaveCount(154);
  await expect(button(page, 'Afficher la suite')).toHaveCount(0);
  // Where the reading goes on, and not at the top.
  await expect(rows(page).nth(101)).toBeFocused();
  await expect(rows(page).nth(101)).toBeInViewport();
  await page.getByRole('combobox', { name: 'Acte' }).selectOption('Transfert');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText('1 ligne affichée.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Acte' }).selectOption('Série');
  await expect(page.getByText('Aucune ligne.')).toBeVisible();
  accounts.fate = 'silent';
  await page.getByRole('combobox', { name: 'Acte' }).selectOption('Tous les actes');
  await expect(page.getByRole('alert')).toContainText('Le journal n’a pas pu être lu');
  accounts.fate = 'served';
  await button(page, 'Réessayer').click();
  await expect(rows(page)).toHaveCount(101);
  await expectNoLeak(page, portal);
});
