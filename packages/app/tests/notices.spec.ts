import type { NoticeList } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { JOB, type Jobs, simulateJobs } from './jobs.ts';
import { signIn } from './portal.ts';

const FILE = '20000000-0000-4000-8000-000000000001';
const test = served.extend<{ jobs: Jobs }>({
  fixedClock: false,
  // The long jobs are off: a transfer is told all the same.
  jobs: async ({ context, portal, service: _ }, use) => {
    await context.clock.install({ time: '2026-01-15T10:00:00+01:00' });
    await use(await simulateJobs(context, portal));
  },
});
type Item = NoticeList['items'][number];
const notice = (changes: Partial<Item>): Item => ({
  ...{ id: crypto.randomUUID(), kind: 'job-done', target: null, detail: {}, read: false, result: null },
  createdAt: '2026-01-15T08:30:00.000Z',
  ...changes,
});
const bell = (page: Page) => page.getByRole('button', { name: /^Notifications/ });
const centre = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const asked = ({ calls }: Jobs) => calls.filter((name) => name === 'GET notifications').length;
/** For the person who reviews: only when a folder is given. */
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
async function open(page: Page) {
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
}

test('a job that ends is told within a minute, with its file', async ({ page, jobs }) => {
  await open(page);
  await expect(bell(page)).toHaveAccessibleName('Notifications');
  const result = { title: 'Vélos par secteur', file: FILE, series: null };
  jobs.notices.push(notice({ target: JOB, result }));
  await page.clock.runFor(60_000);
  await expect(bell(page)).toHaveAccessibleName('Notifications, 1 non lue');
  await expect(page.getByRole('status').filter({ hasText: '1 notification non lue' })).toHaveCount(1);
  await expectAccessible(page);
  await shoot(page, 'notifications-non-lue');
  await bell(page).press('Enter');
  await expect(centre(page).getByRole('listitem')).toHaveText([
    /Nouveau.*« Vélos par secteur » : le travail est terminé\./,
  ]);
  await page.route(`**/api/files/${FILE}`, (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
  );
  const saving = page.waitForEvent('download');
  await page.keyboard.press('Tab');
  await expect(
    centre(page).getByRole('button', { name: 'Télécharger le fichier « Vélos par secteur »' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await saving).suggestedFilename()).toBe('Vélos par secteur.pdf');
});

test('opening the centre marks its lines as read, and Escape closes it', async ({ page, jobs }) => {
  jobs.notices.push(
    notice({ target: JOB, result: { title: 'Vélos par secteur', file: FILE, series: null } }),
    notice({ target: JOB }),
    notice({
      kind: 'job-failed',
      detail: { failure: 'print' },
      result: { title: '', file: null, series: null },
    }),
    notice({ kind: 'transferred-to-you', detail: { definitions: 12 } }),
    notice({ kind: 'transferred-from-you', detail: { to: 'basil' } }),
    notice({ kind: 'of-another-version', read: true }),
  );
  await open(page);
  await expect(bell(page)).toHaveAccessibleName('Notifications, 5 non lues');
  await bell(page).click();
  const lines = centre(page).getByRole('listitem');
  await expect(lines).toHaveText([
    /« Vélos par secteur » : le travail est terminé\./,
    // What it told is gone: a text, and nothing to press.
    /Un travail est terminé\. Son résultat n’est plus gardé\./,
    /« Sans titre » : Une carte n’a pas pu être préparée/,
    /12 infographies vous ont été transférées\./,
    /Vos contenus ont été transférés à « basil » par un administrateur\./,
    /Une nouvelle de MapStudio/,
  ]);
  await expect(lines.nth(1).getByRole('button')).toHaveCount(0);
  await expect(centre(page).getByRole('button')).toHaveCount(1);
  await expect(bell(page)).toHaveAccessibleName('Notifications');
  expect(jobs.notices.every(({ read }) => read)).toBe(true);
  // Still shown as new, until the centre is closed.
  await expect(centre(page).getByText('Nouveau', { exact: true })).toHaveCount(5);
  await expectAccessible(page);
  await shoot(page, 'notifications');
  await page.keyboard.press('Escape');
  await expect(centre(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(centre(page).getByText('Nouveau', { exact: true })).toHaveCount(0);
});

test('nothing yet, and a service that is silent, are told', async ({ page, jobs, portal }) => {
  await open(page);
  await bell(page).click();
  await expect(centre(page)).toContainText('Aucune notification pour l’instant.');
  await expectAccessible(page);
  portal.down.service = true;
  const before = asked(jobs);
  await page.clock.runFor(60_000);
  await expect.poll(() => asked(jobs)).toBe(before + 1);
  await expect(centre(page)).toContainText('Les notifications n’ont pas pu être lues');
  portal.down.service = false;
  await page.clock.runFor(60_000);
  await expect(centre(page)).toContainText('Aucune notification pour l’instant.');
});

test('a hidden tab asks nothing, then asks as soon as it is seen', async ({ page, jobs }) => {
  await open(page);
  await expect.poll(() => asked(jobs)).toBe(1);
  const show = (state: string) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await show('hidden');
  await page.clock.runFor(180_000);
  expect(asked(jobs)).toBe(1);
  await show('visible');
  await expect.poll(() => asked(jobs)).toBe(2);
});

test('of a long list, only what was seen is read', async ({ page, jobs }) => {
  for (let i = 1; i <= 60; i++)
    jobs.notices.push(notice({ kind: 'transferred-to-you', detail: { definitions: i + 1 } }));
  await open(page);
  await bell(page).click();
  const unread = () => jobs.notices.filter(({ read }) => !read).length;
  await expect.poll(unread).toBeLessThan(60);
  await page.waitForTimeout(300);
  expect(unread()).toBeGreaterThan(40);
  await expect(bell(page)).toHaveAccessibleName(`Notifications, ${unread()} non lues`);
  const last = centre(page).getByRole('listitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => jobs.notices.at(-1)?.read).toBe(true);
  // What was jumped over is not read.
  expect(unread()).toBeGreaterThan(30);
});

test('a session that is over leads to the sign-in', async ({ page, jobs, portal }) => {
  await open(page);
  await expect.poll(() => asked(jobs)).toBe(1);
  await bell(page).click();
  await expect(centre(page)).toContainText('Aucune notification');
  portal.oauth.accessTokens.clear();
  await page
    .context()
    .route('**/oauth2/token**', (route) =>
      route.fulfill({ json: { error: { code: 498, error: 'invalid_grant', message: 'x' } } }),
    );
  await page.clock.runFor(60_000);
  await expect(centre(page)).toContainText('Votre session a expiré.');
  await expect(centre(page)).not.toContainText('réessaie');
  await expect(centre(page).getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await expectAccessible(page);
});
