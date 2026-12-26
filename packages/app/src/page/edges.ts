// What a page for a printer needs around it: the cut is never exact to the millimetre, so colours must go beyond it.
import {
  apply,
  boxOf,
  type ComputedBlock,
  type ComputedPage,
  cornersOf,
  FORMATS,
  type Matrix,
  type Rect,
  ringsIn,
  type SvgNode,
  transformed,
} from '@mapstudio/core';
import { lineSize } from './layers.ts';

/** From the corner of the block, before it is turned. */
export type Area = Rect & { fill: string };
// `corners`: the height taken by its round corners, at the top and at the bottom.
type Plain = Area & { corners: [top: number, bottom: number] };
type Point = readonly [x: number, y: number];
type Sides = [top: number, right: number, bottom: number, left: number];

// Millimetres, too little to be seen.
const TOLERANCE = 0.1;
// Around a shape, so that the thinnest line has an area.
const REACH = 0.15;

// The panel of a block with round corners, as `rounded` in content.ts writes it.
const ROUNDED = /^M0,([\d.]+)A[^H]*H[\d.]+A[^V]*V[\d.]+(A?)/;
/**
 * What a block paints: its areas of one colour, in painting order, then the boxes around the other shapes. A word
 * is known by its first or last point: nothing measures it here.
 */
export function paintedBy({ rect, content }: ComputedBlock): { plain: Plain[]; others: Rect[] } {
  if (content.kind === 'shape') {
    const [width, height] = content.shape === 'line' ? lineSize(rect) : [rect.width, rect.height];
    const [x, y] = [(rect.width - width) / 2, (rect.height - height) / 2];
    return { plain: [{ x, y, width, height, fill: content.fill, corners: [0, 0] }], others: [] };
  }
  if (content.kind !== 'drawing') return { plain: [], others: [] };
  const { drawingRect: frame } = content;
  const plain: Plain[] = [];
  const others: Rect[] = [];
  // Null: beyond the frame, which cuts it.
  const inFrame = ({ x, y, width, height }: Rect): Rect | null => {
    const [left, top] = [Math.max(x, 0), Math.max(y, 0)];
    const size = {
      width: Math.min(x + width, frame.width) - left,
      height: Math.min(y + height, frame.height) - top,
    };
    return size.width > 0 && size.height > 0 ? { x: frame.x + left, y: frame.y + top, ...size } : null;
  };
  const visit = (node: SvgNode, inherited: SvgNode['attributes'], outer: Matrix) => {
    const { tag, attributes, children } = node;
    const own = { ...inherited, ...attributes };
    const matrix = transformed(outer, attributes.transform);
    const { fill = '#000000', stroke = 'none' } = own;
    const isFilled = fill !== 'none' && tag !== 'line';
    const isWord = children.some((child) => typeof child === 'string');
    const points = isWord ? [[own.x ?? 0, own.y ?? 0] as const] : ringsIn(node).flat();
    const box = boxOf(points.map((point) => apply(matrix, point)));
    // Neither turned nor scaled.
    const isStraight = matrix.slice(0, 4).join() === '1,0,0,1';
    const round = tag === 'path' ? ROUNDED.exec(attributes.d ?? '') : null;
    if (isFilled && stroke === 'none' && isStraight && (tag === 'rect' || round)) {
      const area = inFrame(box);
      const radius = Number(round?.[1] ?? 0);
      if (area) plain.push({ ...area, fill, corners: [radius, round?.[2] ? radius : 0] });
    } else if (isFilled || stroke !== 'none') {
      const reach = Math.max(REACH, stroke === 'none' ? 0 : (own['stroke-width'] ?? 1) / 2);
      const { x, y, width, height } = box;
      const area = inFrame({
        ...{ x: x - reach, y: y - reach, width: width + 2 * reach, height: height + 2 * reach },
      });
      if (area) others.push(area);
    }
    for (const child of children) if (typeof child !== 'string') visit(child, own, matrix);
  };
  visit(content.drawing, {}, [1, 0, 0, 1, 0, 0]);
  // On their baseline: the height of a line goes above its letters.
  for (const { y, lines } of content.caption)
    for (const { x, width, baseline } of lines) others.push({ x, y: y + baseline, width, height: 0 });
  return { plain, others };
}

/** What is missing on each side of an area of the block, up to the end of the bleed. 0 where it is not at the edge. */
export function missingOf(
  { rect, rotation }: ComputedBlock,
  area: Rect,
  format: ComputedPage['format'],
  bleed: number,
) {
  const missing: Sides = [0, 0, 0, 0];
  const turns = (((rotation / 90) % 4) + 4) % 4;
  // Askew, it has no side along the edge.
  if (!Number.isInteger(turns)) return missing;
  // From the centre of the block, around which it turns.
  let [x, y] = [area.x + (area.width - rect.width) / 2, area.y + (area.height - rect.height) / 2];
  for (let i = 0; i < turns; i++) [x, y] = [-y, x];
  const half = [area.width / 2, area.height / 2];
  if (turns % 2) half.reverse();
  const [w = 0, h = 0] = half;
  const [cx, cy] = [rect.x + rect.width / 2 + x, rect.y + rect.height / 2 + y];
  const { width, height } = FORMATS[format];
  // How far it goes beyond each edge of the page.
  const beyond: Sides = [h - cy, cx + w - width, cy + h - height, w - cx];
  const isOutside = [height, width, height, width].some((size, i) => (beyond[i] ?? 0) <= TOLERANCE - size);
  if (isOutside) return missing;
  return missing.map((_, side) => {
    const out = beyond[(side + turns) % 4] ?? 0;
    return out >= -TOLERANCE && out < bleed ? bleed - out : 0;
  }) as Sides;
}

/** What is left of a polygon with straight or slanted sides inside a rectangle. */
const cutBy = (polygon: readonly Point[], { x, y, width, height }: Rect) =>
  [
    ([px]: Point) => px - x,
    ([px]: Point) => x + width - px,
    ([, py]: Point) => py - y,
    ([, py]: Point) => y + height - py,
  ].reduce<readonly Point[]>(
    (points, inside) =>
      points.flatMap((to, i) => {
        const from = points.at(i - 1) as Point;
        const [a, b] = [inside(from), inside(to)];
        const share = a / (a - b);
        const crossing: Point = [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
        return [...(a >= 0 === b >= 0 ? [] : [crossing]), ...(b >= 0 ? [to] : [])];
      }),
    polygon,
  );
/** Askew, an area is not continued: it stops at the edge when a corner or a side ends within the bleed. */
function endsInBleed(
  { rect, rotation }: ComputedBlock,
  area: Rect,
  format: ComputedPage['format'],
  bleed: number,
) {
  const { width, height } = FORMATS[format];
  const middle: Point = [rect.x + rect.width / 2, rect.y + rect.height / 2];
  const toPage = transformed(
    [1, 0, 0, 1, 0, 0],
    `rotate(${rotation} ${middle}) translate(${rect.x} ${rect.y})`,
  );
  const corners = cornersOf(area).map((corner) => apply(toPage, corner));
  const page = { x: 0, y: 0, width, height };
  if (cutBy(corners, page).length === 0) return false;
  const sheet = { x: -bleed, y: -bleed, width: width + 2 * bleed, height: height + 2 * bleed };
  return cutBy(corners, sheet).some(([x, y]) =>
    [-x, x - width, -y, y - height].some((out) => out >= -TOLERANCE && out < bleed - TOLERANCE),
  );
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
