import {
  type Block,
  blocksOfSlot,
  type Definition,
  followed,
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

export type Span = { cols: number; rows: number };
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
/** The page that holds a block. */
export const pageWith = (definition: Definition, id: string): Page =>
  definition.pages.find(({ blocks }) => blocks.some((block) => block.id === id)) ?? pageOf(definition, 0);
const find = (draft: Definition, id: string) => pageWith(draft, id).blocks.find((block) => block.id === id);

// Beyond its slot, a size would change nothing on the page.
export function clampSpan(
  definition: Definition,
  slot: SlotId,
  { cols, rows }: Span,
  page = pageOf(definition, 0),
): Span {
  const area = slotsOf(page, templateIn(definition), definition.parameters.format)[slot];
  // A slot that gave its place away has no cells, and one may end within a cell.
  return {
    cols: clamp(cols, 1, Math.max(1, area.cols)),
    rows: clamp(rows, 1, Math.max(1, Math.floor(area.rows))),
  };
}

/** From 0, without gaps. */
export const renumber = (blocks: ReturnType<typeof blocksOfSlot>) =>
  blocks.forEach(({ placement }, order) => {
    if (placement.order !== order) placement.order = order;
  });

// `index`: the rank of the block once moved. Only the ranks that change are written.
function place(draft: Definition, block: Block, slot: SlotId, index: number): void {
  if (block.placement.mode !== 'grid') return;
  const page = pageWith(draft, block.id);
  const present = blocksOfSlot(page, slot);
  const others = present.filter(({ id }) => id !== block.id);
  const rank = clamp(index, 0, others.length);
  if (present[rank]?.id === block.id) return;
  others.splice(rank, 0, block as (typeof others)[number]);
  const left = block.placement.slot;
  if (left !== slot) block.placement.slot = slot;
  renumber(others);
  // Without the gap, the same page is the same definition, whatever the path of the block.
  if (left !== slot) renumber(blocksOfSlot(page, left));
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
  const page = pageWith(draft, id);
  const count = (of: SlotId) => blocksOfSlot(page, of).length;
  const index = blocksOfSlot(page, slot).findIndex((other) => other.id === id) + by;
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
export function roomFor(definition: Definition, rank = 0): (block: Block) => SlotId | null {
  const page = pageOf(definition, rank);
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
  const next = clampSpan(draft, block.placement.slot, span, pageWith(draft, id));
  const now = block.placement.span;
  if (now?.cols !== next.cols || now.rows !== next.rows) block.placement.span = next;
}

/** Where the page shows it: placed on a larger one, it is brought back to the edge. */
export function clampFree({ parameters }: Definition, rect: Rect): Rect {
  const { x, y } = withinPage(parameters.format, rect);
  return { ...rect, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

/** The blocks that go with this one, itself among them: they say the same `group`. */
export function groupOf(definition: Definition, id: string): string[] {
  const { blocks } = pageWith(definition, id);
  const group = blocks.find((block) => block.id === id)?.group;
  return group ? blocks.flatMap((block) => (block.group === group ? [block.id] : [])) : [id];
}
/** A block alone is no group. */
export function dropLone({ pages }: Definition): void {
  for (const { blocks } of pages)
    for (const block of blocks)
      if (block.group && !blocks.some(({ id, group }) => id !== block.id && group === block.group))
        block.group = null;
}
const rectsIn = (blocks: readonly Block[], group: string): Rect[] =>
  blocks.flatMap((block) =>
    block.group === group && block.placement.mode === 'free' ? [block.placement.rect] : [],
  );
const groupsIn = (blocks: readonly Block[]) => new Set(blocks.flatMap(({ group }) => (group ? [group] : [])));
/** What brings the detached blocks of a group back on the page with their spaces. Null: it is larger than the page. */
export function shiftOf(
  definition: Definition,
  blocks: readonly Block[],
  group: string,
  offset = 0,
): { x: number; y: number } | null {
  const rects = rectsIn(blocks, group).map((rect) => ({ ...rect, x: rect.x + offset, y: rect.y + offset }));
  const least = (axis: 'x' | 'y') => {
    const missing = rects.map((rect) => clampFree(definition, rect)[axis] - rect[axis]);
    return Math.max(0, ...missing) || Math.min(0, ...missing);
  };
  const by = { x: least('x'), y: least('y') };
  const isInside = rects.every((rect) => {
    const [x, y] = [rect.x + by.x, rect.y + by.y];
    const kept = clampFree(definition, { ...rect, x, y });
    return Math.hypot(kept.x - x, kept.y - y) < 0.01;
  });
  return isInside ? by : null;
}
/** Each of its blocks is then brought back by itself. */
export const hasWideGroup = (definition: Definition, blocks: readonly Block[]): boolean =>
  [...groupsIn(blocks)].some((group) => !shiftOf(definition, blocks, group));
/** On a page that became smaller. */
export function keepGroups(draft: Definition): void {
  for (const { blocks } of draft.pages)
    for (const group of groupsIn(blocks)) {
      const by = shiftOf(draft, blocks, group);
      if (!by || (by.x === 0 && by.y === 0)) continue;
      for (const rect of rectsIn(blocks, group))
        Object.assign(rect, clampFree(draft, { ...rect, x: rect.x + by.x, y: rect.y + by.y }));
    }
}

export function moveFreeBlock(draft: Definition, id: string, x: number, y: number): void {
  const block = find(draft, id);
  if (block?.placement.mode !== 'free') return;
  const { rect } = block.placement;
  Object.assign(rect, clampFree(draft, { ...rect, x, y }));
}

// A block of the grid is inserted at its own rank.
export function insertBlock(draft: Definition, block: Block, page = 0): void {
  const { blocks } = pageOf(draft, page);
  blocks.push(block);
  const added = blocks.at(-1) as Block;
  if (added.placement.mode === 'grid') place(draft, added, added.placement.slot, added.placement.order);
}

export function removeBlocks(draft: Definition, ids: readonly string[]): void {
  for (const { blocks } of draft.pages) {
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
  dropLone(draft);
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
