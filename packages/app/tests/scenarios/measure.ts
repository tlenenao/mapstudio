import { type Page, test } from '@playwright/test';
import { type Frames, recordFrames } from '../frames.ts';

/** Otherwise each scenario only runs, at full speed. */
export const isTimed = process.env.TIMINGS === '1';
export type Timing = {
  name: string;
  /** Milliseconds. Null: the images of a gesture, compared with those of a blank page. */
  budget: number | null;
  figures: { duration?: number; longTasks: number; longestTask: number } & Partial<
    Record<'perSecond' | 'slowShare' | 'blankPerSecond' | 'blankSlowShare', number>
  >;
};

/** What the page itself must keep: a task or an interaction is only seen by who was listening. */
export const listen = (page: Page) =>
  page.addInitScript(() => {
    const seen = { tasks: [] as number[], interactions: [] as number[] };
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) seen.tasks.push(duration);
    }).observe({ type: 'longtask' });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[])
        if (entry.interactionId) seen.interactions.push(entry.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    Object.assign(window, { seen });
  });
type Seen = { seen: { tasks: number[]; interactions: number[] } };

/** Four times slower. For the page only: neither its Workers nor the drawing process (ADR-41). */
export async function slowDown(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}

export const note = (timing: Timing) =>
  test.info().annotations.push({ type: 'timing', description: JSON.stringify(timing) });
const forget = (page: Page) =>
  page.evaluate(() => {
    const { seen } = window as unknown as Partial<Seen>;
    if (seen) Object.assign(seen, { tasks: [], interactions: [] });
  });
async function longTasks(page: Page) {
  const tasks = await page.evaluate(() => (window as unknown as Seen).seen.tasks);
  return { longTasks: tasks.length, longestTask: Math.max(0, ...tasks) };
}
/** Longest since `measure` began. Every one counts, although the INP leaves out one in fifty. */
export const longestInteraction = (page: Page) =>
  // Those under the threshold are not told.
  page.evaluate(() => Math.max(16, ...(window as unknown as Seen).seen.interactions));
/** Longest since `measure` began: 0 when none was over 50 ms. Given back by its action, the budget is about it. */
export const longestTask = async (page: Page) => (await longTasks(page)).longestTask;

async function traced(page: Page, name: string, action: () => Promise<void>): Promise<void> {
  const browser = page.context().browser();
  if (!process.env.TRACES || !browser) return action();
  const path = `${process.env.TRACES}/${name.replace(/\W+/g, '-')}.json`;
  await browser.startTracing(page, { path });
  await action().finally(() => browser.stopTracing());
}

/** `action` returns the milliseconds that it read in the page, or else is timed from here. */
export async function measure(
  page: Page,
  name: string,
  budgetMs: number,
  action: () => Promise<number> | Promise<void>,
): Promise<void> {
  if (!isTimed) return void (await action());
  await slowDown(page);
  await forget(page);
  await traced(page, name, async () => {
    const start = performance.now();
    const read = await action();
    const duration = typeof read === 'number' ? read : performance.now() - start;
    note({ name, budget: budgetMs, figures: { duration, ...(await longTasks(page)) } });
  });
}
/** The images of a gesture, beside `blank`: those of a blank page, in the same browser. */
export async function measureFrames(
  page: Page,
  name: string,
  blank: Frames | null,
  gesture: () => Promise<void>,
): Promise<void> {
  if (!blank) return gesture();
  await slowDown(page);
  await forget(page);
  await traced(page, name, async () => {
    const frames = await recordFrames(page, gesture);
    const beside = { blankPerSecond: blank.perSecond, blankSlowShare: blank.slowShare };
    note({ name, budget: null, figures: { ...frames, ...beside, ...(await longTasks(page)) } });
  });
}
/** Before anything else is opened in `page`. Null: nothing is timed. */
export async function blankFrames(page: Page): Promise<Frames | null> {
  if (!isTimed) return null;
  await slowDown(page);
  return recordFrames(page, () => page.waitForTimeout(1500));
}

/**
 * Milliseconds to the image where the elements of `selector` changed, in number or in style. From the last press
 * of `action`, or without it from the beginning of the document. The image itself counts: one too many at most.
 */
export async function untilShown(page: Page, selector: string, action?: () => Promise<void>) {
  await page.evaluate(
    ([selector, fromPress]) => {
      const look = () =>
        [...document.querySelectorAll<HTMLElement>(selector)].map(({ style }) => `|${style.cssText}`).join();
      const before = fromPress ? look() : '';
      let start = fromPress ? Number.NaN : 0;
      const pressed = ({ timeStamp }: Event) => {
        if (fromPress) start = timeStamp;
      };
      for (const type of ['pointerdown', 'keydown', 'change-asked'])
        addEventListener(type, pressed, { capture: true });
      const shown = new Promise<number>((done, fail) => {
        const step = () => {
          const spent = performance.now() - start;
          if (spent > 20_000) fail(new Error(`not shown after 20 s: ${selector}`));
          else if (spent >= 0 && look() !== before)
            requestAnimationFrame(() => done(performance.now() - start));
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      // Waited for below, perhaps after it failed.
      shown.catch(() => {});
      Object.assign(window, { shown });
    },
    [selector, action !== undefined] as const,
  );
  await action?.();
  return page.evaluate(() => (window as unknown as { shown: Promise<number> }).shown);
}
/** Nothing left to do from the last gesture. Chromium sometimes only says so after 30 s. */
export const calm = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestIdleCallback(() => done(), { timeout: 1000 })));
