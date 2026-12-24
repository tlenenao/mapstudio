import type { Rect } from '../schema/index.ts';

export type Guide = { axis: 'x' | 'y'; position: number };
export type Snap = { dx: number; dy: number; guides: readonly Guide[] };

// Far below what is visible: closer candidates are equal, and the first one wins. Otherwise rounding errors would
// choose, and the guide would jump during a drag.
const SAME_MM = 1e-6;

const edges = (start: number, size: number) => [start, start + size / 2, start + size];

// Smallest move that aligns an edge or the centre of `moving` with those of `targets`. All in millimetres.
export function snap(moving: Rect, targets: readonly Rect[], tolerance: number): Snap {
  const along = (axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'width' : 'height';
    let best: { shift: number; position: number } | null = null;
    for (const target of targets)
      for (const position of edges(target[axis], target[size]))
        for (const own of edges(moving[axis], moving[size])) {
          const shift = position - own;
          if (Math.abs(shift) <= tolerance && (!best || Math.abs(shift) < Math.abs(best.shift) - SAME_MM))
            best = { shift, position };
        }
    return best as { shift: number; position: number } | null;
  };
  const [x, y] = [along('x'), along('y')];
  return {
    dx: x?.shift ?? 0,
    dy: y?.shift ?? 0,
    guides: [
      ...(x ? [{ axis: 'x' as const, position: x.position }] : []),
      ...(y ? [{ axis: 'y' as const, position: y.position }] : []),
    ],
  };
}
