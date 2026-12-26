// What the export for a printer tells: it does not weigh on the page itself.
import {
  apply,
  type ComputedBlock,
  type ComputedPage,
  cornersOf,
  FORMATS,
  type Rect,
  transformed,
} from '@mapstudio/core';
import { missingOf, paintedBy, TOLERANCE } from './edges.ts';

/**
 * Askew, an area is not continued: it stops at the edge when a corner is within the bleed, or a side that leaves the
 * bleed there.
 */
function endsInBleed(
  { rect, rotation }: ComputedBlock,
  area: Rect,
  format: ComputedPage['format'],
  bleed: number,
) {
  const { width, height } = FORMATS[format];
  const middle = [rect.width / 2, rect.height / 2];
  const toPage = transformed([1, 0, 0, 1, rect.x, rect.y], `rotate(${rotation} ${middle})`);
  const corners = cornersOf(area).map((corner) => apply(toPage, corner));
  return corners.some(([x, y], i) => {
    const [toX, toY] = corners[(i + 1) % 4] as (typeof corners)[number];
    const [dx, dy] = [toX - x, toY - y];
    const crossings = [
      ...[-bleed - x, width + bleed - x].map((way) => way / dx),
      ...[-bleed - y, height + bleed - y].map((way) => way / dy),
    ];
    return [0, ...crossings].some((share) => {
      const [left, top] = [x + share * dx, y + share * dy];
      const out = [-left, left - width, -top, top - height];
      return (
        share >= 0 &&
        share <= 1 &&
        Math.max(...out) < bleed + TOLERANCE &&
        out.some((far) => far >= -TOLERANCE && far < bleed - TOLERANCE)
      );
    });
  });
}

/** Whether something that is seen stops at the edge of the page, where `bleedOf` (bleed.ts) cannot continue it. */
export function stopsAtEdge(block: ComputedBlock, format: ComputedPage['format'], bleed: number): boolean {
  const { width, height } = block.rect;
  const isAskew = block.rotation % 90 !== 0;
  const { plain, others } = ['map', 'image'].includes(block.content.kind)
    ? { plain: [], others: [{ x: 0, y: 0, width, height }] }
    : paintedBy(block);
  if (isAskew)
    return bleed > 0 && [...plain, ...others].some((area) => endsInBleed(block, area, format, bleed));
  return others.some((area) => missingOf(block, area, format, bleed).some((missing) => missing > TOLERANCE));
}
