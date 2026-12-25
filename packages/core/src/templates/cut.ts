import { COLUMNS, gridOf, type PageShape, type Slots, shapeOfFormat } from '../layout/index.ts';
import { type FormatId, type SlotId, slotIdSchema } from '../schema/index.ts';

type Part = SlotId | Cut;
/** Parts one under the other, or side by side. Their size comes before each: in cells, or 0 for what is left. */
type Cut = { isRows: boolean; parts: [size: number, part: Part][] };
const cut = (isRows: boolean, all: (number | Part)[]): Cut => ({
  isRows,
  parts: all.flatMap((size, i) =>
    typeof size === 'number' ? [[size, all[i + 1] as Part] satisfies [number, Part]] : [],
  ),
});
export const rows = (...all: (number | Part)[]): Cut => cut(true, all);
export const cols = (...all: (number | Part)[]): Cut => cut(false, all);

type IsEmpty = (slot: SlotId) => boolean;
/** `rowCount`: of the grid. */
export type Shapes = Record<PageShape, (isEmpty: IsEmpty, rowCount: number) => Cut>;

/** The parts from the top left, one after the other. One that this cut leaves out comes after its neighbour in the first template. */
export function orderFrom(shapes: Shapes, format: FormatId, isEmpty: IsEmpty = () => false): SlotId[] {
  const slotsIn = (part: Part): SlotId[] =>
    typeof part === 'string' ? [part] : part.parts.flatMap(([, one]) => slotsIn(one));
  const { rows: count } = gridOf(format, 'standard');
  const all = slotsIn(shapes[shapeOfFormat(format)](isEmpty, count));
  slotIdSchema.options.forEach((slot, i, usual) => {
    if (!all.includes(slot)) all.splice(all.indexOf(usual[i - 1] as SlotId) + 1, 0, slot);
  });
  return all;
}

/** The parts cover the page by themselves. An empty one leaves its place to those beside it in its cut. */
export function slotsFrom(shapes: Shapes, format: FormatId, isEmpty: IsEmpty = () => false): Slots {
  const none = { col: 0, row: 0, cols: 0, rows: 0 };
  const slots = { banner: none, hero: none, main: none, side: none, footer: none };
  const isGone = (part: Part): boolean =>
    typeof part === 'string' ? isEmpty(part) : part.parts.every(([, one]) => isGone(one));
  const place = (part: Part, col: number, row: number, width: number, height: number): void => {
    if (typeof part === 'string') {
      slots[part] = { col, row, cols: width, rows: height };
      return;
    }
    const { isRows, parts } = part;
    const kept = parts.filter(([, one]) => !isGone(one));
    // Without the part that takes what is left, the last one does.
    const rest = kept.find(([size]) => size === 0) ?? kept.at(-1);
    const taken = kept.reduce((sum, one) => sum + (one === rest ? 0 : one[0]), 0);
    let at = 0;
    for (const one of kept) {
      const size = one === rest ? (isRows ? height : width) - taken : one[0];
      if (isRows) place(one[1], col, row + at, width, size);
      else place(one[1], col + at, row, size, height);
      at += size;
    }
  };
  const { rows: count } = gridOf(format, 'standard');
  place(shapes[shapeOfFormat(format)](isEmpty, count), 0, 0, COLUMNS, count);
  return slots;
}
