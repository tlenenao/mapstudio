import { type JobView, type NoticeList, newDefinition } from '@mapstudio/core';
import type { BrowserContext, Page } from '@playwright/test';
import { test as served } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { type Portal, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const JOB = '10000000-0000-4000-8000-000000000001';
const HOLDER = '/tests/pages/jobs.html';
const at = '2026-01-15T09:00:00.000Z';
const running: JobView = {
  ...{ id: JOB, kind: 'series', state: 'running', title: 'Vélos par secteur', done: 3, total: 12 },
  ...{ step: 'data', failure: null, createdAt: at, endedAt: null, result: null },
};

type Jobs = {
  /** The one of the person. */
  job: JobView | null;
  notices: NoticeList['items'];
  isOff: boolean;
  /** The Portal accepts, or the person refuses there. */
  accepts: boolean;
  /** Each request, as « METHOD path ». */
  calls: string[];
  unsigned: string[];
  end: (more: Partial<JobView>) => void;
};
/** The jobs of the service, in memory, for the tokens of `portal` only. */
async function simulateJobs(context: BrowserContext, portal: Portal): Promise<Jobs> {
  const jobs: Jobs = {
    ...{ job: null, notices: [], isOff: false, accepts: true, calls: [], unsigned: [] },
    end(more) {
      jobs.job = { ...(jobs.job ?? running), step: null, endedAt: at, ...more } as JobView;
      const kind = more.state === 'done' ? 'job-done' : 'job-failed';
      const notice = { id: crypto.randomUUID(), kind, target: jobs.job.id, detail: {}, createdAt: at };
      jobs.notices.unshift({ ...notice, read: false });
    },
  };
  const isActive = () => !!jobs.job && ['prepared', 'queued', 'running'].includes(jobs.job.state);
  await context.route(/\/api\/(jobs|notifications)(\/|\?|$)/, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const name = `${request.method()} ${pathname.replace('/api/', '').replace(JOB, ':id')}`;
    jobs.calls.push(name);
    if (portal.down.service) return route.abort();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (name === 'GET jobs/:id/authorize') {
      // Opened by the browser itself, then the Portal answers.
      if (jobs.accepts) jobs.job = { ...running, state: 'queued', done: 0, step: null };
      else jobs.end({ state: 'failed', failure: 'not-authorised', done: 0 });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Portail</title>' });
    }
    const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    if (!portal.oauth.accessTokens.has(token)) {
      jobs.unsigned.push(name);
      return json({ error: 'unauthenticated' }, 401);
    }
    if (name === 'GET notifications') return json({ items: jobs.notices });
    if (name === 'POST notifications/read') {
      const { ids } = request.postDataJSON() as { ids: string[] };
      for (const notice of jobs.notices) if (ids.includes(notice.id)) notice.read = true;
      return route.fulfill({ status: 204 });
    }
    if (jobs.isOff) return json({ error: 'jobs-off' }, 503);
    if (name === 'POST jobs') {
      if (isActive()) return json({ error: 'job-running' }, 409);
      jobs.job = { ...running, state: 'prepared', done: 0, step: null };
      return json({ id: JOB, authorize: `/api/jobs/${JOB}/authorize` }, 201);
    }
    if (name === 'GET jobs') return json({ items: isActive() ? [jobs.job] : [] });
    if (!jobs.job) return json({ error: 'not-found' }, 404);
    if (name === 'DELETE jobs/:id') {
      jobs.job = { ...jobs.job, state: 'cancelled', endedAt: at };
      return route.fulfill({ status: 204 });
    }
    return json(jobs.job);
  });
  return jobs;
}

const test = served.extend<{ jobs: Jobs }>({
  // The polling must go on.
  fixedClock: false,
  jobs: async ({ context, portal, service }, use) => {
    portal.settings = () => ({ jobs: true });
    service.seed(ID, newDefinition('page-1'));
    await use(await simulateJobs(context, portal));
  },
});
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const panel = (page: Page) => page.getByRole('region', { name: 'Travail long' });
const link = (page: Page) => page.getByRole('link', { name: 'Ouvrir la page d’autorisation' });
/** For the person who reviews: only when a folder is given. */
async function shoot(page: Page, name: string) {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}
async function open(page: Page, path = '/') {
  await page.goto(path);
  await signIn(page);
  await expect(heading(page)).toHaveText('Bibliothèque');
}
async function openHolder(page: Page) {
  await open(page);
  await page.goto(HOLDER);
  await expect(heading(page)).toHaveText('Travaux');
}

