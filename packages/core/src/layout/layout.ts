import {
  apportion,
  type Block,
  type Density,
  type FormatId,
  type Page,
  type Placement,
  type Rect,
  type SlotId,
  slotIdSchema,
  type TextRole,
} from '../schema/index.ts';
import { type Cells, type Grid, gridOf, rectOf } from './grid.ts';
import { type Preferred, shapeOfFormat } from './preferred.ts';
import type { Slots, Template } from './template.ts';

type GridBlock = Block & { placement: Extract<Placement, { mode: 'grid' }> };
const inGrid = (block: Block): block is GridBlock => block.placement.mode === 'grid';

export function blocksOfSlot(page: Page, slot: SlotId): GridBlock[] {
  // toSorted is stable: equal ranks keep the order of the page.
  return page.blocks
    .filter(inGrid)
    .filter((b) => b.placement.slot === slot)
    .toSorted((a, b) => a.placement.order - b.placement.order);
}

// Shares `total` between items. Each gets its floor, and what is left goes by `grow`: nowhere if every `grow` is 0.
// When the floors do not fit, they shrink, never below 1. None gets more than its `most`, which is at least its floor.
type Part = { floor: number; grow: number; most?: number };
function share(items: readonly Part[], total: number): number[] {
  const spare = total - items.reduce((sum, item) => sum + item.floor, 0);
  if (spare < 0)
    return apportion(
      items.map((item) => item.floor - 1),
      total,
      1,
    );
  const extra = apportion(
    items.map((item) => item.grow),
    spare,
  );
  const sizes = items.map((item, i) => item.floor + (extra[i] as number));
  const full = items.map(({ most = total }, i) => (sizes[i] as number) > most);
  if (!full.includes(true)) return sizes;
  // What they cannot take goes to the others.
  return share(
    items.map((item, i) => (full[i] ? { floor: item.most as number, grow: 0 } : item)),
    total,
  );
}

type Item = Preferred & { id: string; fixed: boolean; narrow: number; alone: boolean };

// Fills one row after the other, without going back to an earlier one. An automatic block counts for its narrow
// width in a row that holds an explicit block, whichever comes first, and in every row when `tight`.
// A block that is `alone` shares its row with no other.
function shelvesOf(items: readonly Item[], cols: number, tight: boolean): Item[][] {
  const shelves: Item[][] = [];
  for (const item of items) {
    const shelf = [...(shelves.at(-1) ?? []), item];
    const narrow = tight || shelf.some(({ fixed }) => fixed);
    const width = shelf.reduce((sum, { narrow: least, cols }) => sum + (narrow ? least : cols), 0);
    const joins = shelf.length > 1 && !shelf.some(({ alone }) => alone);
    if (joins && width <= cols) shelves[shelves.length - 1] = shelf;
    else shelves.push([item]);
  }
  return shelves;
}

const isAbsent = ({ cols, rows }: Cells) => cols === 0 || rows === 0;

// A shelf needs at least one row: the blocks of the shelves beyond the last row get no cells.
function fillSlot(
  blocks: readonly GridBlock[],
  area: Cells,
  preferred: (block: Block) => Preferred,
  stacked: boolean,
): Map<string, Cells> {
  if (isAbsent(area)) return new Map();
  const items = blocks.map((block): Item => {
    const fixed = block.placement.span !== null;
    const span: Preferred = block.placement.span ?? preferred(block);
    return {
      ...span,
      id: block.id,
      alone: stacked && block.type === 'text' && !fixed,
      rows: Math.min(span.rows, area.rows),
      fixed,
      narrow: fixed ? span.cols : Math.ceil(span.cols / 2),
    };
  });
  const tallest = (shelf: readonly Item[], fixed: boolean) =>
    Math.max(0, ...shelf.filter((item) => item.fixed === fixed).map((item) => item.rows));
  const floorOf = (shelf: readonly Item[]) => Math.max(1, tallest(shelf, true));
  const fits = (rows: Item[][]) => rows.reduce((sum, shelf) => sum + floorOf(shelf), 0) <= area.rows;
  const placed = (rows: Item[][]) => rows.slice(0, area.rows).flat().length;
  let shelves = shelvesOf(items, area.cols, false);
  if (stacked && !fits(shelves)) return fillSlot(blocks, area, preferred, false);
  // Narrower blocks rather than missing ones or a reduced explicit height, but only if it helps.
  if (!fits(shelves)) {
    const tight = shelvesOf(items, area.cols, true);
    if (fits(tight) || placed(tight) > placed(shelves)) shelves = tight;
  }
  shelves = shelves.slice(0, area.rows);
  const widthsOf = (shelf: readonly Item[]) =>
    share(
      shelf.map((item) => (item.fixed ? { floor: item.cols, grow: 0 } : { floor: 1, grow: item.cols })),
      area.cols,
    );
  const isHeld = (item: Item) => !item.fixed && item.stretches === false;
  const canStretch = (item: Item) => !item.fixed && item.stretches !== false;
  // `mixed`: a block that stretches takes its whole shelf along, the bottoms stay aligned.
  const heightsOf = (rows: readonly Item[][], mixed: boolean) =>
    share(
      rows.map((shelf) => {
        const floor = floorOf(shelf);
        const widths = widthsOf(shelf);
        const held = shelf.flatMap((item, i) =>
          isHeld(item) ? [Math.ceil(item.rows * Math.max(1, (widths[i] as number) / item.cols))] : [],
        );
        const free = shelf.some(canStretch) && (mixed || held.length === 0);
        return { floor, grow: tallest(shelf, false), most: free ? area.rows : Math.max(floor, ...held) };
      }),
      area.rows,
    );
  const holeOf = (rows: readonly number[]) => rows.reduce((left, one) => left - one, area.rows);
  let heights = heightsOf(shelves, false);
  if (holeOf(heights) > 0 && shelves.flat().some(canStretch)) heights = heightsOf(shelves, true);
  // Wider, so taller, one by one: from the last shelf, and no more of them than the hole needs.
  for (let s = shelves.length - 1; s >= 0 && holeOf(heights) > 0; s--) {
    const shelf = shelves[s] as Item[];
    if (!shelf.every(isHeld)) continue;
    const split = shelves.toSpliced(s, 1, ...shelf.map((item) => [item]));
    if (!fits(split)) continue;
    const taller = heightsOf(split, false);
    if (holeOf(taller) < holeOf(heights)) [shelves, heights] = [split, taller];
  }
  const cells = new Map<string, Cells>();
  let row = area.row;
  shelves.forEach((shelf, s) => {
    const rows = heights[s] as number;
    let col = area.col;
    widthsOf(shelf).forEach((cols, i) => {
      const item = shelf[i] as Item;
      cells.set(item.id, { col, row, cols, rows: item.fixed ? Math.min(item.rows, rows) : rows });
      col += cols;
    });
    row += rows;
  });
  return cells;
}

