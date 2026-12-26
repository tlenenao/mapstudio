import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export { expect };

// `problems` collects what the guard reports, and must be empty at the end of the test. Only the tests of
// the guard itself read it. Its limits:
// - a request fired after the last line of a test may escape: end a test on a visible result;
// - a context made with browser.newContext() has no guard;
// - a route set by a test comes before the guard, which then does not see the request.
export const test = base.extend<{ problems: string[]; fixedClock: boolean }>({
  // False to measure images: the clock of Playwright replaces requestAnimationFrame by a timer.
  fixedClock: [true, { option: true }],
  problems: [
    async ({ context, baseURL, fixedClock }, use) => {
      const problems: string[] = [];
      // Covers the Workers, unlike scripts/offline.mjs.
      await context.route('**', (route) => {
        const url = route.request().url();
        if (new URL(url).origin === baseURL) return route.continue();
        problems.push(`request to ${url}`);
        return route.abort();
      });
      // The routes do not see where a redirection leads.
      context.on('request', (request) => {
        const url = request.url();
        if (request.redirectedFrom() && new URL(url).origin !== baseURL)
          problems.push(`redirection to ${url}`);
      });
      await context.exposeBinding('reportProblem', (_, problem: string) => {
        problems.push(problem);
      });
      await context.addInitScript(() => {
        const { reportProblem } = window as unknown as { reportProblem: (problem: string) => void };
        addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI, sourceFile }) => {
          reportProblem(
            `policy violation: ${effectiveDirective} ${blockedURI} in ${sourceFile || location.href}`,
          );
        });
        // Its requests and its violations belong to no page: nothing here would see them.
        window.SharedWorker = class {
          constructor(url: string | URL) {
            reportProblem(`SharedWorker ${url}`);
            throw new Error('SharedWorker: not covered by the guard of the tests');
          }
        } as unknown as typeof SharedWorker;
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
      if (fixedClock) await context.clock.setFixedTime('2026-01-15T10:00:00+01:00');
      await use(problems);
      await Promise.all(listening);
      // A round trip to each page, so that the violations already raised arrive.
      await Promise.all(context.pages().map((page) => page.evaluate(() => {}).catch(() => {})));
      expect(problems, 'the page made a forbidden request or broke the security policy').toEqual([]);
    },
    { auto: true },
  ],
});

/** The open list: that of a field, or that of a choice. The options of the closed ones are in the page too. */
export const listbox = (page: Page) => page.locator('select:open, [role=listbox]');

/** `except`: a rule that a test replaces by a check of its own, with the reason there. */
export async function expectAccessible(page: Page, except: readonly string[] = []): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    // The last one is the size of the targets.
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .disableRules([...except])
    .analyze();
  const found = violations.map(({ id, help, nodes }) => ({
    ...{ id, help },
    // The frame of a block, and the text field that takes its place, have the size of the block on the drawn page, at
    // the zoom that the person chose: WCAG leaves out a target whose size is essential. Nothing else is left out.
    nodes: nodes
      .map(({ html }) => html)
      .filter(
        (html) => id !== 'target-size' || !/^<(button [^>]*data-frame=|div [^>]*class="tiptap )/.test(html),
      ),
  }));
  expect(found.filter(({ nodes }) => nodes.length > 0)).toEqual([]);
}

/** A press, a move and a release before the screen has drawn any of them, as a quick hand does. In shares of the box. */
export const flick = (locator: Locator, from: readonly [number, number], to: readonly [number, number]) =>
  locator.evaluate(
    (node, [from, to]) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      const send = (type: string, [x, y]: readonly [number, number]) =>
        node.dispatchEvent(
          new PointerEvent(type, {
            ...{ bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: 'mouse' },
            ...{
              clientX: left + x * width,
              clientY: top + y * height,
              buttons: type === 'pointerup' ? 0 : 1,
            },
          }),
        );
      // The browser gives no capture to a press that it did not see.
      node.hasPointerCapture = () => true;
      send('pointerdown', from);
      send('pointermove', to);
      send('pointerup', to);
      Reflect.deleteProperty(node, 'hasPointerCapture');
    },
    [from, to] as const,
  );
