import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';

export { expect };

// `problems` collects what the guard reports, and must be empty at the end of the test. Only the tests of
// the guard itself read it.
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context, baseURL }, use) => {
      const problems: string[] = [];
      // Covers the Workers, unlike scripts/offline.mjs.
      await context.route('**', (route) => {
        const url = route.request().url();
        if (new URL(url).origin === baseURL) return route.continue();
        problems.push(`request to ${url}`);
        return route.abort();
      });
      await context.exposeBinding('reportViolation', (_, violation: string) => {
        problems.push(`policy violation: ${violation}`);
      });
      await context.addInitScript(() => {
        addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI, sourceFile }) => {
          const { reportViolation } = window as unknown as { reportViolation: (violation: string) => void };
          reportViolation(`${effectiveDirective} ${blockedURI} in ${sourceFile || location.href}`);
        });
      });
      // The event of a violation in a Worker stays in that Worker: only the log of the page shows it.
      const listening: Promise<void>[] = [];
      const listenToWorkers = async (page: Page) => {
        const session = await context.newCDPSession(page);
        session.on('Log.entryAdded', ({ entry: { source, text } }) => {
          if (source === 'worker' && /violates .*Content Security Policy directive/.test(text)) {
            problems.push(`policy violation: ${text}`);
          }
        });
        // Also sends the entries already in the log.
        await session.send('Log.enable');
      };
      context.on('page', (page) => {
        listening.push(
          listenToWorkers(page).catch((error) => {
            if (!page.isClosed()) problems.push(`the guard cannot read the log of a page: ${error}`);
          }),
        );
      });
      await context.clock.setFixedTime('2026-01-15T10:00:00+01:00');
      await use(problems);
      await Promise.all(listening);
      // A round trip to each page, so that the violations already raised arrive.
      await Promise.all(context.pages().map((page) => page.evaluate(() => {}).catch(() => {})));
      expect(problems, 'the page made a forbidden request or broke the security policy').toEqual([]);
    },
    { auto: true },
  ],
});

export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    violations.map(({ id, help, nodes }) => ({ id, help, nodes: nodes.map(({ html }) => html) })),
  ).toEqual([]);
}
