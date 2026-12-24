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

// A shelf needs at least one row: the blocks of the shelves beyond the last row get no cells.
function fillSlot(
  blocks: readonly GridBlock[],
  area: Cells,
  preferred: (block: Block) => Preferred,
  stacked: boolean,
): Map<string, Cells> {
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
  const widths = shelves.map((shelf) =>
    share(
      shelf.map((item) => (item.fixed ? { floor: item.cols, grow: 0 } : { floor: 1, grow: item.cols })),
      area.cols,
    ),
  );
  // A single block that stretches frees the whole shelf: the bottoms stay aligned.
  const mostOf = (shelf: readonly Item[], cols: readonly number[]) =>
    Math.max(
      floorOf(shelf),
      ...shelf.map((item, i) => {
        if (item.fixed) return 0;
        if (item.stretches !== false) return area.rows;
        return Math.max(item.rows, Math.ceil((item.rows * (cols[i] as number)) / item.cols));
      }),
    );
  const heights = share(
    shelves.map((shelf, s) => ({
      floor: floorOf(shelf),
      grow: tallest(shelf, false),
      most: mostOf(shelf, widths[s] as number[]),
    })),
    area.rows,
  );
  const cells = new Map<string, Cells>();
  let row = area.row;
  shelves.forEach((shelf, s) => {
    const rows = heights[s] as number;
    let col = area.col;
    (widths[s] as number[]).forEach((cols, i) => {
      const item = shelf[i] as Item;
      cells.set(item.id, { col, row, cols, rows: item.fixed ? Math.min(item.rows, rows) : rows });
      col += cols;
    });
    row += rows;
  });
  return cells;
}

// `taker` with the cells of `giver`, if together they make a rectangle.
function joined(taker: Cells, giver: Cells): Cells | null {
  const [col, row] = [Math.min(taker.col, giver.col), Math.min(taker.row, giver.row)];
  const beside = taker.col + taker.cols === giver.col || giver.col + giver.cols === taker.col;
  if (beside && taker.row === giver.row && taker.rows === giver.rows)
    return { ...taker, col, cols: taker.cols + giver.cols };
  const above = taker.row + taker.rows === giver.row || giver.row + giver.rows === taker.row;
  if (above && taker.col === giver.col && taker.cols === giver.cols)
    return { ...taker, row, rows: taker.rows + giver.rows };
  return null;
}

// The empty slots give their cells to the body. What they keep has no width or no height.
function reclaimed(slots: Slots, isEmpty: (slot: SlotId) => boolean): Slots {
  const result = { ...slots };
  const takers: SlotId[] = isEmpty('side') ? ['main'] : ['main', 'side'];
  // `side` first: `main` then has the width of the slots above and below it.
  for (const giver of (['side', 'hero', 'footer'] as const).filter(isEmpty))
    for (const taker of takers) {
      const cells = joined(result[taker], result[giver]);
      if (!cells) continue;
      const wider = cells.cols > result[taker].cols;
      result[taker] = cells;
      result[giver] = { ...result[giver], ...(wider ? { cols: 0 } : { rows: 0 }) };
      break;
    }
  return result;
}

export type PageLayout = {
  density: Density;
  grid: Grid;
  // Once the empty ones have given their place, if the template says so: such a slot has 0 columns or 0 rows.
  slots: Slots;
  // One rectangle per block, except those of `unplaced`.
  rects: Readonly<Record<string, Rect>>;
  // Placed, but their content is taller than their rectangle in the densest layout.
  overflowing: readonly string[];
  unplaced: readonly string[];
  // More blocks on the page than the template advises for this density. They are placed all the same.
  crowded: boolean;
};
// Height in millimetres that the content needs for this width, or 0 when it adapts to any size.
export type MeasureHeight = (block: Block, width: number, grid: Grid) => number;

const TOLERANCE_MM = 0.05;

function layoutWith(
  page: Page,
  template: Template,
  format: FormatId,
  density: Density,
  measure: MeasureHeight,
): PageLayout {
  const grid = gridOf(format, density);
  const shape = shapeOfFormat(format);
  const own = template.slots(format);
  const slots = template.reclaims ? reclaimed(own, (slot) => blocksOfSlot(page, slot).length === 0) : own;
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
  const crowded = page.blocks.length > template.maxBlocks[density];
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
