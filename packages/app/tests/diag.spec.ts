import { type BrowserContext, chromium, test } from '@playwright/test';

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
for (const channel of [undefined, 'chromium'])
  for (const [name, prepare] of Object.entries(variants))
    test(`diag ${channel} ${name}`, async ({ baseURL }) => {
      const browser = await chromium.launch({
        ...(channel ? { channel } : {}),
        ignoreDefaultArgs: ['--disable-back-forward-cache'],
      });
      const context = await browser.newContext();
      await prepare(context);
      const page = await context.newPage();
      const shows: unknown[] = [];
      page.on('console', (message) => shows.push(message.text()));
      const session = await context.newCDPSession(page);
      await session.send('Page.enable');
      session.on('Page.backForwardCacheNotUsed', ({ notRestoredExplanations }) =>
        console.log('REASONS', channel, name, JSON.stringify(notRestoredExplanations)),
      );
      await page.addInitScript(() => {
        addEventListener('pageshow', ({ persisted }) => console.log(`show ${persisted}`));
      });
      await page.goto(`${baseURL}/tests/pages/schema.html`);
      await page.goto(`${baseURL}/render`);
      await page.goBack({ waitUntil: 'commit', timeout: 3000 }).catch(() => shows.push('goBack failed'));
      await new Promise((resolve) => setTimeout(resolve, 800));
      console.log('REASONS', channel, name, page.url(), JSON.stringify(shows));
      await browser.close();
    });
