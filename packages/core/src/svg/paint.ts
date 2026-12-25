import type { SvgAttributes, SvgNode } from '../schema/index.ts';

export type SolidPaint =
  | { kind: 'solid'; color: string }
  | { kind: 'pattern'; pattern: 'lines' | 'dots'; color: string }
  | { kind: 'gradient'; from: string; to: string; direction: 'down' | 'right' };

// Each band goes on under the whole of the next one, or a renderer would let the background show between them,
// all the more on a small screen.
const BANDS = 48;
const mix = (from: string, to: string, share: number) =>
  `#${[1, 3, 5]
    .map((at) => {
      const start = Number.parseInt(from.slice(at, at + 2), 16);
      const end = Number.parseInt(to.slice(at, at + 2), 16);
      return Math.round(start + (end - start) * share)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;

/** Fills a box with its top left corner at 0, 0. Millimetres. Nothing lies under a pattern. */
export function paintNodes(paint: SolidPaint, box: { width: number; height: number }): SvgNode[] {
  const { width, height } = box;
  const rect = (attributes: SvgAttributes): SvgNode => ({
    tag: 'rect',
    attributes: { x: 0, y: 0, width, height, ...attributes },
    children: [],
  });
  if (paint.kind === 'solid') return [rect({ fill: paint.color })];
  if (paint.kind === 'gradient') {
    const down = paint.direction === 'down';
    const length = down ? height : width;
    return Array.from({ length: BANDS }, (_, i) => {
      const start = (length * i) / BANDS;
      const size = Math.min((2 * length) / BANDS, length - start);
      const fill = mix(paint.from, paint.to, i / (BANDS - 1));
      return rect(down ? { y: start, height: size, fill } : { x: start, width: size, fill });
    });
  }
  const dots = paint.pattern === 'dots';
  const pitch = dots ? 3 : 2;
  // Centred, whole, and none on an edge: nothing clips them.
  const rows = Math.floor(height / pitch);
  const columns = dots ? Math.floor(width / pitch) : 1;
  const top = (height - (rows - 1) * pitch) / 2;
  const left = dots ? (width - (columns - 1) * pitch) / 2 : 0;
  // Dots are dashes without a length. The line ends inside a gap, so that the last dot is not lost to a rounding.
  const length = dots ? (columns - 0.5) * pitch : width;
  const d = Array.from({ length: columns && rows }, (_, i) => `M${left} ${top + i * pitch}h${length}`);
  return [
    {
      tag: 'path',
      attributes: {
        d: d.join(''),
        fill: 'none',
        stroke: paint.color,
        'stroke-width': dots ? 1 : 0.4,
        ...(dots && { 'stroke-linecap': 'round', 'stroke-dasharray': '0 3' }),
      },
      children: [],
    },
  ];
}
