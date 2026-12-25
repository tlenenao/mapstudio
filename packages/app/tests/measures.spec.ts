import { type MeasuresRequest, measuresRequestSchema, newDefinition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { test as served } from './definitions.ts';
import { expect } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const TITLE = 'Bilan des ateliers';

type Received = { body: MeasuresRequest; text: string; url: string };
const test = served.extend<{ received: Received[]; thrown: string[]; state: { status: number } }>({
  // The browser measures: a clock that stands still has no duration.
  fixedClock: false,
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of the fixtures here.
  state: async ({}, use) => use({ status: 204 }),
  received: async ({ context, portal: _, state }, use) => {
    const received: Received[] = [];
    await context.route('**/api/measures', async (route) => {
      const text = route.request().postData() ?? '';
      received.push({
        body: measuresRequestSchema.parse(JSON.parse(text)),
        text,
        url: route.request().url(),
      });
      await route.fulfill({ status: state.status, body: '' }).catch(() => {});
    });
    await use(received);
  },
  thrown: async ({ page }, use) => {
    const thrown: string[] = [];
    page.on('pageerror', (error) => thrown.push(error.message));
    await use(thrown);
  },
});

/** As when another tab comes to the front: a headless browser never hides a page. */
const turn = (page: Page, visibilityState: 'hidden' | 'visible') =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visibilityState);

test('a visit of the editor: one request, without a word of the page', async ({
  page,
  service,
  portal,
  received,
}) => {
  service.seed(ID, { ...newDefinition('page-1'), title: { mode: 'locked', text: TITLE } });
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
  await page.getByRole('button', { name: 'Texte', exact: true }).click();
  // A script of the application that fails, with a text of the page in its message.
  await page.evaluate((message) => {
    const { src } = document.querySelector('script[src]') as HTMLScriptElement;
    dispatchEvent(new ErrorEvent('error', { message, filename: src, lineno: 1, colno: 2 }));
  }, TITLE);
  received.length = 0;
  await turn(page, 'hidden');
  await expect.poll(() => received.length).toBe(1);
  const [{ body, text, url } = {} as Received] = received;
  expect(body.measures.filter(({ name }) => name === 'open')).toHaveLength(1);
  expect(body.errors).toEqual([
    { screen: 'editor', file: expect.stringMatching(/^[\w.-]+\.js$/), line: 1, column: 2 },
  ]);
  expect(text).not.toMatch(new RegExp(`${TITLE}|${ID}|demo|access-`));
  expect(new URL(url).search).toBe('');
  await expectNoLeak(page, portal);
});
test('the real interactions of a person are measured', async ({ page, received }) => {
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  // Slow enough to be seen by the browser, whatever the machine.
  await page.evaluate(() => {
    addEventListener('pointerdown', () => {
      const end = performance.now() + 120;
      while (performance.now() < end);
    });
  });
  await page.getByRole('heading', { level: 1 }).click();
  await page.waitForTimeout(300);
  received.length = 0;
  await turn(page, 'hidden');
  await expect.poll(() => received.length).toBe(1);
  const [measure] = received[0]?.body.measures ?? [];
  expect(measure?.name).toBe('interaction');
  expect(measure?.ms).toBeGreaterThanOrEqual(100);
});
test('a service that is down shows nothing', async ({ page, service, received, thrown, state }) => {
  service.seed(ID, { ...newDefinition('page-1'), title: { mode: 'locked', text: TITLE } });
  state.status = 503;
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
  received.length = 0;
  await turn(page, 'hidden');
  await expect.poll(() => received.length).toBe(1);
  await turn(page, 'visible');
  await turn(page, 'hidden');
  await expect(page.getByRole('region', { name: 'Page' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(received).toHaveLength(1);
  expect(thrown).toEqual([]);
});
