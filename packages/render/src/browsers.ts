import type { Page } from 'playwright';
import type { launch as launchChromium } from './chromium.ts';
import { failure } from './failure.ts';

const MAX_RUNNING = 2;
const MAX_WAITING = 10;
const PROBE_TIMEOUT_MS = 5000;
// Exports in a row that expired: beyond this, Chromium is thought to hang.
const MAX_EXPIRED = 2;

// `exportPage`: the page of the application is open. Rejects with a `statusCode`: 503 when too many exports wait,
// 504 after the timeout, which starts with the browser. `probe` may also reject, with the reason.
export type Browsers = {
  exportPage<T>(use: (page: Page) => Promise<T>, timeoutMs: number): Promise<T>;
  probe(): Promise<boolean>;
  close(): Promise<void>;
};

export function createBrowsers({
  launch,
  appUrl,
}: {
  launch: typeof launchChromium;
  appUrl: string;
}): Browsers {
  const { origin } = new URL(appUrl);
  // For each open browser: how to give up what it does. It is then killed.
  const open = new Map<Promise<unknown>, (error: Error) => void>();
  const waiting: PromiseWithResolvers<void>[] = [];
  const inFlight = new Set<{ until: number }>();
  let running = 0;
  let expired = 0;
  let closed = false;

  // One browser for one page. Always killed: close() waits for a page that hangs.
  function withPage<T>(use: (page: Page) => Promise<T>, timeoutMs: number): Promise<T> {
    if (closed) return Promise.reject(failure(503, 'The service stops'));
    const { promise: abandoned, reject: abandon } = Promise.withResolvers<never>();
    const run = async () => {
      const opening = launch();
      const timer = setTimeout(() => abandon(failure(504, 'Chromium took too long')), timeoutMs);
      const work = async () => {
        const { browser } = await opening;
        // Playwright may never answer the opening of a page when Chromium dies during it.
        browser.on('disconnected', () => abandon(new Error('Chromium stopped')));
        const context = await browser.newContext({ serviceWorkers: 'block' });
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
        );
        return use(await context.newPage());
      };
      try {
        return await Promise.race([work(), abandoned]);
      } finally {
        clearTimeout(timer);
        // A launch that fails has nothing to kill.
        const chromium = await opening.catch(() => undefined);
        await chromium?.kill();
      }
    };
    const done = run().finally(() => open.delete(done));
    open.set(done, abandon);
    return done;
  }

  async function takePlace(): Promise<void> {
    if (running < MAX_RUNNING) {
      running += 1;
      return;
    }
    if (waiting.length >= MAX_WAITING) throw failure(503, 'Too many exports');
    const turn = Promise.withResolvers<void>();
    waiting.push(turn);
    await turn.promise;
  }
  function leavePlace(): void {
    const next = waiting.shift();
    // The place goes from one to the other: nobody can take it in between.
    if (next) next.resolve();
    else running -= 1;
  }

  return {
    async exportPage(use, timeoutMs) {
      await takePlace();
      const deadline = { until: performance.now() + timeoutMs };
      inFlight.add(deadline);
      try {
        const result = await withPage(async (page) => {
          const response = await page.goto(appUrl);
          if (!response?.ok()) throw new Error(`The page to print answered ${response?.status()}`);
          return use(page);
        }, timeoutMs);
        expired = 0;
        return result;
      } catch (error) {
        expired = (error as { statusCode?: number }).statusCode === 504 ? expired + 1 : 0;
        throw error;
      } finally {
        inFlight.delete(deadline);
        leavePlace();
      }
    },

    async probe() {
      const suspect = expired >= MAX_EXPIRED;
      // An export that goes on is a proof of life. Printing beside it would only slow it down.
      if (running > 0) return !suspect && [...inFlight].some(({ until }) => performance.now() < until);
      const pdf = await withPage(async (page) => {
        await page.setContent('<p>MapStudio</p>');
        return page.pdf();
      }, PROBE_TIMEOUT_MS);
      const printed = Buffer.from(pdf.subarray(0, 5)).toString('latin1') === '%PDF-';
      // Reported once, then forgotten if Chromium prints: no export may come to prove it when the service is down.
      if (printed) expired = 0;
      return printed && !suspect;
    },

    async close() {
      closed = true;
      const stopping = failure(503, 'The service stops');
      // Those that wait take the freed places, and are refused in turn.
      const pages = [...open.keys()];
      for (const abandon of open.values()) abandon(stopping);
      await Promise.allSettled(pages);
    },
  };
}
