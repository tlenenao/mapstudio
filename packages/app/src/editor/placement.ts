import {
  type Block,
  blocksOfSlot,
  type Definition,
  type Grid,
  layoutPage,
  type Page,
  type PageLayout,
  pageOf,
  type Rect,
  type SlotId,
  slotsOf,
  templateIn,
  withinPage,
} from '@mapstudio/core';
import { followed } from '../page/compose.ts';

export type Span = { cols: number; rows: number };
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const find = (draft: Definition, id: string) => pageOf(draft).blocks.find((block) => block.id === id);

// Beyond its slot, a size would change nothing on the page.
export function clampSpan(definition: Definition, slot: SlotId, { cols, rows }: Span): Span {
  const area = slotsOf(pageOf(definition), templateIn(definition), definition.parameters.format)[slot];
  // A slot that gave its place away has no cells, and one may end within a cell.
  return {
    cols: clamp(cols, 1, Math.max(1, area.cols)),
    rows: clamp(rows, 1, Math.max(1, Math.floor(area.rows))),
  };
}

const number = (blocks: ReturnType<typeof blocksOfSlot>) =>
  blocks.forEach(({ placement }, order) => {
    if (placement.order !== order) placement.order = order;
  });

// `index`: the rank of the block once moved. Only the ranks that change are written.
function place(draft: Definition, block: Block, slot: SlotId, index: number): void {
  if (block.placement.mode !== 'grid') return;
  const present = blocksOfSlot(pageOf(draft), slot);
  const others = present.filter(({ id }) => id !== block.id);
  const rank = clamp(index, 0, others.length);
  if (present[rank]?.id === block.id) return;
  others.splice(rank, 0, block as (typeof others)[number]);
  const left = block.placement.slot;
  if (left !== slot) block.placement.slot = slot;
  number(others);
  // Without the gap, the same page is the same definition, whatever the path of the block.
  if (left !== slot) number(blocksOfSlot(pageOf(draft), left));
}

export function moveBlock(draft: Definition, id: string, slot: SlotId, index: number): void {
  const block = find(draft, id);
  if (block) place(draft, block, slot, index);
}

// One rank before or after, then the end or the start of the neighbouring slot.
export function stepBlock(draft: Definition, id: string, by: 1 | -1): void {
  const block = find(draft, id);
  if (block?.placement.mode !== 'grid') return;
  const { slot } = block.placement;
  const count = (of: SlotId) => blocksOfSlot(pageOf(draft), of).length;
  const index = blocksOfSlot(pageOf(draft), slot).findIndex((other) => other.id === id) + by;
  if (index >= 0 && index < count(slot)) {
    place(draft, block, slot, index);
    return;
  }
  // Of all the slots, filled or not: a step that empties one must not change the way.
  const slots = templateIn(draft).order(draft.parameters.format);
  const next = slots[slots.indexOf(slot) + by];
  if (next) place(draft, block, next, by > 0 ? 0 : count(next));
}

/** Where a block without a place would have one, the largest slot first. Null: nowhere. */
export function roomFor(definition: Definition): (block: Block) => SlotId | null {
  const page = pageOf(definition);
  const template = templateIn(definition);
  const lostWith = (blocks: Block[]) =>
    layoutPage(
      { ...page, blocks },
      template,
      definition.parameters.format,
      definition.template.density,
      () => 0,
    ).unplaced.length;
  const before = lostWith(page.blocks);
  // Many blocks alike have the same answer.
  const known = new Map<string, SlotId | null>();
  return (block) => {
    const { placement } = block;
    if (placement.mode !== 'grid') return null;
    const key = JSON.stringify([
      block.type,
      block.type === 'chart' && block.kind,
      placement.slot,
      placement.span,
    ]);
    const answer = known.get(key);
    if (answer !== undefined) return answer;
    const others = page.blocks.filter(({ id }) => id !== block.id);
    const room =
      (['main', 'side', 'hero', 'footer', 'banner'] as const).find((slot) => {
        const moved = { ...block, placement: { ...placement, slot, order: Number.POSITIVE_INFINITY } };
        // Not at the cost of another one.
        return lostWith([...others, moved]) < before;
      }) ?? null;
    known.set(key, room);
    return room;
  };
}

export function resizeBlock(draft: Definition, id: string, span: Span): void {
  const block = find(draft, id);
  if (block?.placement.mode !== 'grid') return;
  const next = clampSpan(draft, block.placement.slot, span);
  const now = block.placement.span;
  if (now?.cols !== next.cols || now.rows !== next.rows) block.placement.span = next;
}

export function clampFree({ parameters }: Definition, rect: Rect): Rect {
  const { x, y } = withinPage(parameters.format, rect);
  return { ...rect, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

export function moveFreeBlock(draft: Definition, id: string, x: number, y: number): void {
  const block = find(draft, id);
  if (block?.placement.mode !== 'free') return;
  const { rect } = block.placement;
  Object.assign(rect, clampFree(draft, { ...rect, x, y }));
}

// A block of the grid is inserted at its own rank.
export function insertBlock(draft: Definition, block: Block): void {
  const { blocks } = pageOf(draft);
  blocks.push(block);
  const added = blocks.at(-1) as Block;
  if (added.placement.mode === 'grid') place(draft, added, added.placement.slot, added.placement.order);
}

export function removeBlocks(draft: Definition, ids: readonly string[]): void {
  const { blocks } = pageOf(draft);
  for (const block of blocks) {
    if (block.type !== 'map' || !block.link || !ids.includes(block.link.block)) continue;
    // What it showed was that of the other one.
    const { extent } = followed(block, blocks);
    block.extent = extent === 'auto' ? extent : { ...extent };
    block.link = null;
  }
  for (let at = blocks.length - 1; at >= 0; at--)
    if (ids.includes((blocks[at] as Block).id)) blocks.splice(at, 1);
}

export const spanOf = (grid: Grid, { width, height }: Pick<Rect, 'width' | 'height'>): Span => ({
  cols: Math.round((width + grid.gutter) / (grid.cellWidth + grid.gutter)),
  rows: Math.round((height + grid.gutter) / (grid.cellHeight + grid.gutter)),
});

// The blocks whose size asked for by the author was cut by the layout, which does not tell.
export function reducedOf(page: Page, layout: PageLayout): { id: string; wanted: Span; obtained: Span }[] {
  return page.blocks.flatMap(({ id, placement }) => {
    if (placement.mode !== 'grid' || !placement.span || !Object.hasOwn(layout.rects, id)) return [];
    const obtained = spanOf(layout.grid, layout.rects[id] as Rect);
    const { span } = placement;
    return obtained.cols < span.cols || obtained.rows < span.rows
      ? [{ id, wanted: { ...span }, obtained }]
      : [];
  });
}
