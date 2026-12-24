import {
  apportion,
  type Block,
  type BlockType,
  type Density,
  type FormatId,
  type Page,
  type Placement,
  type Rect,
  type SlotId,
  slotIdSchema,
} from '../schema/index.ts';
import { type Cells, type Grid, gridOf, rectOf } from './grid.ts';
import type { Slots, Template } from './template.ts';

type Span = { cols: number; rows: number };
const PREFERRED: Record<BlockType, Span> = {
  text: { cols: 6, rows: 2 },
  kpi: { cols: 3, rows: 2 },
  chart: { cols: 6, rows: 4 },
  map: { cols: 8, rows: 6 },
  table: { cols: 6, rows: 4 },
  pictogram: { cols: 2, rows: 2 },
  image: { cols: 4, rows: 3 },
  shape: { cols: 2, rows: 1 },
  qr: { cols: 2, rows: 2 },
};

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
// When the floors do not fit, they shrink, never below 1.
function share(items: readonly { floor: number; grow: number }[], total: number): number[] {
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
  return items.map((item, i) => item.floor + (extra[i] as number));
}

type Item = Span & { id: string; fixed: boolean; narrow: number };

// Fills one row after the other, without going back to an earlier one. An automatic block counts for its narrow
// width in a row that holds an explicit block, whichever comes first, and in every row when `tight`.
function shelvesOf(items: readonly Item[], cols: number, tight: boolean): Item[][] {
  const shelves: Item[][] = [];
  for (const item of items) {
    const shelf = [...(shelves.at(-1) ?? []), item];
    const narrow = tight || shelf.some(({ fixed }) => fixed);
    const width = shelf.reduce((sum, { narrow: least, cols }) => sum + (narrow ? least : cols), 0);
    if (shelves.length > 0 && width <= cols) shelves[shelves.length - 1] = shelf;
    else shelves.push([item]);
  }
  return shelves;
}

// A shelf needs at least one row: the blocks of the shelves beyond the last row get no cells.
function fillSlot(blocks: readonly GridBlock[], area: Cells): Map<string, Cells> {
  const items = blocks.map((block): Item => {
    const fixed = block.placement.span !== null;
    const span = block.placement.span ?? PREFERRED[block.type];
    return {
      id: block.id,
      cols: span.cols,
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
  // Narrower blocks rather than missing ones or a reduced explicit height, but only if it helps.
  if (!fits(shelves)) {
    const tight = shelvesOf(items, area.cols, true);
    if (fits(tight) || placed(tight) > placed(shelves)) shelves = tight;
  }
  shelves = shelves.slice(0, area.rows);
  const heights = share(
    shelves.map((shelf) => ({ floor: floorOf(shelf), grow: tallest(shelf, false) })),
    area.rows,
  );
  const cells = new Map<string, Cells>();
  let row = area.row;
  shelves.forEach((shelf, s) => {
    const rows = heights[s] as number;
    let col = area.col;
    share(
      shelf.map((item) => (item.fixed ? { floor: item.cols, grow: 0 } : { floor: 1, grow: item.cols })),
      area.cols,
    ).forEach((cols, i) => {
      const item = shelf[i] as Item;
      cells.set(item.id, { col, row, cols, rows: item.fixed ? Math.min(item.rows, rows) : rows });
      col += cols;
    });
    row += rows;
  });
  return cells;
}

export type PageLayout = {
  density: Density;
  grid: Grid;
  slots: Slots;
  // One rectangle per block, except those of `unplaced`.
  rects: Readonly<Record<string, Rect>>;
  // Placed, but their content is taller than their rectangle in the densest layout.
  overflowing: readonly string[];
  unplaced: readonly string[];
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
  const slots = template.slots(format);
  const rects: Record<string, Rect> = {};
  const unplaced: string[] = [];
  for (const slot of slotIdSchema.options) {
    const blocks = blocksOfSlot(page, slot);
    const cells = fillSlot(blocks, slots[slot]);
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
  return { density, grid, slots, rects, overflowing, unplaced };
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
