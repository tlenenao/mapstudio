import {
  apportion,
  type Block,
  type Density,
  FORMATS,
  type FormatId,
  type Page,
  type Placement,
  type Rect,
  type SlotId,
  slotIdSchema,
  type TextRole,
} from '../schema/index.ts';
import { type Cells, type Grid, gridOf, rectOf } from './grid.ts';
import { type Span, shapeOfFormat } from './preferred.ts';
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

type Item = Span & { block: Block; id: string; fixed: boolean; narrow: number; low: number; alone: boolean };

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

// As many blocks in each shelf as in the others, the fuller ones first.
function balanced(shelves: Item[][]): Item[][] {
  const items = shelves.flat();
  if (!areAlike(items)) return shelves;
  const at = (s: number) => Math.ceil((s * items.length) / shelves.length);
  return shelves.map((_, s) => items.slice(at(s), at(s + 1)));
}
const areAlike = (items: readonly Item[]) =>
  items.every(({ fixed, alone, cols }) => !fixed && !alone && cols === items[0]?.cols);

// Of a figure in a column, in shares of what it needs.
const ROOMY = 1.4;
// Of a map with its title and its key, for its width.
const MAP_RATIO = 1.25;
const isAbsent = ({ cols, rows }: Cells) => cols === 0 || rows === 0;

