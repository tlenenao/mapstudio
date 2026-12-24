import type { Page } from '@playwright/test';

// `slowShare`: share of the images of 25 ms or more, at least one missed image (ADR-41).
export type Frames = { perSecond: number; slowShare: number };

// The rhythm of the main thread while `action` runs.
export async function recordFrames(page: Page, action: () => Promise<void>): Promise<Frames> {
  await page.evaluate(() => {
    const times: number[] = [];
    let request = 0;
    const tick = (time: number) => {
      times.push(time);
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    Object.assign(window, {
      stopFrames: () => {
        cancelAnimationFrame(request);
        return times;
      },
    });
  });
  await action();
  const times = await page.evaluate(() => (window as unknown as { stopFrames: () => number[] }).stopFrames());
  const lengths = times.slice(1).map((time, i) => time - (times[i] as number));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!(total > 0)) throw new Error('no image was drawn, or the clock of the page is stopped');
  return {
    perSecond: (1000 * lengths.length) / total,
    slowShare: lengths.filter((length) => length >= 25).length / lengths.length,
  };
}
