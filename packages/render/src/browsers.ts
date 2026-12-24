import type { Page } from 'playwright';
import type { launch as launchChromium } from './chromium.ts';
import { failure } from './failure.ts';

const MAX_RUNNING = 2;
const MAX_WAITING = 10;
const PROBE_TIMEOUT_MS = 5000;
// Exports in a row that expired while their browser was open: beyond this, Chromium is thought to hang, for a fixed time. Not for ever: no export
// may come to prove the contrary while the service is down.
const MAX_EXPIRED = 2;
const SUSPECT_MS = 120_000;

// What the making of one file works with. Whatever it starts must end soon after the signal.
export type Making = {
  signal: AbortSignal;
  // The page of the application, in a browser of its own, killed afterwards. It may be printed several times.
  open<T>(use: (page: Page) => Promise<T>): Promise<T>;
};
// Omitted: only the timeout and the end of the service stop the export.
export type Limits = { timeoutMs: number; signal?: AbortSignal | undefined };
// `make` covers the whole making of a file, Ghostscript included: two at once, ten that wait. Rejects with a
// `statusCode`: 503 when too many wait or when the service stops, 504 after the timeout, which starts with the work.
// `signal` cancels it, even while it waits: rejects with the reason of the signal, once everything has ended.
// A Chromium frozen while it starts is killed only when its launch gives up: it may outlive its export by about 30 s.
// `probe` may also reject, with the cause.
export type Browsers = {
  make<T>(file: (making: Making) => Promise<T>, limits: Limits): Promise<T>;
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
  const stop = new AbortController();
  const tasks = new Set<Promise<unknown>>();
  const waiting = new Set<PromiseWithResolvers<void>>();
  const inFlight = new Set<{ until: number }>();
  let running = 0;
  let expired = 0;
  let suspectUntil = 0;

  // Its signal comes with the timeout, with the end of the service, or with `asked`.
  function limited<T>(
    work: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    asked: AbortSignal,
  ): Promise<T> {
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(failure(504, 'The export took too long')), timeoutMs);
    const task = work(AbortSignal.any([asked, late.signal])).finally(() => {
      clearTimeout(timer);
      tasks.delete(task);
    });
    tasks.add(task);
    return task;
  }

  // One browser for one page. Always killed: close() waits for a page that hangs.
  async function withPage<T>(use: (page: Page) => Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    const { promise: abandoned, reject: abandon } = Promise.withResolvers<never>();
    const stopped = () => abandon(signal.reason);
    signal.addEventListener('abort', stopped);
    const opening = launch();
    const work = async () => {
      const { browser } = await opening;
      // Playwright may never answer the opening of a page when Chromium dies during it.
      const died = () => abandon(new Error('Chromium stopped'));
      browser.on('disconnected', died);
      if (!browser.isConnected()) died();
      const context = await browser.newContext({ serviceWorkers: 'block' });
      // By default each wait ends after 30 s. The timeout of the export is the only one, and the health counts it.
      context.setDefaultTimeout(0);
      await context.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      return use(await context.newPage());
    };
    try {
      return await Promise.race([work(), abandoned]);
    } finally {
      signal.removeEventListener('abort', stopped);
      // A launch that fails has nothing to kill.
      const chromium = await opening.catch(() => undefined);
      await chromium?.kill();
    }
  }

  async function takePlace(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (running < MAX_RUNNING) {
      running += 1;
      return;
    }
    if (waiting.size >= MAX_WAITING) throw failure(503, 'Too many exports');
    const turn = Promise.withResolvers<void>();
    const giveUp = () => {
      // Without effect once the place is given: the work then starts, and sees the signal.
      waiting.delete(turn);
      turn.reject(signal.reason);
    };
    waiting.add(turn);
    signal.addEventListener('abort', giveUp);
    try {
      await turn.promise;
    } finally {
      signal.removeEventListener('abort', giveUp);
    }
  }
  function leavePlace(): void {
    const [next] = waiting;
    // The place goes from one to the other: nobody can take it in between.
    if (next) {
      waiting.delete(next);
      next.resolve();
    } else running -= 1;
  }

  return {
    async make(file, { timeoutMs, signal: cancel }) {
      const asked = cancel ? AbortSignal.any([stop.signal, cancel]) : stop.signal;
      await takePlace(asked);
      const deadline = { until: performance.now() + timeoutMs };
      inFlight.add(deadline);
      let hung = false;
      try {
        const work = (signal: AbortSignal) =>
          file({
            signal,
            open: (use) =>
              withPage(async (page) => {
                const response = await page.goto(appUrl);
                if (!response?.ok()) throw new Error(`The page to print answered ${response?.status()}`);
                return use(page);
              }, signal).catch((error) => {
                hung = error.statusCode === 504;
                throw error;
              }),
          });
        const result = await limited(work, timeoutMs, asked);
        expired = 0;
        return result;
      } catch (error) {
        // Cancelled, it says nothing of Chromium.
        if (!asked.aborted) {
          // Once the page is printed, the maps or Ghostscript took the time.
          expired = hung ? expired + 1 : 0;
          if (expired >= MAX_EXPIRED) suspectUntil = performance.now() + SUSPECT_MS;
        }
        throw error;
      } finally {
        inFlight.delete(deadline);
        leavePlace();
      }
    },

    async probe() {
      if (expired >= MAX_EXPIRED && performance.now() < suspectUntil) return false;
      // An export that goes on is a proof of life. Printing beside it would only slow it down.
      if (running > 0) return [...inFlight].some(({ until }) => performance.now() < until);
      const print = async (page: Page) => {
        await page.setContent('<p>MapStudio</p>');
        return page.pdf();
      };
      const pdf = await limited((signal) => withPage(print, signal), PROBE_TIMEOUT_MS, stop.signal);
      return Buffer.from(pdf.subarray(0, 5)).toString('latin1') === '%PDF-';
    },

    async close() {
      stop.abort(failure(503, 'The service stops'));
      await Promise.allSettled(tasks);
    },
  };
}
