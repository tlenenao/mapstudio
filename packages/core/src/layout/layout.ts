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

// Shares `total` between items: explicit sizes are kept when they fit, the others take what is left.
// When they do not fit, the others get 1 and the explicit sizes shrink: none ever exceeds what was asked.
function share(items: readonly { size: number; fixed: boolean }[], total: number): number[] {
  const fixed = items.filter((item) => item.fixed).reduce((sum, item) => sum + item.size, 0);
  const others = items.filter((item) => !item.fixed);
  if (fixed + others.length > total)
    return apportion(
      items.map((item) => (item.fixed ? item.size - 1 : 0)),
      total,
      1,
    );
  const rest =
    others.length > 0
      ? apportion(
          others.map((item) => item.size),
          total - fixed,
          1,
        )
      : [];
  return items.map((item) => (item.fixed ? item.size : (rest.shift() as number)));
}

// A shelf needs at least one row: the blocks of the shelves beyond the last row get no cells.
function fillSlot(blocks: readonly GridBlock[], area: Cells): Map<string, Cells> {
  const items = blocks.map((block) => {
    const span = block.placement.span ?? PREFERRED[block.type];
    return {
      id: block.id,
      cols: Math.min(span.cols, area.cols),
      rows: Math.min(span.rows, area.rows),
      fixed: block.placement.span !== null,
    };
  });
  const shelves: (typeof items)[] = [];
  let used = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (used + item.cols > area.cols) {
      shelves.push([]);
      used = 0;
    }
    shelves.at(-1)?.push(item);
    used += item.cols;
  }
  shelves.length = Math.min(shelves.length, area.rows);
  const heights = share(
    shelves.map((shelf) => {
      const fixed = shelf.filter((item) => item.fixed);
      return {
        size: Math.max(...(fixed.length > 0 ? fixed : shelf).map((item) => item.rows)),
        fixed: fixed.length > 0,
      };
    }),
    area.rows,
  );
  const cells = new Map<string, Cells>();
  let row = area.row;
  shelves.forEach((shelf, s) => {
    const rows = heights[s] as number;
    let col = area.col;
    share(
      shelf.map((item) => ({ size: item.cols, fixed: item.fixed })),
      area.cols,
    ).forEach((cols, i) => {
      const item = shelf[i] as (typeof items)[number];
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
