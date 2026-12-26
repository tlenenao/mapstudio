// Records, without a graphics card: how smooth a gesture is beside live maps, and how long the first map takes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Block, newDefinition, newMapBlock } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { simulateMaps, WEBMAPS } from './arcgis.ts';
import { test } from './definitions.ts';
import { expect } from './fixtures.ts';
import { signIn } from './portal.ts';

test.use({
  fixedClock: false,
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 90_000 });

const ID = '00000000-0000-4000-8000-000000000001';
const placed = (order: number, slot: 'main' | 'side') =>
  ({ placement: { mode: 'grid', slot, order, span: null } }) as const;
const map = (id: string, webmap: string, order: number): Block => ({
  ...newMapBlock(id, placed(order, 'main').placement, webmap),
  alt: id,
});
const NOTE: Block = {
  ...{ id: 'note', type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: 'note' }] }],
  ...placed(0, 'side'),
};

/** Drags the note, and gives up at the end: images each second, and the longest wait of an event. */
async function drag(page: Page) {
  const frame = page.locator('[data-frame="note"]');
  const { x, y } = (await frame.boundingBox()) ?? { x: 0, y: 0 };
  await page.mouse.move(x + 5, y + 5);
  await page.mouse.down();
  await page.evaluate(() => {
    const record = { images: 0, longest: 0, start: performance.now() };
    Object.assign(window, { record });
    const count = () => {
      record.images++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) record.longest = Math.max(record.longest, duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  });
  await page.mouse.move(x + 65, y + 45, { steps: 60 });
  const seen = await page.evaluate(() => {
    const { record } = window as unknown as {
      record: { images: number; longest: number; start: number };
    };
    return { ...record, seconds: (performance.now() - record.start) / 1000 };
  });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  return `${Math.round(seen.images / seen.seconds)} images/s, longest event ${Math.round(seen.longest)} ms`;
}

test('a gesture beside 0, 1 and 2 live maps, and the first map', async ({
  page,
  context,
  portal,
  service,
}, info) => {
  const record = (description: string) => info.annotations.push({ type: 'record', description });
  await simulateMaps(context, portal);
  service.seed(ID, {
    ...newDefinition('page-1'),
    pages: [
      {
        id: 'page-1',
        grid: null,
        blocks: [map('one', WEBMAPS.simple, 0), map('two', WEBMAPS.groups, 1), NOTE],
      },
    ],
  });
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await page.locator('[data-map]').first().waitFor();
  const start = Date.now();
  await page.locator('[data-map="picture"]').first().waitFor({ timeout: 60_000 });
  const first = Date.now() - start;
  record(`first map: ${first} ms`);
  // The machine of the developers is shared: only a record there.
  if (process.env.CI) expect(first).toBeLessThan(4000);
  await expect(page.locator('[data-map="picture"]')).toHaveCount(2, { timeout: 60_000 });
  record(`no live map: ${await drag(page)}`);
  for (const [i, id] of ['one', 'two'].entries()) {
    await page.locator(`[data-frame="${id}"]`).click();
    await expect(page.locator('[data-map="live"]')).toHaveCount(i + 1, { timeout: 30_000 });
    record(`${i + 1} live: ${await drag(page)}`);
  }

  const session = await context.newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.reload();
  await page.locator('[data-map]').first().waitFor({ timeout: 60_000 });
  const slow = Date.now();
  await page.locator('[data-map="picture"]').first().waitFor({ timeout: 60_000 });
  record(`first map, processor 4 times slower: ${Date.now() - slow} ms`);
  console.log(info.annotations.map(({ description }) => description).join('\n'));
});

// The application that is delivered takes 10. One `await` at the top of a page of the tests, and Rolldown no longer puts
// the files of this build together: 389 of them, and a first map that nobody waits for.
test('the SDK comes in a few files here too, as in the application', () => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, '../dist-test/.vite/manifest.json'), 'utf8'),
  );
  const files = new Set<string>();
  const add = (name: string) => {
    if (files.has(name)) return;
    files.add(name);
    for (const one of manifest[name].imports ?? []) add(one);
  };
  add('../map/src/index.ts');
  expect(files.size).toBeLessThan(100);
});
