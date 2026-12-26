// Whether a style gets in the way: the blocks first, the maps once the person is calm (ADR-71). Two live maps, drawn by
// the real SDK against the fake services, without a graphics card.
import type { Page, TestInfo } from '@playwright/test';
import { ADDRESSES, type Maps, simulateMaps, WEBMAPS } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { RestylePage } from './pages/map-restyle.tsx';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';
import { listen, longestInteraction, slowDown } from './scenarios/measure.ts';

const test = base.extend<{ portal: Portal; maps: Maps }>({
  portal: async ({ context }, use) => {
    const portal = await simulatePortal(context);
    await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
    await use(portal);
  },
  maps: async ({ context, portal }, use) => use(await simulateMaps(context, portal)),
});
test.use({
  fixedClock: false,
  // The first one as in the common configuration. No graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 90_000 });

const read = <K extends 'drawings' | 'steps' | 'style'>(page: Page, name: K) =>
  page.evaluate(
    (name) => (window as unknown as { restylePage: RestylePage }).restylePage[name](),
    name,
  ) as Promise<ReturnType<RestylePage[K]>>;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const colors = (page: Page) =>
  page.locator('li').evaluateAll((all) => all.map((one) => one.getAttribute('data-color')));
const says = (page: Page) => page.getByRole('status');
const record = (info: TestInfo, description: string) => {
  info.annotations.push({ type: 'record', description });
  console.log(description);
};
/** Resolves when no redraw began for a while, and all have ended. */
async function drawn(page: Page): Promise<void> {
  await page.waitForTimeout(600);
  await expect.poll(async () => (await read(page, 'drawings')).every(({ to }) => to > 0)).toBe(true);
}
/** Two live maps, and classes on the zones of the first one. */
async function open(page: Page): Promise<void> {
  await listen(page);
  await page.goto('/tests/pages/map-restyle.html');
  await page.waitForFunction(() => 'restylePage' in window);
  await page.evaluate(
    (webmaps) => (window as unknown as { restylePage: RestylePage }).restylePage.open(webmaps),
    [WEBMAPS.simple, WEBMAPS.groups] as [string, string],
  );
  await expect(page.locator('[data-map="live"]')).toHaveCount(2, { timeout: 30_000 });
  await button(page, 'Classes').click();
  await expect(page.locator('li')).toHaveCount(5);
  await drawn(page);
}

test('a palette, then a drag at once: the map waits for the end of the gesture', async ({
  page,
  maps: _,
  portal,
}, info) => {
  await open(page);
  await slowDown(page);
  const [before, count] = [await colors(page), (await read(page, 'drawings')).length];
  const note = await page.locator('[data-note]').boundingBox();
  if (!note) throw new Error('No note');
  await page.evaluate(() => {
    const { seen } = window as unknown as { seen: { interactions: number[] } };
    seen.interactions.length = 0;
  });
  await button(page, 'Inverser').click();
  // The legend first.
  expect(await colors(page)).toEqual(before.toReversed());
  await page.mouse.move(note.x + 20, note.y + 10);
  await page.mouse.down();
  await page.evaluate(() => {
    const images = { count: 0, start: performance.now() };
    Object.assign(window, { images });
    const next = () => {
      images.count++;
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  await page.mouse.move(note.x + 200, note.y + 60, { steps: 90 });
  const speed = await page.evaluate(() => {
    const { images } = window as unknown as { images: { count: number; start: number } };
    return (1000 * images.count) / (performance.now() - images.start);
  });
  expect(await read(page, 'drawings')).toHaveLength(count);
  const released = await page.evaluate(() => performance.now());
  await page.mouse.up();
  await drawn(page);
  const drawings = await read(page, 'drawings');
  expect(drawings).toHaveLength(count + 1);
  expect(drawings.at(-1)?.from).toBeGreaterThan(released);
  const inp = await longestInteraction(page);
  record(info, `palette then drag, processor 4 times slower: ${Math.round(speed)} images/s, INP ${inp} ms`);
  // The machine of the developers is shared: only a record there.
  if (process.env.CI) expect(inp).toBeLessThan(200);
  await expectNoLeak(page, portal);
});
test('ten palettes in two seconds: ten steps, and one drawing', async ({ page, maps: _ }, info) => {
  await open(page);
  await slowDown(page);
  const [steps, count] = [await read(page, 'steps'), (await read(page, 'drawings')).length];
  // Three in turn, so that the tenth is not the first one: the map would have nothing to draw.
  await button(page, 'Palette suivante').focus();
  const start = Date.now();
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(Math.max(0, start + 200 * i - Date.now()));
    await page.keyboard.press('Enter');
  }
  expect(await read(page, 'steps')).toBe(steps + 10);
  await drawn(page);
  const drawings = (await read(page, 'drawings')).slice(count);
  const inp = await longestInteraction(page);
  record(
    info,
    `ten palettes: ${drawings.length} drawings, INP ${inp} ms, drawn in ${drawings.map(({ from, to }) => Math.round(to - from))} ms`,
  );
  expect(drawings).toHaveLength(1);
  if (process.env.CI) expect(inp).toBeLessThan(200);
});
test('from the choice to the new drawing', async ({ page, maps: _ }, info) => {
  await open(page);
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const count = (await read(page, 'drawings')).length;
    // The time of the press, in the page.
    await page.evaluate(() =>
      addEventListener('click', ({ timeStamp }) => Object.assign(window, { chosen: timeStamp }), {
        capture: true,
        once: true,
      }),
    );
    await button(page, 'Inverser').click();
    await drawn(page);
    const all = await read(page, 'drawings');
    expect(all).toHaveLength(count + 1);
    const chosen = await page.evaluate(() => (window as unknown as { chosen: number }).chosen);
    times.push(Math.round((all.at(-1)?.to ?? 0) - chosen));
  }
  record(info, `from a palette to its map: ${times.join(', ')} ms`);
  if (process.env.CI) expect(times.toSorted((a, b) => a - b)[2]).toBeLessThan(500);
});
test('an undo while it computes: the style before, and no late answer', async ({ page, maps }) => {
  await open(page);
  await button(page, 'Inverser').click();
  await drawn(page);
  const count = (await read(page, 'drawings')).length;
  const gate = Promise.withResolvers<void>();
  maps.before = (url) => (url.pathname.endsWith('/generateRenderer') ? gate.promise : undefined);
  const asked = page.waitForRequest(/generateRenderer/);
  await button(page, 'quantile').click();
  await expect(button(page, 'quantile')).toHaveAttribute('aria-pressed', 'true');
  await asked;
  await expect(says(page)).toHaveText('Calcul…');
  await button(page, 'Annuler').click();
  await expect(says(page)).toHaveText('');
  await expect(button(page, 'quantile')).toHaveAttribute('aria-pressed', 'false');
  const style = await read(page, 'style');
  expect(style?.spec?.palette).toMatchObject({ reversed: false });
  gate.resolve();
  await drawn(page);
  expect(await read(page, 'style')).toEqual(style);
  // That of the undo.
  expect(await read(page, 'drawings')).toHaveLength(count + 1);
});
test('a refresh reads the server again, and the same values are no step', async ({ page, maps }) => {
  await open(page);
  const steps = await read(page, 'steps');
  const asked = () =>
    maps.requests.filter((request) => JSON.stringify(request).includes('generateRenderer')).length;
  const before = asked();
  expect(before).toBeGreaterThan(0);
  await button(page, 'Actualiser').click();
  await expect(says(page)).toHaveText('Rien de nouveau');
  expect(asked()).toBe(before + 1);
  expect(await read(page, 'steps')).toBe(steps);
});
test('offline a palette still works, and a method says why it does not', async ({
  page,
  context,
  maps: _,
}) => {
  await open(page);
  await context.route('https://portal.example/**', (route) => route.abort('internetdisconnected'));
  const before = await colors(page);
  await button(page, 'Inverser').click();
  expect(await colors(page)).toEqual(before.toReversed());
  await drawn(page);
  const style = await read(page, 'style');
  await button(page, 'quantile').click();
  await expect(says(page)).toContainText('n’a pas répondu', { timeout: 20_000 });
  await expect(button(page, 'natural-breaks')).toHaveAttribute('aria-pressed', 'true');
  expect(await read(page, 'style')).toEqual(style);
});
test('a layer that a policy protects is not read', async ({ page, maps }) => {
  await open(page);
  const { length } = maps.requests;
  await page.evaluate((url) => {
    const { restylePage } = window as unknown as { restylePage: RestylePage };
    restylePage.hide([{ url, indicator: 'repairs', name: 'Repairs', threshold: 5 }]);
  }, ADDRESSES.zones);
  await button(page, 'quantile').click();
  await expect(says(page)).toContainText('une règle de MapStudio la protège');
  await drawn(page);
  expect(maps.requests).toHaveLength(length);
});
