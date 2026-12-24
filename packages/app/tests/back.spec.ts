import { expect, test as guarded } from './fixtures.ts';
import { signIn, simulatePortal } from './portal.ts';

// Chromium keeps the page that one leaves, as it is, for « Précédent ». The tests usually run without it.
const test = guarded.extend<{ restored: () => Promise<boolean> }>({
  restored: async ({ page }, use) => {
    await page.addInitScript(() => {
      addEventListener('pageshow', ({ persisted }) => {
        Object.assign(window, { persisted });
      });
    });
    await use(() => page.evaluate(() => (window as unknown as { persisted: boolean }).persisted));
  },
});
test.use({
  launchOptions: {
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  },
});

const reasons = async (page: import('@playwright/test').Page) => {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return page.evaluate(() =>
    JSON.stringify({
      persisted: (window as unknown as { persisted: boolean }).persisted,
      type: performance.getEntriesByType('navigation').map((entry) => {
        const { type, notRestoredReasons } = entry as unknown as {
          type: string;
          notRestoredReasons: unknown;
        };
        return { type, notRestoredReasons };
      }),
    }),
  );
};
test('the browser of these tests does restore a page', async ({ page, restored }) => {
  await page.goto('/tests/pages/schema.html');
  await expect(page.getByRole('main')).toHaveText(/^valid/);
  await page.goto('/render');
  await page.goBack({ waitUntil: 'commit' });
  console.log('REASONS control', await reasons(page));
  await expect.poll(restored).toBe(true);
});
test('« Précédent » after a sign-out never shows the page of the person who left', async ({
  page,
  context,
  restored,
}) => {
  await simulatePortal(context);
  const holder = '/tests/pages/session.html';
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bibliothèque');
  await page.goto(holder);
  await expect(page.getByTestId('values')).toHaveText('a 240');
  await page.goto(`${holder}?second`);
  await expect(page.getByTestId('values')).toHaveText('a 240');
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connexion');
  await page.goBack({ waitUntil: 'commit' });
  await expect(page).toHaveURL(/session\.html$/);
  console.log('REASONS session', await restored(), await reasons(page));
  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await expect(page.getByTestId('values')).toHaveCount(0);
});
