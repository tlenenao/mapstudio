import type { Locator, Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import type { Label } from './pages/view.tsx';

const MM = 96 / 25.4;
const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
// In millimetres, from the corner of the window.
async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('not on the screen');
  return [box.x, box.y, box.width, box.height].map((value) => value / MM);
}
// The browser places by sixty-fourths of a pixel.
const near = (box: number[]) => box.map((value) => expect.closeTo(value, 1));
const open = (page: Page, edges: string) => page.goto(`/tests/pages/view.html?edges=${edges}`);
const sheet = (page: Page) => page.locator('main > div');

test('a page is as large as its format, and its bleed goes around it', async ({ page }) => {
  await open(page, 'trim');
  expect(await boxOf(sheet(page))).toEqual(near([0, 0, 210, 297]));
  expect(await boxOf(block(page, 'map'))).toEqual(near([10, 110, 60, 40]));
  await open(page, 'bleed');
  expect(await boxOf(sheet(page))).toEqual(near([0, 0, 216, 303]));
  expect(await boxOf(block(page, 'map'))).toEqual(near([13, 113, 60, 40]));
});

test('a block turns around its centre', async ({ page }) => {
  await open(page, 'trim');
  expect(await boxOf(block(page, 'turned'))).toEqual(near([20, 50, 20, 40]));
});

test('a drawing is an image with a name, in its own frame', async ({ page }) => {
  await open(page, 'trim');
  const image = block(page, 'drawing').getByRole('img', { name: 'Visites : 240', exact: true });
  expect(await boxOf(image)).toEqual(near([15, 12, 35, 38]));
  await expect(image.locator('path')).toHaveCSS('stroke-width', '2px');
  await expect(image.locator('text')).toHaveCSS('text-anchor', 'end');
  await expect(page.locator('figure')).toHaveCount(0);
});

const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
for (const id of ['bar', 'figure'] as const) {
  test(`the labels of a drawing keep their font, size, colour and width: ${id}`, async ({ page }) => {
    await open(page, 'trim');
    await expect(block(page, id).locator('text')).not.toHaveCount(0);
    const expected = await page.evaluate(
      (name) => (window as unknown as { labels: Record<string, Label[]> }).labels[name] ?? [],
      id,
    );
    const drawn = await block(page, id)
      .locator('text')
      .evaluateAll((all) =>
        all.map((one) => {
          const { fontFamily, fontStyle, fontSize, fontWeight, fill } = getComputedStyle(one);
          return {
            look: { text: one.textContent, fontFamily, fontStyle, fontWeight, fill },
            size: Number.parseFloat(fontSize),
            width: (one as SVGTextElement).getComputedTextLength(),
          };
        }),
      );
    expect(drawn.map(({ look }) => look)).toEqual(
      expected.map(({ text, weight, fill }) => ({
        text,
        fontFamily: '"Source Sans 3"',
        fontStyle: 'normal',
        fontWeight: String(weight),
        fill: rgb(fill),
      })),
    );
    expected.forEach(({ text, size, width }, i) => {
      expect(drawn[i]?.size, text).toBeCloseTo(size, 2);
      // As in text.spec.ts: the browser rounds each letter down.
      expect((drawn[i]?.width ?? 0) - width, text).toBeLessThanOrEqual(0.02);
      expect(width - (drawn[i]?.width ?? 0), text).toBeLessThanOrEqual(text.length / 64);
    });
  });
}

test('a decorative block is hidden from screen readers', async ({ page }) => {
  await open(page, 'trim');
  for (const id of ['ornament', 'flat', 'upright'])
    await expect(block(page, id).locator('[aria-hidden="true"]')).toHaveCount(1);
  await expect(page.locator('[data-block] [role="img"]')).toHaveCount(5);
  await expect(block(page, 'turned').getByRole('img', { name: 'Bande', exact: true })).toBeVisible();
  await expectAccessible(page);
});

test('a line runs along the longer side of its block', async ({ page }) => {
  await open(page, 'trim');
  const point = 25.4 / 72;
  const flat = block(page, 'flat').locator('div');
  expect(await boxOf(flat)).toEqual(near([60, 65 - point / 2, 40, point]));
  expect(await boxOf(block(page, 'upright').locator('div'))).toEqual(near([115 - point / 2, 60, point, 40]));
  await expect(flat).toHaveCSS('background-color', 'rgb(180, 71, 15)');
});

test('a line wider than its column is cut at the edge of its block', async ({ page }) => {
  await open(page, 'trim');
  const line = await boxOf(block(page, 'wide').locator('[data-line]'));
  expect(line[2]).toBeGreaterThan(30);
  // What the author can see and touch, 5 mm inside the edge of the block and 5 mm outside.
  const y = ((line[1] ?? 0) + (line[3] ?? 0) / 2) * MM;
  const seen = (x: number) =>
    page.evaluate(
      ([left, top]) => !!document.elementFromPoint(left ?? 0, top ?? 0)?.closest('[data-block="wide"]'),
      [x * MM, y],
    );
  expect(await seen(135)).toBe(true);
  expect(await seen(145)).toBe(false);
});

test('a map is a named frame painted with its background', async ({ page }) => {
  await open(page, 'trim');
  const map = block(page, 'map').getByRole('img', { name: 'Carte des zones', exact: true });
  expect(await boxOf(map)).toEqual(near([10, 110, 60, 40]));
  await expect(map).toHaveCSS('background-color', 'rgb(223, 234, 246)');
});