for (const [size, viewport] of [
  ['wide', { width: 1280, height: 800 }],
  // The same window at a zoom of 200 %.
  ['200', { width: 640, height: 400 }],
] as const)
  test.describe(`the screens of the long jobs, ${size}`, () => {
    test.use({ viewport });

    test('the agreement, then the job starts', async ({ page, jobs }) => {
      await openHolder(page);
      await press(page, 'Demander');
      const dialog = page.getByRole('dialog', { name: 'Lancer un travail long' });
      await expect(dialog).toContainText('en votre nom pendant 2 h au plus, même si vous fermez cette page');
      await expect(button(page, 'Autoriser et lancer')).toBeEnabled();
      // Asked for before the press, which only opens an address.
      expect(jobs.calls).toContain('POST jobs');
      await expectAccessible(page);
      await shoot(page, `agreement-${size}`);
      const opening = page.context().waitForEvent('page');
      await press(page, 'Autoriser et lancer');
      const portalPage = await opening;
      await expect(page.getByTestId('started')).toHaveText(JOB);
      expect(await portalPage.evaluate(() => window.opener)).toBeNull();
      await expect(dialog).toHaveCount(0);
      await expect(panel(page)).toContainText('Le travail va commencer');
    });

    test('the progress, in the library and beside the page that is edited', async ({ page, jobs }) => {
      jobs.job = running;
      await open(page);
      await expect(panel(page)).toContainText('Vélos par secteur');
      await expect(panel(page).getByRole('status').first()).toHaveText('Lecture des données');
      await expect(panel(page)).toContainText('3 sur 12');
      await expect(panel(page).getByRole('progressbar')).toHaveJSProperty('value', 3);
      await expectAccessible(page);
      await shoot(page, `progress-library-${size}`);
      await page.goto(`/e/${ID}`);
      await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
      await expect(panel(page)).toBeVisible();
      // The editor keeps to the window, and nothing scrolls sideways.
      const over = await page.evaluate(() => {
        const { scrollWidth, clientWidth, scrollHeight, clientHeight } = document.documentElement;
        return [scrollWidth - clientWidth, scrollHeight - clientHeight];
      });
      expect(over[0]).toBe(0);
      if (size === 'wide') expect(over[1]).toBe(0);
      await press(page, 'Détails');
      await expect(panel(page).getByRole('button', { name: 'Réduire' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      await expectAccessible(page);
      await shoot(page, `progress-editor-${size}`);
      await press(page, 'Annuler le travail');
      await expect(panel(page)).toHaveCount(0);
      expect(jobs.job?.state).toBe('cancelled');
    });

    test('the sign-out asks about the job, and lets it go on by default', async ({ page, jobs, portal }) => {
      jobs.job = running;
      await open(page);
      await expect(panel(page)).toBeVisible();
      await press(page, 'Se déconnecter');
      const dialog = page.getByRole('dialog', { name: 'Un travail est en cours.' });
      await expect(dialog).toContainText('Vélos par secteur');
      await expect(button(page, 'Laisser continuer')).toBeFocused();
      await expectAccessible(page);
      await shoot(page, `sign-out-${size}`);
      // Escape: the person stays, and nothing changed.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(heading(page)).toHaveText('Bibliothèque');
      await press(page, 'Se déconnecter');
      await expect(button(page, 'Laisser continuer')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(heading(page)).toHaveText('Connexion');
      expect(jobs.job?.state).toBe('running');
      expect(jobs.calls).not.toContain('DELETE jobs/:id');
      await expect.poll(() => portal.oauth.refreshTokens.size).toBe(0);
    });

    test('a service without its key any more: the job ends with a clear reason', async ({ page, jobs }) => {
      jobs.job = running;
      await open(page);
      await expect(panel(page)).toContainText('Lecture des données');
      jobs.isOff = true;
      await expect(panel(page)).toContainText('viennent d’être désactivés dans MapStudio');
      await expect(panel(page)).toContainText('ne reprendra pas');
      await expect(panel(page).getByRole('progressbar')).toHaveCount(0);
      await expectAccessible(page);
      await shoot(page, `switched-off-${size}`);
      await press(page, 'Fermer');
      await expect(panel(page)).toHaveCount(0);
    });
  });

test('a window that the browser blocks: the link is there, with the focus', async ({ page, jobs }) => {
  await openHolder(page);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await press(page, 'Demander');
  await press(page, 'Autoriser et lancer');
  await expect(link(page)).toBeFocused();
  await expect(link(page)).toHaveAttribute('href', `/api/jobs/${JOB}/authorize`);
  await expectAccessible(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('started')).toHaveText(JOB);
  expect(jobs.job?.state).toBe('queued');
});

test('refused in the Portal: told within 3 seconds, then asked again', async ({ page, jobs }) => {
  jobs.accepts = false;
  await openHolder(page);
  await press(page, 'Demander');
  await press(page, 'Autoriser et lancer');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('L’accord n’a pas été donné', { timeout: 3000 });
  jobs.accepts = true;
  await press(page, 'Recommencer');
  await expect(alert).toHaveCount(0);
  await press(page, 'Autoriser et lancer');
  await expect(page.getByTestId('started')).toHaveText(JOB);
});

test('a Portal that does not grant two hours: says what to do, never the code', async ({ page, jobs }) => {
  await openHolder(page);
  await press(page, 'Demander');
  await expect(button(page, 'Autoriser et lancer')).toBeEnabled();
  jobs.end({ state: 'failed', failure: 'too-short', done: 0 });
  await expect(page.getByRole('alert')).toContainText('d’autoriser une durée de 130 minutes');
  await expect(page.locator('body')).not.toContainText('too-short');
});

test('given up before the agreement: the job does not stand in the way of the next one', async ({
  page,
  jobs,
}) => {
  await openHolder(page);
  await press(page, 'Demander');
  await press(page, 'Annuler');
  await expect.poll(() => jobs.job?.state).toBe('cancelled');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a job that ended while the page was closed is told once', async ({ page, jobs }) => {
  jobs.end({ state: 'failed', failure: 'switched-off' });
  await open(page);
  await expect(panel(page)).toContainText('viennent d’être désactivés');
  await press(page, 'Fermer');
  await expect.poll(() => jobs.notices[0]?.read).toBe(true);
  await page.reload();
  await expect(heading(page)).toHaveText('Bibliothèque');
  await expect
    .poll(() => jobs.calls.filter((name) => name === 'GET notifications').length)
    .toBeGreaterThan(2);
  await expect(panel(page)).toHaveCount(0);
});

test('the step is announced when it changes, not the count', async ({ page, jobs }) => {
  jobs.job = running;
  await open(page);
  const status = panel(page).getByRole('status').first();
  await expect(status).toHaveText('Lecture des données');
  await status.evaluate((element) => {
    const changes: string[] = [];
    Object.assign(window, { changes });
    new MutationObserver(() => changes.push(element.textContent ?? '')).observe(element, {
      ...{ childList: true, characterData: true, subtree: true },
    });
  });
  jobs.job = { ...running, done: 4 };
  await expect(panel(page)).toContainText('4 sur 12');
  jobs.job = { ...running, done: 4, step: 'page' };
  await expect(status).toHaveText('Mise en page');
  expect(await page.evaluate(() => (window as unknown as { changes: string[] }).changes)).toEqual([
    'Mise en page',
  ]);
});

test('the sign-out cancels the job first, with the token of the person', async ({ page, jobs }) => {
  jobs.job = running;
  await open(page);
  await expect(panel(page)).toBeVisible();
  await press(page, 'Se déconnecter');
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler le travail' }).click();
  await expect(heading(page)).toHaveText('Connexion');
  expect(jobs.job?.state).toBe('cancelled');
  expect(jobs.unsigned).toEqual([]);
  await expect(page.getByRole('status')).not.toContainText('2 h au plus');
});

test('the sign-out while the service is silent: signed out all the same, and told', async ({
  page,
  jobs,
  portal,
}) => {
  jobs.job = running;
  await open(page);
  await expect(panel(page)).toBeVisible();
  portal.down.service = true;
  await expect(panel(page)).toContainText('MapStudio ne répond pas');
  await press(page, 'Se déconnecter');
  await expect(heading(page)).toHaveText('Connexion');
  await expect(page.getByRole('status')).toContainText('il peut continuer pendant 2 h au plus');
});

test('the cancellation is lost on the way: signed out all the same, and told', async ({
  page,
  jobs,
  portal,
}) => {
  jobs.job = running;
  await open(page);
  await expect(panel(page)).toBeVisible();
  await press(page, 'Se déconnecter');
  await expect(button(page, 'Laisser continuer')).toBeFocused();
  portal.down.service = true;
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler le travail' }).click();
  await expect(heading(page)).toHaveText('Connexion');
  await expect(page.getByRole('status')).toContainText('n’a pas pu être annulé');
});

test('a service without long jobs: nothing is loaded, asked for or shown', async ({ page, jobs, portal }) => {
  portal.settings = () => ({ jobs: false });
  const files: string[] = [];
  page.on('request', (request) => files.push(request.url()));
  await open(page);
  await page.goto(`/e/${ID}`);
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
  await press(page, 'Se déconnecter');
  await expect(heading(page)).toHaveText('Connexion');
  expect(jobs.calls).toEqual([]);
  expect(files.filter((url) => /Progress/.test(url))).toEqual([]);
});

test('the export offers nothing in the background', async ({ page, jobs }) => {
  await open(page);
  await page.goto(`/e/${ID}`);
  await press(page, 'Exporter…');
  await expect(page.getByRole('dialog', { name: 'Exporter la page' })).toBeVisible();
  await expect(page.getByText(/arrière-plan/)).toHaveCount(0);
  expect(jobs.calls).not.toContain('POST jobs');
});
