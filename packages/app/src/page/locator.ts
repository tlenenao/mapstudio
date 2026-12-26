import type { Entity, PageTheme, SvgNode, ZoneShapes } from '@mapstudio/core';
import type { ZoneExtent } from '@mapstudio/data';

// Millimetres.
const LOCATOR = 20;
const DETAIL = 0.1;
const DOT = 0.9;
// Of what a document can hold in one drawing.
const LONGEST = 200_000;
type Rings = readonly (readonly (readonly [number, number])[])[];
function boxOf(rings: Rings): ZoneExtent {
  const box = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
  for (const [x, y] of rings.flat()) {
    box.xmin = Math.min(box.xmin, x);
    box.ymin = Math.min(box.ymin, y);
    box.xmax = Math.max(box.xmax, x);
    box.ymax = Math.max(box.ymax, y);
  }
  return box;
}
/** The entity among its neighbours. Null: it would not say where it is. */
export function locatorOf({ zones }: ZoneShapes, { code }: Entity, { colors }: PageTheme): SvgNode | null {
  const own = zones.filter((zone) => zone.code.trim() === code.trim()).flatMap(({ rings }) => rings);
  const all = zones.flatMap(({ rings }) => rings);
  if (own.length === 0 || own.length === all.length) return null;
  const { xmin, ymin, xmax, ymax } = boxOf(all);
  const scale = LOCATOR / Math.max(xmax - xmin, ymax - ymin);
  const write = (rings: Rings) => {
    let d = '';
    for (const ring of rings) {
      let last = [Infinity, Infinity] as const;
      const kept = ring.flatMap(([x, y]) => {
        const at = [(x - xmin) * scale, (ymax - y) * scale] as const;
        if (Math.hypot(at[0] - last[0], at[1] - last[1]) < DETAIL) return [];
        last = at;
        return [at.map((side) => side.toFixed(2)).join(',')];
      });
      if (kept.length > 2) d += `M${kept.join('L')}Z`;
    }
    return d;
  };
  const [around, inside] = [write(all), write(own)];
  if (around.length > LONGEST) return null;
  const line = { stroke: colors.muted, 'stroke-width': 0.1 };
  const path = (d: string, fill: string): SvgNode => ({
    ...{ tag: 'path', children: [] },
    attributes: { d, fill, 'fill-rule': 'evenodd', ...line },
  });
  const box = boxOf(own);
  // Too small to be seen by its shape.
  const isDot = Math.max(box.xmax - box.xmin, box.ymax - box.ymin) * scale < 2 * DOT;
  const [cx, cy] = [(box.xmin + box.xmax) / 2 - xmin, ymax - (box.ymin + box.ymax) / 2];
  return {
    tag: 'svg',
    attributes: { viewBox: `0 0 ${(xmax - xmin) * scale} ${(ymax - ymin) * scale}` },
    children: [
      path(around, colors.surface),
      isDot
        ? {
            tag: 'circle',
            attributes: { cx: cx * scale, cy: cy * scale, r: DOT, fill: colors.primary },
            children: [],
          }
        : path(inside, colors.primary),
    ],
  };
}
