// What a crop leaves of a drawing. On demand: few pages have a drawing.
import {
  apply,
  boxOf,
  type Matrix,
  type Rect,
  ringsIn,
  type SvgAttributes,
  type SvgNode,
  transformed,
} from '@mapstudio/core';

// The curves are followed by short lines, which may pass inside of them.
const CURVED = 0.05;
/** How far a stroke reaches from its line, on the page of the drawing. At most: a shape is only taken off when it is surely not seen. */
function reachOf(
  tag: string,
  {
    stroke = 'none',
    'stroke-width': width = 1,
    'stroke-linejoin': join = 'miter',
    'stroke-miterlimit': limit = 4,
  }: SvgAttributes,
  [a, b, c, d]: Matrix,
): number {
  if (stroke === 'none') return 0;
  // Its square ends, or its sharp corners.
  const far = tag === 'path' && join === 'miter' ? Math.max(limit, Math.SQRT2) : Math.SQRT2;
  return (width / 2) * far * Math.hypot(a, b, c, d);
}

type Cut = { kept: SvgNode; isOver: boolean };
// The last one of each: the page is composed again at each change, and a large drawing takes a tenth of a second.
const last = new WeakMap<SvgNode, Cut & { by: string }>();
/**
 * Without the shapes that are wholly outside `part`: they would stay in the file, where anyone can find them.
 * `isOver`: some go beyond its edge, and are there as a whole.
 */
export function cut(drawing: SvgNode, part: Rect): Cut {
  const by = Object.values(part).join(' ');
  const before = last.get(drawing);
  if (before?.by === by) return before;
  let isOver = false;
  const [right, bottom] = [part.x + part.width, part.y + part.height];
  const visit = (node: SvgNode, outer: Matrix, inherited: SvgAttributes): SvgNode[] => {
    const { tag, attributes, children } = node;
    const own = { ...inherited, ...attributes };
    const matrix = transformed(outer, attributes.transform);
    if (tag === 'svg' || tag === 'g') {
      const kept = children.flatMap((child) => (typeof child === 'string' ? [] : visit(child, matrix, own)));
      return kept.length > 0 ? [{ ...node, children: kept }] : [];
    }
    const points = ringsIn(node).flatMap((ring) => ring.map((point) => apply(matrix, point)));
    if (points.length === 0) return [];
    const box = boxOf(points);
    const isCurved = tag === 'circle' || /[acqst]/i.test(attributes.d ?? '');
    const more = reachOf(tag, own, matrix) + (isCurved ? CURVED * Math.max(box.width, box.height) : 0);
    const [left, top] = [box.x - more, box.y - more];
    if (
      left >= right ||
      top >= bottom ||
      box.x + box.width + more <= part.x ||
      box.y + box.height + more <= part.y
    )
      return [];
    const isInside =
      box.x >= part.x && box.y >= part.y && box.x + box.width <= right && box.y + box.height <= bottom;
    if (isInside) return [node];
    const [a, b, c, d, e, f] = matrix;
    const dashes = own['stroke-dasharray'] ?? '0';
    if (tag !== 'rect' || b !== 0 || c !== 0 || a === 0 || d === 0 || (more > 0 && dashes !== '0')) {
      isOver = true;
      return [node];
    }
    // In its own units. The new sides are far enough for their stroke not to be seen.
    const side = (from: number, length: number, low: number, high: number) => {
      const start = Math.max(from, Math.min(low, high));
      return [start, Math.min(from + length, Math.max(low, high)) - start] as const;
    };
    const { x = 0, y = 0, width = 0, height = 0 } = attributes;
    const [newX, newWidth] = side(x, width, (part.x - more - e) / a, (right + more - e) / a);
    const [newY, newHeight] = side(y, height, (part.y - more - f) / d, (bottom + more - f) / d);
    const area = { x: newX, y: newY, width: newWidth, height: newHeight };
    return [{ ...node, attributes: { ...attributes, ...area } }];
  };
  const [kept = { ...drawing, children: [] }] = visit(drawing, [1, 0, 0, 1, 0, 0], {});
  last.set(drawing, { kept, isOver, by });
  return { kept, isOver };
}
