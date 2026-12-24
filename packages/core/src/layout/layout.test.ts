import { expect, test } from 'vitest';
import {
  type Block,
  densitySchema,
  FORMATS,
  formatIdSchema,
  type Page,
  type Placement,
  pageSchema,
  type Rect,
  type SlotId,
  slotIdSchema,
} from '../schema/index.ts';
import { blocksOfSlot, GRID_TEMPLATE, gridOf, layoutPage, rectOf, snap } from './index.ts';

type Span = Extract<Placement, { mode: 'grid' }>['span'];
const kpi = (id: string, order = 0, slot: SlotId = 'hero', span: Span = null): Block => ({
  id,
  type: 'kpi',
  mode: 'auto',
  alt: null,
  label: null,
  placement: { mode: 'grid', slot, order, span },
  data: { indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
});
const page = (...blocks: Block[]): Page => ({ id: 'page-1', blocks });
const layout = (p: Page, density: 'auto' | 'airy' | 'standard' = 'standard', height = 0) =>
  layoutPage(p, GRID_TEMPLATE, 'a4-portrait', density, () => height);
const round = (n: number | undefined) => Math.round((n ?? Number.NaN) * 100) / 100;

test('grid of an A4 page', () => {
  const grid = gridOf('a4-portrait', 'standard');
  expect(grid).toMatchObject({ rows: 16, margin: 12, gutter: 5, cellHeight: 12.375, body: 10 });
  expect(grid.cellWidth).toBeCloseTo(10.9167, 4);
  expect(gridOf('a3-portrait', 'standard').margin).toBeCloseTo(16.9714, 4);
  // Never below 12 CSS pixels on a screen.
  expect(gridOf('banner', 'dense').body).toBe(9);
});
test('in every format the slots cover the grid once, inside the margins', () => {
  for (const format of formatIdSchema.options) {
    const grid = gridOf(format, 'airy');
    const seen = new Set<string>();
    for (const { col, row, cols, rows } of Object.values(GRID_TEMPLATE.slots(format)))
      for (let c = col; c < col + cols; c++)
        for (let r = row; r < row + rows; r++) {
          expect(seen.has(`${c}/${r}`)).toBe(false);
          seen.add(`${c}/${r}`);
        }
    expect(seen.size).toBe(12 * grid.rows);
    const all = rectOf(grid, { col: 0, row: 0, cols: 12, rows: grid.rows });
    expect(all.width + 2 * grid.margin).toBeCloseTo(FORMATS[format].width, 6);
    expect(all.height + 2 * grid.margin).toBeCloseTo(FORMATS[format].height, 6);
  }
});
test('a banner has its slots side by side', () => {
  const { hero, main, side } = GRID_TEMPLATE.slots('banner');
  expect([hero, main, side].map(({ col, row, rows }) => [col, row, rows])).toEqual([
    [0, 1, 2],
    [3, 1, 2],
    [9, 1, 2],
  ]);
});
test('three blocks share a slot, in their order', () => {
  const { rects } = layout(page(kpi('c', 2), kpi('a', 0), kpi('b', 1)));
  expect(['a', 'b', 'c'].map((id) => round(rects[id]?.x))).toEqual([12, 75.67, 139.33]);
  expect(['a', 'b', 'c'].map((id) => round(rects[id]?.width))).toEqual([58.67, 58.67, 58.67]);
  expect([round(rects.a?.y), round(rects.a?.height)]).toEqual([46.75, 47.13]);
});
test('an explicit span is kept, the others take what is left', () => {
  const { rects } = layout(page(kpi('a', 0, 'hero', { cols: 6, rows: 2 }), kpi('b', 1), kpi('c', 2)));
  expect(['a', 'b', 'c'].map((id) => round(rects[id]?.width))).toEqual([90.5, 42.75, 42.75]);
  expect(round(rects.a?.height)).toBe(29.75);
});
test('a slot with too many blocks lists them, it does not shrink them to nothing', () => {
  const full = (id: string, order: number) => kpi(id, order, 'footer', { cols: 12, rows: 1 });
  expect(layout(page(full('a', 0), full('b', 1)), 'auto').unplaced).toEqual(['b']);
  // Four full-width blocks, three rows.
  const wide = (id: string, order: number) => kpi(id, order, 'hero', { cols: 12, rows: 1 });
  const { rects, unplaced } = layout(page(wide('a', 0), wide('b', 1), wide('c', 2), wide('d', 3)));
  expect([Object.keys(rects), unplaced]).toEqual([['a', 'b', 'c'], ['d']]);
});
test('auto takes the airiest density that fits', () => {
  // Height of the slot: 45.19 mm airy, 47.13 mm standard, 48.69 mm dense.
  const chosen = (height: number) => {
    const { density, overflowing } = layout(page(kpi('a')), 'auto', height);
    return [density, overflowing];
  };
  expect(chosen(45)).toEqual(['airy', []]);
  expect(chosen(47)).toEqual(['standard', []]);
  expect(chosen(48)).toEqual(['dense', []]);
  expect(chosen(50)).toEqual(['dense', ['a']]);
});
test('a rounding error is not an overflow', () => {
  const height = layout(page(kpi('a'))).rects.a?.height ?? 0;
  expect(layout(page(kpi('a')), 'standard', height + 0.04).overflowing).toEqual([]);
  expect(layout(page(kpi('a')), 'standard', height + 0.06).overflowing).toEqual(['a']);
});
test('a free block keeps its rectangle', () => {
  const rect = { x: 1, y: 2, width: 30, height: 40 };
  const free: Block = { ...kpi('a'), placement: { mode: 'free', rect, rotation: 0, z: 0 } };
  expect(layout(page(free)).rects).toEqual({ a: rect });
});
test('snaps to the nearest edge or centre, and shows the guide', () => {
  const target = { x: 10, y: 100, width: 50, height: 10 };
  const near = snap({ x: 10.4, y: 50, width: 20, height: 10 }, [target], 1);
  expect([round(near.dx), near.dy]).toEqual([-0.4, 0]);
  expect(near.guides).toEqual([{ axis: 'x', position: 10 }]);
  expect(snap({ x: 24.6, y: 0, width: 20, height: 10 }, [target], 1).guides).toEqual([
    { axis: 'x', position: 35 },
  ]);
  expect(snap({ x: 80, y: 0, width: 20, height: 10 }, [target], 1)).toEqual({ dx: 0, dy: 0, guides: [] });
});

const heights = (p: Page) => {
  const { grid, rects } = layout(p);
  return Object.values(rects).map(({ height }) =>
    round((height + grid.gutter) / (grid.cellHeight + grid.gutter)),
  );
};
test('explicit heights that exceed the slot shrink, without a wasted row', () => {
  const tall = (id: string, order: number, rows: number, cols = 12) => kpi(id, order, 'main', { cols, rows });
  // Ten rows for 1 + 8 + 8: the short block keeps its only row.
  expect(heights(page(tall('a', 0, 1), tall('b', 1, 8), tall('c', 2, 8)))).toEqual([1, 5, 4]);
  // Beyond the slot, only its own height counts.
  expect(heights(page(tall('a', 0, 24), tall('b', 1, 10)))).toEqual([5, 5]);
  // A block without a size gives way before an explicit one.
  expect(heights(page(tall('a', 0, 10), kpi('b', 1, 'main')))).toEqual([9, 1]);
  expect(heights(page(tall('a', 0, 24)))).toEqual([10]);
  // The row of an explicit block has its height, even next to a block that would rather be taller.
  expect(heights(page(tall('a', 0, 1, 4), kpi('b', 1, 'main')))).toEqual([1, 1]);
  // Side by side: each keeps its own height, the row takes the tallest.
  expect(heights(page(tall('a', 0, 2, 4), tall('b', 1, 5, 4), kpi('c', 2, 'main')))).toEqual([2, 5, 5]);
});
test('a height that is not a number is reported, never taken for a fit', () => {
  for (const height of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const { density, overflowing } = layout(page(kpi('a')), 'auto', height);
    expect([density, overflowing]).toEqual(['dense', ['a']]);
  }
});
test('an unplaced block is never measured, even with the name of a built-in property', () => {
  const full = (id: string, order: number) => kpi(id, order, 'footer', { cols: 12, rows: 1 });
  const widths: number[] = [];
  const { unplaced, overflowing } = layoutPage(
    page(full('a', 0), full('constructor', 1)),
    GRID_TEMPLATE,
    'a4-portrait',
    'auto',
    (_, width) => {
      widths.push(width);
      return 0;
    },
  );
  expect([unplaced, overflowing, widths]).toEqual([['constructor'], [], [180]]);
});
test('an empty page has a grid and no rectangle', () => {
  expect(layout(page(), 'auto', 1)).toMatchObject({
    density: 'airy',
    rects: {},
    overflowing: [],
    unplaced: [],
  });
});

// Deterministic generator (mulberry32): a failure can be replayed.
const generator = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const randomPage = (seed: number): Page => {
  const random = generator(seed);
  const upTo = (n: number) => Math.floor(random() * n);
  const pick = <T>(values: readonly T[]) => values[upTo(values.length)] as T;
  const common = { mode: 'auto', alt: null } as const;
  const data = { indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' } as const;
  const contents = [
    { type: 'text', role: 'body', text: [] },
    { type: 'kpi', data, label: null },
    { type: 'chart', kind: 'bar', data, title: null },
    { type: 'map', webmap: null, style: null, extent: 'auto' },
    {
      type: 'table',
      title: null,
      columns: [{ name: 'a', kind: 'text' }],
      rows: [],
      source: 'a',
      date: '2026-01-15',
    },
    { type: 'pictogram', icon: 'wrench@1' },
    { type: 'image', asset: 'photo-1' },
    { type: 'shape', shape: 'line', fill: null },
  ] as const;
  const count = pick([1, 2, 3, 4, 5, 8, 20, 200]);
  const free = pick([0, 0.2]);
  const sized = pick([0, 0.5, 1, 1]);
  const rows = pick([2, 24]);
  const slots = pick([slotIdSchema.options, [pick(slotIdSchema.options)]]);
  return pageSchema.parse({
    id: 'page-1',
    blocks: Array.from({ length: count }, (_, i) => ({
      ...common,
      ...pick(contents),
      id: ['constructor', 'valueof', '0'][i] ?? `b-${i}`,
      placement:
        random() < free
          ? {
              mode: 'free',
              rect: { x: upTo(4000) - 2000, y: upTo(300), width: 1 + upTo(2000), height: 0.1 },
              rotation: upTo(361) - 180,
              z: upTo(1000),
            }
          : {
              mode: 'grid',
              slot: pick(slots),
              order: pick([0, 1, 2, 998, 999]),
              span: random() < sized ? { cols: 1 + upTo(12), rows: 1 + upTo(rows) } : null,
            },
    })),
  });
};
test('any page: every block is placed once, in its slot, without overlap, or named', () => {
  for (let seed = 0; seed < 200; seed++) {
    const p = randomPage(seed);
    for (const format of formatIdSchema.options)
      for (const density of densitySchema.options) {
        const run = () => layoutPage(p, GRID_TEMPLATE, format, density, () => 0);
        const { grid, slots, rects, unplaced } = run();
        const at = `seed ${seed}, ${format}, ${density}`;
        expect(run(), at).toEqual({ density, grid, slots, rects, overflowing: [], unplaced });
        expect([...Object.keys(rects), ...unplaced].toSorted(), at).toEqual(
          p.blocks.map(({ id }) => id).toSorted(),
        );
        for (const { id, placement } of p.blocks)
          if (placement.mode === 'free') expect(rects[id], at).toEqual(placement.rect);
        for (const slot of slotIdSchema.options) {
          const area = slots[slot];
          const taken = new Set<number>();
          let cellCount = 0;
          const usedRows = new Set<number>();
          const shrunk: string[] = [];
          let last = -1;
          let named = false;
          for (const { id, placement } of blocksOfSlot(p, slot)) {
            if (unplaced.includes(id)) {
              named = true;
              continue;
            }
            // The blocks left out are the last ones of the slot.
            expect(named, at).toBe(false);
            const rect = rects[id] as Rect;
            // Back to whole cells.
            const cell = {
              col: Math.round((rect.x - grid.margin) / (grid.cellWidth + grid.gutter)),
              row: Math.round((rect.y - grid.margin) / (grid.cellHeight + grid.gutter)),
              cols: Math.round((rect.width + grid.gutter) / (grid.cellWidth + grid.gutter)),
              rows: Math.round((rect.height + grid.gutter) / (grid.cellHeight + grid.gutter)),
            };
            expect(rect, at).toEqual(rectOf(grid, cell));
            expect(Math.min(cell.cols, cell.rows), at).toBeGreaterThan(0);
            expect(cell.col >= area.col && cell.col + cell.cols <= area.col + area.cols, at).toBe(true);
            expect(cell.row >= area.row && cell.row + cell.rows <= area.row + area.rows, at).toBe(true);
            // Reading order.
            expect(cell.row * 12 + cell.col, at).toBeGreaterThan(last);
            last = cell.row * 12 + cell.col;
            for (let r = cell.row; r < cell.row + cell.rows; r++) {
              usedRows.add(r);
              for (let c = cell.col; c < cell.col + cell.cols; c++) taken.add(r * 12 + c);
            }
            cellCount += cell.cols * cell.rows;
            if (!placement.span) continue;
            expect(cell.cols, at).toBe(Math.min(placement.span.cols, area.cols));
            const rows = Math.min(placement.span.rows, area.rows);
            expect(cell.rows, at).toBeLessThanOrEqual(rows);
            if (cell.rows < rows) shrunk.push(id);
          }
          // No cell taken twice.
          expect(taken.size, at).toBe(cellCount);
          // An explicit height gives way only when no row is left.
          if (shrunk.length > 0 || named) expect([usedRows.size, shrunk], at).toEqual([area.rows, shrunk]);
        }
      }
  }
});

test('the guide stays the same while the pointer moves along equal rectangles', () => {
  const target = { x: 10, y: 100, width: 50, height: 10 };
  const positions = Array.from({ length: 100 }, (_, i) => {
    const { guides } = snap({ x: 10 + i / 100, y: 0, width: 50, height: 10 }, [target], 1);
    return guides.map(({ position }) => position);
  });
  expect(new Set(positions.flat())).toEqual(new Set([10]));
});
test('snap: without tolerance, only what is already aligned', () => {
  const target = { x: 10, y: 100, width: 50, height: 10 };
  const still = snap({ x: 10, y: 0, width: 20, height: 10 }, [target], 0);
  expect(still).toEqual({ dx: 0, dy: 0, guides: [{ axis: 'x', position: 10 }] });
  expect(snap({ x: 10.001, y: 0, width: 20, height: 10 }, [target], 0).guides).toEqual([]);
  expect(snap({ x: 10, y: 0, width: 20, height: 10 }, [], 1)).toEqual({ dx: 0, dy: 0, guides: [] });
});
test('snap: at equal distance, the first target wins', () => {
  const at = (x: number): Rect => ({ x, y: 100, width: 5, height: 5 });
  const moving = { x: 20, y: 0, width: 40, height: 10 };
  expect(snap(moving, [at(21), at(14)], 1).dx).toBe(1);
  expect(snap(moving, [at(14), at(21)], 1).dx).toBe(-1);
});
test('snap: the moved rectangle always touches its guides', () => {
  const random = generator(1);
  const rect = (): Rect => ({
    x: random() * 200,
    y: random() * 200,
    width: 1 + random() * 80,
    height: 1 + random() * 80,
  });
  let guided = 0;
  for (let i = 0; i < 500; i++) {
    const moving = rect();
    const { dx, dy, guides } = snap(moving, [rect(), rect(), rect()], 2);
    expect(Math.max(Math.abs(dx), Math.abs(dy))).toBeLessThanOrEqual(2);
    expect(guides.map(({ axis }) => axis)).toEqual([...(dx ? ['x'] : []), ...(dy ? ['y'] : [])]);
    for (const { axis, position } of guides) {
      guided++;
      const [start, size] = axis === 'x' ? [moving.x + dx, moving.width] : [moving.y + dy, moving.height];
      const gaps = [start, start + size / 2, start + size].map((edge) => Math.abs(edge - position));
      expect(Math.min(...gaps)).toBeLessThan(1e-9);
    }
  }
  expect(guided).toBeGreaterThan(100);
});
