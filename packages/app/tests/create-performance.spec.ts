import { simulateMaps, WEBMAPS } from './arcgis.ts';
import { test } from './definitions.ts';
import { expect } from './fixtures.ts';
import { signIn } from './portal.ts';
import { listen, slowDown } from './scenarios/measure.ts';
import { openWorkshop } from './workshop.ts';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
// The clock of the tests replaces the images by a timer.
test.use({ fixedClock: false });
for (const [isSlow, webmap] of [
  [true, ''],
  [false, ''],
  // The map comes after the pages, in its frame.
  [true, WEBMAPS.simple],
] as const)
  test(`the pages come soon${isSlow ? ', on a slow computer' : ' and leave the screen free'}${webmap && ', with a map of the Portal'}`, async ({
    page,
    portal,
    context,
  }) => {
    test.setTimeout(60_000);
    const link = (name: string | RegExp) => page.getByRole('link', { name });
    openWorkshop(portal, new Date());
    if (webmap) await simulateMaps(context, portal);
    portal.before = () => wait(300);
    await listen(page);
    await page.goto(`/new${webmap && `?webmap=${webmap}`}`);
    await signIn(page);
    if (isSlow) await slowDown(page);
    await link(/Atelier vélo/).click();
    await page.getByRole('button', { name: 'Suivant' }).click();
    await expect(link('Suivant')).toBeVisible();
    await page.evaluate(() => {
      const { seen } = window as unknown as { seen: { tasks: number[] } };
      const times: number[] = [];
      let start = Number.NaN;
      addEventListener(
        'click',
        ({ timeStamp }) => {
          start = timeStamp;
          seen.tasks = [];
        },
        { capture: true, once: true },
      );
      const look = () => {
        const count = document.querySelectorAll('main li [inert]').length;
        while (times.length < count) times.push(performance.now() - start);
        requestAnimationFrame(look);
      };
      look();
      Object.assign(window, { times });
    });
    await link('Suivant').click();
    await expect(page.locator('main li [inert]')).toHaveCount(4, { timeout: 20_000 });
    await page.waitForTimeout(500);
    const { times, tasks } = await page.evaluate(() => {
      const { times, seen } = window as unknown as { times: number[]; seen: { tasks: number[] } };
      return { times, tasks: seen.tasks };
    });
    const description = JSON.stringify({ isSlow, times: times.map(Math.round), tasks });
    test.info().annotations.push({ type: 'timing', description });
    expect(times[0]).toBeLessThan(2000);
    expect(times[2]).toBeLessThan(5000);
    if (!isSlow) expect(tasks.filter((duration) => duration > 50)).toEqual([]);
  });