// Both slots in one, if together they make a rectangle.
function joined(a: Cells, b: Cells): Cells | null {
  const [col, row] = [Math.min(a.col, b.col), Math.min(a.row, b.row)];
  const cols = Math.max(a.col + a.cols, b.col + b.cols) - col;
  const rows = Math.max(a.row + a.rows, b.row + b.rows) - row;
  return cols * rows === a.cols * a.rows + b.cols * b.rows ? { col, row, cols, rows } : null;
}

// The empty slots give their cells to the body, and keep none.
function reclaimed(slots: Slots, isEmpty: (slot: SlotId) => boolean): Slots {
  const result = { ...slots };
  const takers = (['main', 'side'] as const).filter(
    (slot) => !isAbsent(slots[slot]) && (slot === 'main' || !isEmpty(slot)),
  );
  // `side` first: `main` then has the width of the slots above and below it.
  for (const giver of (['side', 'hero', 'footer'] as const).filter(
    (slot) => isEmpty(slot) && !isAbsent(slots[slot]),
  ))
    for (const taker of takers) {
      const cells = joined(result[taker], result[giver]);
      if (!cells) continue;
      result[taker] = cells;
      result[giver] = { ...result[giver], cols: 0, rows: 0 };
      break;
    }
  return result;
}

// Where the slots of the page are in this format, without laying the blocks out.
export function slotsOf(page: Page, template: Template, format: FormatId): Slots {
  const slots = template.slots(format);
  return template.reclaims ? reclaimed(slots, (slot) => blocksOfSlot(page, slot).length === 0) : slots;
}

export type PageLayout = {
  density: Density;
  grid: Grid;
  // Once the empty ones have given their place, if the template says so: such a slot has 0 columns and 0 rows.
  slots: Slots;
  // One rectangle per block, except those of `unplaced`.
  rects: Readonly<Record<string, Rect>>;
  // Placed, but their content is taller than their rectangle in the densest layout.
  overflowing: readonly string[];
  unplaced: readonly string[];
  // More blocks of content than the template advises for this density. They are placed all the same.
  crowded: boolean;
};
// Height in millimetres that the content needs for this width, or 0 when it adapts to any size.
export type MeasureHeight = (block: Block, width: number, grid: Grid) => number;

const TOLERANCE_MM = 0.05;
// Every page has them: they do not crowd it.
const NOT_CONTENT: readonly TextRole[] = ['title', 'subtitle', 'sources'];

function layoutWith(
  page: Page,
  template: Template,
  format: FormatId,
  density: Density,
  measure: MeasureHeight,
): PageLayout {
  const grid = gridOf(format, density);
  const shape = shapeOfFormat(format);
  const slots = slotsOf(page, template, format);
  const rects: Record<string, Rect> = {};
  const unplaced: string[] = [];
  for (const slot of slotIdSchema.options) {
    const blocks = blocksOfSlot(page, slot);
    const cells = fillSlot(
      blocks,
      slots[slot],
      (block) => template.preferred(block, shape),
      template.stacked.includes(slot),
    );
    for (const { id } of blocks) {
      const cell = cells.get(id);
      if (cell) rects[id] = rectOf(grid, cell);
      else unplaced.push(id);
    }
  }
  for (const block of page.blocks)
    if (block.placement.mode === 'free') rects[block.id] = block.placement.rect;
  const overflowing = page.blocks
    .filter((block) => {
      if (!Object.hasOwn(rects, block.id)) return false;
      const { width, height } = rects[block.id] as Rect;
      // Negated: a measure that is not a number does not fit.
      return !(measure(block, width, grid) <= height + TOLERANCE_MM);
    })
    .map((block) => block.id);
  const content = page.blocks.filter((block) => block.type !== 'text' || !NOT_CONTENT.includes(block.role));
  const crowded = content.length > template.maxBlocks[density];
  return { density, grid, slots, rects, overflowing, unplaced, crowded };
}

// 'auto' takes the airiest density in which everything fits, or the densest one.
export function layoutPage(
  page: Page,
  template: Template,
  format: FormatId,
  density: Density | 'auto',
  measure: MeasureHeight,
): PageLayout {
  if (density !== 'auto') return layoutWith(page, template, format, density, measure);
  const airy = layoutWith(page, template, format, 'airy', measure);
  if (airy.overflowing.length === 0) return airy;
  const standard = layoutWith(page, template, format, 'standard', measure);
  return standard.overflowing.length === 0 ? standard : layoutWith(page, template, format, 'dense', measure);
}
