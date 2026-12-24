import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import { signIn, simulatePortal } from './portal.ts';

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
  test('reports a redirection to another origin', async ({ page, problems }) => {
    await page.goto('/');
    await page.route('/away', (route) => route.fulfill({ status: 302, headers: { location: outside } }));
    await page.evaluate(() => fetch('/away').catch(() => {}));
    await expect.poll(() => problems.length).toBe(1);
    expect(problems.splice(0)).toEqual([`redirection to ${outside}`]);
  });
  test('refuses a SharedWorker, whose requests it cannot see', async ({ page, problems }) => {
    await page.goto('/');
    const start = page.evaluate(() => void new SharedWorker('/probe.js'));
    await expect(start).rejects.toThrow('SharedWorker');
    expect(problems.splice(0)).toEqual(['SharedWorker /probe.js']);
  });
  test('reports a WebSocket', async ({ page, problems }) => {
    await page.goto('/');
    await page.evaluate(() => void new WebSocket('wss://portal.example/'));
    await expect.poll(() => problems.length).toBe(1);
    expect(problems.splice(0)).toEqual([
      expect.stringMatching(/^policy violation: connect-src wss:\/\/portal\.example/),
    ]);
  });
  // The route of the test comes before the guard: only the second barrier is left.
  test('leaves the browser without any other host', async ({ page, baseURL }) => {
    const other = `${baseURL?.replace('127.0.0.1', 'localhost')}/`;
    await page.route(other, (route) => route.continue());
    await expect(page.goto(other)).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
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
      // Outside the application, which replaces its waiting screen.
      await page.evaluate(() => document.body.append(document.createElement('button')));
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

test('lets the page call the Portal, below the path of its address', async ({ page }) => {
  await page.goto('/');
  await page.route('https://portal.example/**', (route) =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: 'answer' }),
  );
  const answer = await page.evaluate(async () =>
    (await fetch('https://portal.example/portal/sharing/rest')).text(),
  );
  expect(answer).toBe('answer');
});
test('reads a definition without breaking the policy', async ({ page }) => {
  await page.goto('/tests/pages/schema.html');
  await expect(page.getByRole('main')).toHaveText('valid: page-1; refused: definition invalid');
});

test.describe('the routes', () => {
  test.beforeEach(async ({ context, page }) => {
    await simulatePortal(context);
    await page.goto('/');
    await signIn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  });
  for (const [path, title] of [
    ['/', 'Bibliothèque'],
    ['/e/some-id', 'Éditeur'],
    // Without an answer of the Portal, it leads to the library.
    ['/auth/callback', 'Bibliothèque'],
  ] as const) {
    test(`${path} is accessible`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expectAccessible(page);
    });
  }
  test('an unknown address leads back to the library', async ({ page }) => {
    await page.goto('/unknown/address');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page introuvable');
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Revenir à la bibliothèque' }).press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  });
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
