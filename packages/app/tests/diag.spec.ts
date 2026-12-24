import { type BrowserContext, test } from '@playwright/test';

test.use({
  launchOptions: {
    args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
  },
});
const variants: Record<string, (context: BrowserContext) => Promise<unknown>> = {
  plain: async () => {},
  route: (context) => context.route('**', (route) => route.continue()),
  binding: (context) => context.exposeBinding('x', () => {}),
  clock: (context) => context.clock.setFixedTime('2026-01-15T10:00:00+01:00'),
  lock: (context) =>
    context.addInitScript(() => {
      navigator.locks.request('x', () => new Promise(() => {}));
    }),
};
for (const [name, prepare] of Object.entries(variants))
  test(`diag ${name}`, async ({ page, context }) => {
    await prepare(context);
    await page.addInitScript(() => {
      addEventListener('pageshow', ({ persisted }) => Object.assign(window, { persisted }));
    });
    await page.goto('/tests/pages/schema.html');
    await page.waitForTimeout(300);
    await page.goto('/render');
    await page.waitForTimeout(300);
    await page.goBack({ waitUntil: 'commit' }).catch((error) => console.log('REASONS', name, String(error)));
    await page.waitForTimeout(1000);
    console.log(
      'REASONS',
      name,
      page.url(),
      await page.evaluate(() =>
        JSON.stringify({
          persisted: (window as unknown as { persisted: boolean }).persisted,
          entries: performance.getEntriesByType('navigation').map((entry) => {
            const { type, notRestoredReasons } = entry as unknown as Record<string, unknown>;
            return { type, notRestoredReasons };
          }),
        }),
      ),
    );
  });
