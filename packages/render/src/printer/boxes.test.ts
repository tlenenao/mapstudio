import { expect, test } from 'vitest';
import { pageBoxes } from './boxes.ts';

test('the marks are around the bleed, which is around the page', () => {
  const boxes = pageBoxes({ width: 210, height: 297 }, 3, 7);
  const mm = (box: number[]) => box.map((points) => Number(((points / 72) * 25.4).toFixed(6)));
  expect(mm(boxes.media)).toEqual([0, 0, 230, 317]);
  expect(mm(boxes.bleed)).toEqual([7, 7, 223, 310]);
  expect(mm(boxes.trim)).toEqual([10, 10, 220, 307]);
});
test('without a bleed, it is the page itself', () => {
  const { bleed, trim } = pageBoxes({ width: 210, height: 297 }, 0, 7);
  expect(bleed).toEqual(trim);
});