// A shelf needs at least one row: the blocks of the shelves beyond the last row get no cells.
function fillSlot(
  blocks: readonly GridBlock[],
  area: Cells,
  preferred: (block: Block) => Span,
  stacked: boolean,
  // Of a text, for this many columns. Null: the blocks do not share in equal parts.
  neededRows: ((block: Block, cols: number) => number) | null,
  // Rows as high as a column is wide.
  square: number,
  least?: (block: Block) => Span,
): Map<string, Cells> {
  if (isAbsent(area)) return new Map();
  const items = blocks.map((block): Item => {
    const fixed = block.placement.span !== null;
    const span: Span = block.placement.span ?? preferred(block);
    return {
      ...span,
      block,
      id: block.id,
      alone: stacked && block.type === 'text' && !fixed,
      rows: Math.min(span.rows, area.rows),
      fixed,
      narrow: fixed ? span.cols : (least?.(block).cols ?? Math.ceil(span.cols / 2)),
      low: fixed ? 1 : (least?.(block).rows ?? 1),
    };
  });
  const tallest = (shelf: readonly Item[], fixed: boolean) =>
    Math.max(0, ...shelf.filter((item) => item.fixed === fixed).map((item) => item.rows));
  const floorOf = (shelf: readonly Item[]) => Math.max(tallest(shelf, true), ...shelf.map(({ low }) => low));
  const fits = (rows: Item[][]) => rows.reduce((sum, shelf) => sum + floorOf(shelf), 0) <= area.rows;
  // A figure can be lower than it should, a drawing would not be drawn. One shelf is always there.
  const kept = (rows: Item[][]) => {
    let left = area.rows;
    return rows.filter((shelf, i) => {
      left -= Math.max(1, ...shelf.map(({ block, low }) => (block.type === 'kpi' ? 1 : low)));
      return i === 0 || left >= 0;
    });
  };
  const placed = (rows: Item[][]) => kept(rows).flat().length;
  let shelves = shelvesOf(items, area.cols, false);
  if (stacked && !fits(shelves)) return fillSlot(blocks, area, preferred, false, neededRows, square, least);
  // Narrower blocks rather than missing ones or a reduced explicit height, but only if it helps.
  if (!fits(shelves)) {
    const tight = shelvesOf(items, area.cols, true);
    if (fits(tight) || placed(tight) > placed(shelves)) shelves = tight;
  }
  shelves = kept(shelves);
  if (neededRows) shelves = balanced(shelves);
  const widthsOf = (shelf: readonly Item[]) =>
    neededRows && areAlike(shelf)
      ? shelf.map(() => area.cols / shelf.length)
      : share(
          shelf.map((item) => (item.fixed ? { floor: item.cols, grow: 0 } : { floor: 1, grow: item.cols })),
          area.cols,
        );
  const heightsOf = (rows: readonly Item[][]) =>
    share(
      rows.map((shelf) => {
        const floor = floorOf(shelf);
        return {
          floor,
          grow: tallest(shelf, false),
          most: shelf.every(({ fixed }) => fixed) ? floor : area.rows,
        };
      }),
      area.rows,
    );
  const isText = ({ block, fixed }: Item) => block.type === 'text' && !fixed;
  // All the rows, to share by the usual heights, which may end within a cell. No shelf gets less than its blocks need.
  function evenHeights(rows: readonly Item[][], needed: NonNullable<typeof neededRows>): number[] {
    const isEven = areAlike(items) && items.every((item) => !isText(item) && item.rows === items[0]?.rows);
    if (isEven) return rows.map(() => area.rows / rows.length);
    const needs = rows.map((shelf) => {
      const widths = widthsOf(shelf);
      return Math.max(
        ...shelf.map((item, i) => (item.fixed ? item.rows : needed(item.block, widths[i] as number))),
      );
    });
    const total = needs.reduce((sum, one) => sum + one, 0);
    if (total >= area.rows) {
      // A drawing gets smaller, a text would be cut.
      const isFirm = (i: number) => (rows[i] as Item[]).some(isText);
      const firm = needs.reduce((sum, one, i) => sum + (isFirm(i) ? one : 0), 0);
      const ratio = (area.rows - firm) / (total - firm);
      const parts = needs.map((one, i) =>
        ratio > 0.5 ? (isFirm(i) ? one : one * ratio) : (one * area.rows) / total,
      );
      if (parts.every((one) => one >= 1)) return parts;
      // As everywhere, at least a row for each: there are no more shelves than rows.
      const over = needs.map((one) => Math.max(0, one - 1));
      const spare = (area.rows - rows.length) / over.reduce((sum, one) => sum + one, 0);
      return over.map((one) => 1 + one * spare);
    }
    // A figure or a text gains nothing by a much higher frame.
    const isShort = (item: Item) => isText(item) || item.block.type === 'kpi';
    const isMap = ({ block }: Item) => block.type === 'chart' && block.kind.endsWith('-map');
    const most = rows.map((shelf, i) => {
      const need = needs[i] as number;
      if (shelf.every(isShort)) return need * (shelf.every(isText) ? 1 : ROOMY);
      // Over a text, which can end before its frame does.
      const isHeld = shelf.every(isMap) && rows.at(-1)?.every(isText);
      return isHeld ? Math.max(need, (MAP_RATIO * square * area.cols) / shelf.length) : area.rows;
    });
    // A chosen size does not grow.
    const heights = rows.map((shelf, i) => (tallest(shelf, false) > 0 ? null : (needs[i] as number)));
    while (heights.includes(null)) {
      const left = heights.reduce((sum: number, one) => sum - (one ?? 0), area.rows);
      const grow = rows.reduce((sum, shelf, i) => sum + (heights[i] === null ? tallest(shelf, false) : 0), 0);
      const parts = rows.map((shelf) => (left * tallest(shelf, false)) / grow);
      const isOut = (i: number, low: boolean) =>
        heights[i] === null &&
        (low ? (parts[i] as number) < (needs[i] as number) : (parts[i] as number) > (most[i] as number));
      const isLow = rows.some((_, i) => isOut(i, true));
      const isDone = !isLow && !rows.some((_, i) => isOut(i, false));
      rows.forEach((_, i) => {
        if (isDone) heights[i] ??= parts[i] as number;
        else if (isOut(i, isLow)) heights[i] = (isLow ? needs : most)[i] as number;
      });
    }
    // Never a hole in the middle: what nobody can use is at the end.
    const spare = heights.reduce((sum: number, one) => sum - (one ?? 0), area.rows);
    return heights.map((one, i) => (one ?? 0) + (i === rows.length - 1 ? spare : 0));
  }
  const heights = neededRows ? evenHeights(shelves, neededRows) : heightsOf(shelves);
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

// Where the slots of the page are in this format, without laying the blocks out.
export const slotsOf = (page: Page, template: Template, format: FormatId): Slots =>
  template.slots(format, emptyIn(page));
export const slotOrderOf = (page: Page, template: Template, format: FormatId): readonly SlotId[] =>
  template.order(format, emptyIn(page));
function emptyIn(page: Page): (slot: SlotId) => boolean {
  const used = new Set(page.blocks.filter(inGrid).map(({ placement }) => placement.slot));
  // A blank page shows every slot.
  return (slot) => used.size > 0 && !used.has(slot);
}

export type PageLayout = {
  density: Density;
  grid: Grid;
  // Once the empty ones have given their place, if the template does so: such a slot has 0 columns and 0 rows.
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
// Between two texts of a stack, in shares of the gutter.
const STACK_GAP = 0.4;
/** Each text under the end of the one before, cut short in the same way if they are too high. Null: their heights are not known. */
function stackOf(
  blocks: readonly GridBlock[],
  { x, y, width, height }: Rect,
  grid: Grid,
  measure: MeasureHeight,
): Record<string, Rect> | null {
  if (!blocks.every(({ type, placement }) => type === 'text' && !placement.span)) return null;
  // All of them, for whoever only learns here what to measure.
  const heights = blocks.map((block) => measure(block, width, grid));
  if (!heights.every((one) => one > 0)) return null;
  const gap = STACK_GAP * grid.gutter;
  const room = height - gap * (blocks.length - 1);
  const share = Math.min(1, room / heights.reduce((sum, one) => sum + one, 0));
  if (share <= 0) return null;
  let top = y;
  const rects = blocks.map(({ id }, i): [string, Rect] => {
    const rect = { x, y: top, width, height: share * (heights[i] as number) };
    top += rect.height + gap;
    return [id, rect];
  });
  return Object.fromEntries(rects);
}
/** The centre stays on the page: a block can never get lost. */
export function withinPage(format: FormatId, rect: Rect): Rect {
  const page = FORMATS[format];
  const along = (value: number, size: number, length: number) =>
    Math.min(Math.max(value, -size / 2), length - size / 2);
  return { ...rect, x: along(rect.x, rect.width, page.width), y: along(rect.y, rect.height, page.height) };
}
// Every page has them: they do not crowd it.
const NOT_CONTENT: readonly TextRole[] = ['title', 'subtitle', 'sources'];

function layoutWith(
  page: Page,
  template: Template,
  format: FormatId,
  density: Density,
  measure: MeasureHeight,
): PageLayout {
  const grid = gridOf(format, density, page.grid);
  const shape = shapeOfFormat(format);
  const slots = slotsOf(page, template, format);
  const { least } = template;
  // Every slot has its place.
  const full = template.slots(format);
  const rects: Record<string, Rect> = {};
  const unplaced: string[] = [];
  const neededRows = (block: Block, cols: number) => {
    const { width } = rectOf(grid, { col: 0, row: 0, cols, rows: 1 });
    const height = measure(block, width, grid) + grid.gutter;
    // A height that is not known counts for a row.
    return height > grid.gutter ? height / (grid.cellHeight + grid.gutter) : 1;
  };
  for (const slot of slotIdSchema.options) {
    const blocks = blocksOfSlot(page, slot);
    const fill = (all: typeof blocks, area: Cells, needed: typeof neededRows | null) =>
      fillSlot(
        all,
        area,
        (block) => template.preferred(block, shape),
        isStacked,
        needed,
        (grid.cellWidth + grid.gutter) / (grid.cellHeight + grid.gutter),
        least && ((block) => least(block, shape)),
      );
    const isStacked = template.stacked.includes(slot);
    const stack = isStacked && stackOf(blocks, rectOf(grid, slots[slot]), grid, measure);
    if (stack) {
      Object.assign(rects, stack);
      continue;
    }
    const most = least ? fill(blocks, full[slot], null).size : blocks.length;
    const cells = fill(blocks.slice(0, most), slots[slot], template.even ? neededRows : null);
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
