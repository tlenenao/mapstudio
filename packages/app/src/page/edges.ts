// What a page for a printer needs around it: the cut is never exact to the millimetre, so colours must go beyond it.
import { type ComputedBlock, type ComputedPage, FORMATS, type Rect, type SvgNode } from '@mapstudio/core';
import { lineSize } from './layers.ts';

/** From the corner of the block, before it is turned. */
export type Area = Rect & { fill: string };
// `corners`: the height taken by its round corners, at the top and at the bottom.
type Plain = Area & { corners: [top: number, bottom: number] };
type Sides = [top: number, right: number, bottom: number, left: number];

// Millimetres, too little to be seen.
const TOLERANCE = 0.1;

// The panel of a block with round corners, as `rounded` in content.ts writes it.
const ROUNDED = /^M0,([\d.]+)A[^H]*H([\d.]+)A[^V]*V([\d.]+)(A?)/;
/** The areas of one colour, in painting order. Those that are turned or scaled are left out. */
function plainOf({ rect, content }: ComputedBlock): Plain[] {
  if (content.kind === 'shape') {
    const [width, height] = content.shape === 'line' ? lineSize(rect) : [rect.width, rect.height];
    const [x, y] = [(rect.width - width) / 2, (rect.height - height) / 2];
    return [{ x, y, width, height, fill: content.fill, corners: [0, 0] }];
  }
  if (content.kind !== 'drawing') return [];
  const { drawingRect: frame } = content;
  const found: Plain[] = [];
  const add = (
    x: number,
    y: number,
    right: number,
    bottom: number,
    fill: string,
    corners: Plain['corners'],
  ) => {
    // The frame cuts what goes beyond it.
    const [left, top] = [Math.max(x, 0), Math.max(y, 0)];
    const width = Math.min(right, frame.width) - left;
    const height = Math.min(bottom, frame.height) - top;
    if (width > 0 && height > 0)
      found.push({ x: frame.x + left, y: frame.y + top, width, height, fill, corners });
  };
  const visit = ({ tag, attributes, children }: SvgNode, dx: number, dy: number, inherited: string) => {
    const { transform, fill = inherited, d = '' } = attributes;
    const moved = /^translate\(([-\d.]+) ([-\d.]+)\)$/.exec(transform ?? 'translate(0 0)');
    if (!moved) return;
    const [x, y] = [dx + Number(moved[1]), dy + Number(moved[2])];
    if (fill !== 'none' && tag === 'rect') {
      const [left, top] = [x + (attributes.x ?? 0), y + (attributes.y ?? 0)];
      add(left, top, left + (attributes.width ?? 0), top + (attributes.height ?? 0), fill, [0, 0]);
    }
    const round = fill !== 'none' && tag === 'path' && ROUNDED.exec(d);
    if (round) {
      const [radius, right, bottom] = [Number(round[1]), Number(round[2]), Number(round[3])];
      const foot = round[4] ? radius : 0;
      add(x, y, x + right + radius, y + bottom + foot, fill, [radius, foot]);
    }
    for (const child of children) if (typeof child !== 'string') visit(child, x, y, fill);
  };
  visit(content.drawing, 0, 0, '#000000');
  return found;
}

/** What is missing on each side of an area of the block, up to the end of the bleed. 0 where it is not at the edge. */
function missingOf(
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

/**
 * The plain areas of a block that are at the edge of the page, continued to the end of the bleed. To paint under it:
 * inside the page, they are only where it already has their colour.
 */
export function bleedOf(block: ComputedBlock, format: ComputedPage['format'], bleed: number): Area[] {
  return plainOf(block).flatMap(({ corners: [head, foot], fill, ...area }) => {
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

/** Whether something of the block may stop at the edge of the page, where `bleedOf` cannot continue it. */
export function stopsAtEdge(block: ComputedBlock, format: ComputedPage['format'], bleed: number): boolean {
  const { rect, content } = block;
  // A text has no background, and a shape is plain.
  if (content.kind === 'text' || content.kind === 'shape') return false;
  const { width, height } = rect;
  // Of each side: those that a plain area continues over its whole length, but its round corners.
  const continued = plainOf(block).map((area) => {
    const isWide = area.width > width - TOLERANCE;
    const isHigh = area.height > height - TOLERANCE;
    return missingOf(block, area, format, bleed).map(
      (missing, side) => missing > 0 && (side % 2 ? isHigh : isWide),
    );
  });
  return missingOf(block, { x: 0, y: 0, width, height }, format, bleed).some(
    (missing, side) => missing > TOLERANCE && !continued.some((sides) => sides[side]),
  );
}
