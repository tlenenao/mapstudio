import { newDefinition, pageOf } from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { dataBlock } from '../../src/blocks/data-blocks.ts';
import { test as served } from '../definitions.ts';
import { expect } from '../fixtures.ts';
import { signIn } from '../portal.ts';
import { blankFrames, calm, isTimed, listen, measure, measureFrames, untilShown } from './measure.ts';

const test = served.extend({ fixedClock: false });
test.setTimeout(isTimed ? 120_000 : 30_000);

const ID = '00000000-0000-4000-8000-000000000001';
const HELD = 'block-12';
const FRAME = `[data-frame="${HELD}"]`;

// What each gesture writes, and the keys, are tested by free.spec.ts.
for (const { name, from, changed } of [
  { name: 'Drag', from: FRAME, changed: 'x' },
  { name: 'Resize', from: '[data-handle="se"]', changed: 'width' },
  { name: 'Turn', from: '[data-handle="turn"]', changed: 'rotation' },
] as const)
  test(`P7 ${name} a detached block, page of 30 detached blocks`, async ({ page, service }) => {
    const blank = await blankFrames(page);
    const definition = newDefinition('page-1');
    definition.title = { mode: 'locked', text: 'Bilan' };
    definition.parameters.period = { kind: 'year', year: 2024 };
    for (let i = 0; i < 30; i++)
      pageOf(definition).blocks.push({
        ...dataBlock('kpi', `block-${i}`, REPAIRS),
        placement: {
          mode: 'free',
          rect: { x: 12 + 38 * (i % 5), y: 15 + 45 * Math.floor(i / 5), width: 34, height: 30 },
          // Turned, a block is also aligned by its box: the longest way.
          ...{ rotation: i % 2 ? 15 : 0, z: i, slot: null, density: null },
        },
      });
    service.seed(ID, definition);
    const placement = () => {
      const block = pageOf(service.find(ID).definition).blocks.find(({ id }) => id === HELD);
      if (block?.placement.mode !== 'free') throw new Error('back in the grid');
      return { ...block.placement.rect, rotation: block.placement.rotation };
    };
    const before = placement();
    await listen(page);
    // The last request of the opening, when the page is at rest: not one of the gesture.
    const opened = page.waitForRequest('**/api/definitions/*/model');
    await page.goto(`/e/${ID}`);
    await signIn(page);
    await expect(page.locator('main [data-block] [role="img"]')).toHaveCount(30);
    await page.locator(FRAME).click();
    await expect(page.locator('[data-handle="turn"]')).toBeVisible();
    await expect(page.getByText(/^Enregistré /).first()).toBeVisible();
    await opened;
    await calm(page);

    const box = await page.locator(from).boundingBox();
    if (!box) throw new Error(`${from} is not on the screen`);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const asked: string[] = [];
    page.on('request', (request) => asked.push(request.url()));
    await page.mouse.move(x, y);
    await measure(page, `P7 ${name}, from the press to the first image`, 100, () =>
      untilShown(page, FRAME, async () => {
        await page.mouse.down();
        await page.mouse.move(x + 8, y + 8);
      }),
    );
    await calm(page);
    await measureFrames(page, `P7 ${name} a detached block, page of 30`, blank, () =>
      page.mouse.move(x + 90, y + 60, { steps: isTimed ? 90 : 10 }),
    );
    expect(asked, 'requests during the gesture').toEqual([]);
    await page.mouse.up();
    await page.evaluate(() => void dispatchEvent(new Event('online')));
    await expect.poll(() => placement()[changed]).not.toBe(before[changed]);
  });
