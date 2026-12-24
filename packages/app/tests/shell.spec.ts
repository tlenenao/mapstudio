import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';

const outside = 'https://portal.example/';

// Runs the code in a Worker served by the test server, under the policy of the page or none.
async function runInWorker(page: Page, body: string) {
  const headers = (await page.request.get('/')).headers();
  await page.route('/probe.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      headers: { 'content-security-policy': headers['content-security-policy'] ?? '' },
      body: `(async () => { ${body} })().catch(() => {}).then(() => postMessage('done'));`,
    }),
  );
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker('/probe.js');
        worker.onmessage = resolve;
        worker.onerror = () => reject(new Error('The Worker did not start'));
      }),
  );
}

test.describe('the guard', () => {
  // Each problem is read, then removed: the guard would fail the test.
  test('reports a request of the page to another origin', async ({ page, problems }) => {
    await page.goto('/');
    await page.evaluate((url) => fetch(url).catch(() => {}), outside);
    expect(problems.splice(0)).toEqual([`request to ${outside}`]);
  });
  test('reports a request of a Worker to another origin', async ({ page, problems }) => {
    await page.goto('/');
    await runInWorker(page, `await fetch('${outside}')`);
    expect(problems.splice(0)).toEqual([`request to ${outside}`]);
  });
  test('reports a style attribute and an inline script', async ({ page, problems }) => {
    await page.goto('/tests/pages/ui.html');
    await page.evaluate(() => {
      document.body.setAttribute('style', 'color: red');
      const script = document.createElement('script');
      script.textContent = 'document.title = "run"';
      document.body.append(script);
    });
    await expect.poll(() => problems.length).toBe(2);
    expect(problems.splice(0)).toEqual([
      expect.stringMatching(/^policy violation: style-src-attr inline/),
      expect.stringMatching(/^policy violation: script-src-elem inline/),
    ]);
    expect(await page.title()).toBe('Galerie');
  });
  test('reports a request that the policy blocks in a Worker', async ({ page, problems }) => {
    await page.goto('/');
    await runInWorker(page, `await fetch('https://other.example/')`);
    await expect.poll(() => problems.length).toBe(1);
    expect(problems.splice(0)).toEqual([
      expect.stringMatching(/^policy violation: Connecting to 'https:\/\/other\.example\/' violates/),
    ]);
  });
  test.describe('fails the test', () => {
    test.fail();
    test('after a request', async ({ page }) => {
      await page.goto('/');
      await page.evaluate((url) => fetch(url).catch(() => {}), outside);
    });
    test('after a violation', async ({ page }) => {
      await page.goto('/');
      await page.evaluate(() => document.body.setAttribute('style', 'color: red'));
    });
    test('when axe-core finds a violation', async ({ page }) => {
      await page.goto('/');
      await page.getByRole('main').evaluate((main) => main.append(document.createElement('button')));
      await expectAccessible(page);
    });
  });
});

test('sends the production headers', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.headers()).toMatchObject({
    'content-security-policy': expect.stringContaining("default-src 'none'"),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
});

test.describe('the routes', () => {
  for (const [path, title] of [
    ['/', 'Bibliothèque'],
    ['/e/some-id', 'Éditeur'],
    ['/auth/callback', 'Connexion en cours'],
  ] as const) {
    test(`${path} is accessible`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expectAccessible(page);
    });
  }
  test('/render holds nothing but the page to print', async ({ page }) => {
    await page.goto('/render');
    await expect(page.getByRole('main')).toBeAttached();
    await expect(page.locator('body')).toHaveText('');
    await expectAccessible(page);
  });
});

test('loads its own fonts, and only those it uses', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading')).toBeVisible();
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family);
  });
  expect(new Set(loaded)).toEqual(new Set(['Source Sans 3']));
  const faces = await page.evaluate(() =>
    [...document.fonts].map(({ family, weight, style }) => `${family} ${weight} ${style}`),
  );
  expect([...new Set(faces)].sort()).toEqual(
    ['Source Sans 3', 'Source Serif 4'].flatMap((family) =>
      ['400 italic', '400 normal', '700 italic', '700 normal'].map((face) => `${family} ${face}`),
    ),
  );
});
