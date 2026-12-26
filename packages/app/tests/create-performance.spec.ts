import { test } from './definitions.ts';
import { expect } from './fixtures.ts';
import { signIn } from './portal.ts';
import { listen, slowDown } from './scenarios/measure.ts';
import { openWorkshop } from './workshop.ts';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
// The clock of the tests replaces the images by a timer.
test.use({ fixedClock: false });
for (const isSlow of [true, false])
  test(`the pages come soon${isSlow ? ', on a slow computer' : ' and leave the screen free'}`, async ({
    page,
    portal,
  }) => {
    test.setTimeout(60_000);
    const link = (name: string | RegExp) => page.getByRole('link', { name });
    openWorkshop(portal, new Date());
    portal.before = () => wait(300);
    await listen(page);
    await page.goto('/new');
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
    await expect(page.locator('main li [inert]')).toHaveCount(3, { timeout: 20_000 });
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
