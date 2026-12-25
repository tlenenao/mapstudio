// Apart from edges.ts: only the page to render needs it, and the editor would load it for nothing.
import type { ComputedBlock, ComputedPage } from '@mapstudio/core';
import { type Area, missingOf, paintedBy } from './edges.ts';

/**
 * The plain areas of a block that are at the edge of the page, continued to the end of the bleed. To paint under it:
 * inside the page, they are only where it already has their colour.
 */
export function bleedOf(block: ComputedBlock, format: ComputedPage['format'], bleed: number): Area[] {
  return paintedBy(block).plain.flatMap(({ corners: [head, foot], fill, ...area }) => {
    const [top, right, bottom, left] = missingOf(block, area, format, bleed);
    const { x, y, width, height } = area;
    const across = { x: x - left, width: width + left + right };
    const up = { y: y - top, height: height + top + bottom };
    // Round corners stay as they are: each side goes on by its straight part.
    const radius = Math.max(head, foot);
    if (radius === 0) return top + right + bottom + left > 0 ? [{ ...across, ...up, fill }] : [];
    const straight = height - head - foot;
    return [
      ...(left + right > 0 && straight > 0 ? [{ ...across, y: y + head, height: straight, fill }] : []),
      ...(top + bottom > 0 ? [{ x: x + radius, width: width - 2 * radius, ...up, fill }] : []),
    ];
  });
}
