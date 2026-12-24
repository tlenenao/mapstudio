import { expect, test as guarded } from './fixtures.ts';
import { signIn, simulatePortal } from './portal.ts';

// Chromium keeps the page that one leaves, as it is, for « Précédent ». Playwright turns this off, and its
// default headless browser cannot do it: hence the channel.
const test = guarded.extend<{ restored: () => Promise<boolean> }>({
  restored: async ({ page }, use) => {
    // In the storage of the tab, which outlives the reload.
    await page.addInitScript(() => {
      addEventListener('pageshow', ({ persisted }) => {
        if (persisted) sessionStorage.setItem('restored', 'yes');
      });
    });
    await use(() => page.evaluate(() => sessionStorage.getItem('restored') === 'yes'));
  },
});
test.use({
  channel: 'chromium',
  launchOptions: {
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  },
});

// /render claims no session. A page that claims the same one would make Chromium drop the first by itself.
test.beforeEach(async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.enable');
  cdp.on('Page.backForwardCacheNotUsed', (e) =>
    console.log('REASONS', JSON.stringify(e.notRestoredExplanations)),
  );
  await simulatePortal(context);
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  await page.goto('/render');
});
test('the browser of these tests does restore a signed-in page, which keeps its session', async ({
  page,
  restored,
}) => {
  await page.goBack({ waitUntil: 'commit' });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  console.log(
    'REASONS',
    page.url(),
    await page.locator('h1').allTextContents(),
    await page.evaluate(() => JSON.stringify(sessionStorage).length),
  );
  await expect.poll(restored).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
});
test('« Précédent » never shows the page of a person whose session has ended', async ({ page, restored }) => {
  // What a session that is lost, or signed out, leaves in the tab.
  await page.evaluate(() => sessionStorage.clear());
  await page.goBack({ waitUntil: 'commit' });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  console.log(
    'REASONS',
    page.url(),
    await page.locator('h1').allTextContents(),
    await page.evaluate(() => JSON.stringify(sessionStorage).length),
  );
  await expect.poll(restored).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connexion');
});

for (const target of ['/tests/pages/schema.html', '/render'])
  test(`REASONS from the holder to ${target}`, async ({ page, restored }) => {
    await page.goto('/tests/pages/session.html');
    await expect(page.getByTestId('values')).toHaveText('a 240');
    await page.goto(target);
    await page.goBack({ waitUntil: 'commit' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    console.log('REASONS holder', target, await restored());
  });
