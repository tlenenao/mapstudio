import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  type Block,
  densitySchema,
  FORMATS,
  type FormatId,
  formatIdSchema,
  neutralOptions,
  neutralRequest,
  type Page,
  type Placement,
  pageSchema,
  type Rect,
  type SlotId,
  slotIdSchema,
  textRoleSchema,
} from '../schema/index.ts';
import {
  blocksOfSlot,
  GRID_TEMPLATE,
  gridOf,
  layoutPage,
  preferredOf,
  rectOf,
  slotsOf,
  snap,
  type Template,
  withinPage,
} from './index.ts';

type Span = Extract<Placement, { mode: 'grid' }>['span'];
const kpi = (id: string, order = 0, slot: SlotId = 'hero', span: Span = null): Block => ({
  id,
  type: 'kpi',
  mode: 'auto',
  alt: null,
  label: null,
  kind: 'figure',
  target: null,
  placement: { mode: 'grid', slot, order, span },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
});
const common = { mode: 'auto', alt: null } as const;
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
  expect([hero, main, side]).toEqual([
    { col: 0, row: 1, cols: 4, rows: 2 },
    { col: 4, row: 1, cols: 5, rows: 2 },
    { col: 9, row: 1, cols: 3, rows: 2 },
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
  // Two explicit blocks fill the first row, five high; the third block takes the five rows left.
  expect(heights(page(tall('a', 0, 2, 4), tall('b', 1, 5, 4), kpi('c', 2, 'main')))).toEqual([2, 5, 5]);
});

const chart = (id: string, order = 0, slot: SlotId = 'main'): Block => ({
  id,
  type: 'chart',
  kind: 'bar',
  title: null,
  options: neutralOptions(),
  mode: 'auto',
  alt: null,
  placement: { mode: 'grid', slot, order, span: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
});
// The rectangles as [col, row, cols, rows], in the order of the page.
const cellsOf = (p: Page, format: FormatId = 'a4-portrait', template = GRID_TEMPLATE) => {
  const { grid, rects } = layoutPage(p, template, format, 'standard', () => 0);
  const [w, h] = [grid.cellWidth + grid.gutter, grid.cellHeight + grid.gutter];
  return p.blocks.map(({ id }) => {
    const rect = rects[id];
    if (!rect) return null;
    const { x, y, width, height } = rect;
    return [
      (x - grid.margin) / w,
      (y - grid.margin) / h,
      (width + grid.gutter) / w,
      (height + grid.gutter) / h,
    ].map(Math.round);
  });
};
// In A4, `main` has 8 columns and the rows 5 to 14; on a slide, 8 columns and the rows 3 to 6.
test('an explicit height is a minimum for its row, which an automatic block makes taller', () => {
  const sized = (id: string, order: number, cols: number, rows: number) =>
    kpi(id, order, 'main', { cols, rows });
  expect(cellsOf(page(sized('a', 0, 2, 1), chart('b', 1)))).toEqual([
    [0, 5, 2, 1],
    [2, 5, 6, 10],
  ]);
  expect(cellsOf(page(sized('a', 0, 2, 2), sized('b', 1, 2, 5), chart('c', 2)))).toEqual([
    [0, 5, 2, 2],
    [2, 5, 2, 5],
    [4, 5, 4, 10],
  ]);
  // Two rows: 6 and 1 at least, the 3 others in the proportion 4 to 2 of the automatic blocks.
  expect(cellsOf(page(sized('a', 0, 4, 6), chart('b', 1), kpi('c', 2, 'main')))).toEqual([
    [0, 5, 4, 6],
    [4, 5, 4, 8],
    [0, 13, 8, 2],
  ]);
  // Nothing automatic: the rows left stay empty.
  expect(cellsOf(page(sized('a', 0, 8, 2), sized('b', 1, 8, 3)))).toEqual([
    [0, 5, 8, 2],
    [0, 7, 8, 3],
  ]);
});
test('next to an explicit block, before or after it, an automatic one narrows rather than wraps', () => {
  const map = (order: number, rows: number) => kpi('map', order, 'main', { cols: 4, rows });
  expect(cellsOf(page(map(0, 10), chart('b', 1)))).toEqual([
    [0, 5, 4, 10],
    [4, 5, 4, 10],
  ]);
  expect(cellsOf(page(chart('b', 0), map(1, 10)))).toEqual([
    [0, 5, 4, 10],
    [4, 5, 4, 10],
  ]);
  expect(cellsOf(page(map(0, 4), chart('b', 1)), 'slide')).toEqual([
    [0, 3, 4, 4],
    [4, 3, 4, 4],
  ]);
  // Half of 6 is still too wide next to 6 of 8.
  expect(cellsOf(page(kpi('a', 0, 'main', { cols: 6, rows: 2 }), chart('b', 1)))).toEqual([
    [0, 5, 6, 2],
    [0, 7, 8, 8],
  ]);
});
test('half of the preferred width counts, not half of the slot', () => {
  // `side` has 4 columns: 2 and half of 6 do not fit.
  expect(cellsOf(page(kpi('a', 0, 'side', { cols: 2, rows: 2 }), chart('b', 1, 'side')))).toEqual([
    [8, 5, 2, 2],
    [8, 7, 4, 8],
  ]);
});
test('automatic blocks narrow when the rows run out, not before', () => {
  const figures = (count: number, slot: SlotId) =>
    page(...Array.from({ length: count }, (_, i) => kpi(`k-${i}`, i, slot)));
  expect(cellsOf(figures(3, 'hero'), 'banner')).toEqual([
    [0, 1, 2, 1],
    [2, 1, 2, 1],
    [0, 2, 4, 1],
  ]);
  // Four rows for three: the first gets the one left.
  expect(cellsOf(figures(5, 'side'), 'slide')).toEqual([
    [8, 3, 2, 2],
    [10, 3, 2, 2],
    [8, 5, 2, 1],
    [10, 5, 2, 1],
    [8, 6, 4, 1],
  ]);
  expect(cellsOf(figures(4, 'side'), 'slide')).toEqual([3, 4, 5, 6].map((row) => [8, row, 4, 1]));
  // Four rows of two are the most: the ninth is named.
  expect(layoutPage(figures(9, 'side'), GRID_TEMPLATE, 'slide', 'auto', () => 0).unplaced).toEqual(['k-8']);
});
test('automatic blocks narrow to keep an explicit height below them', () => {
  // Three rows of blocks would need 1 + 1 + 3 of the 4 rows; two need 1 + 3.
  const side = page(kpi('a', 0, 'side'), kpi('b', 1, 'side'), kpi('c', 2, 'side', { cols: 4, rows: 3 }));
  expect(cellsOf(side, 'slide')).toEqual([
    [8, 3, 2, 1],
    [10, 3, 2, 1],
    [8, 4, 4, 3],
  ]);
});
test('automatic blocks narrow to keep an explicit height beside them', () => {
  // Five times half of 3, rounded up, and 2: exactly the 12 columns.
  const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => kpi(id, i));
  expect(cellsOf(page(...five, kpi('f', 5, 'hero', { cols: 2, rows: 3 })))).toEqual(
    [0, 2, 4, 6, 8, 10].map((col) => [col, 2, 2, 3]),
  );
});
test('automatic blocks do not narrow for nothing', () => {
  // Side by side, the charts would still leave 9 rows for 10, and all three blocks are placed either way.
  const full = page(kpi('a', 0, 'main', { cols: 8, rows: 10 }), chart('b', 1), chart('c', 2));
  expect(cellsOf(full)).toEqual([
    [0, 5, 8, 8],
    [0, 13, 8, 1],
    [0, 14, 8, 1],
  ]);
});
test('pages without an explicit size that fit keep their layout', () => {
  // Weights 4, 2 and 2 for the 7 rows beyond one each: 3.5, 1.75 and 1.75.
  const text: Block = {
    ...common,
    id: 'c',
    type: 'text',
    role: 'body',
    text: [],
    placement: chart('c', 2).placement,
  };
  expect(cellsOf(page(chart('a', 0), kpi('b', 1, 'main'), text))).toEqual([
    [0, 5, 8, 4],
    [0, 9, 8, 3],
    [0, 12, 8, 3],
  ]);
  // `hero`: rows 2 to 4.
  expect(cellsOf(page(...['a', 'b', 'c', 'd', 'e'].map((id, i) => kpi(id, i))))).toEqual([
    [0, 2, 3, 2],
    [3, 2, 3, 2],
    [6, 2, 3, 2],
    [9, 2, 3, 2],
    [0, 4, 12, 1],
  ]);
  // Weights 6 and 3 for the 10 columns beyond one each: 6.67 and 3.33.
  expect(cellsOf(page(chart('a', 0, 'hero'), kpi('b', 1)))).toEqual([
    [0, 2, 8, 3],
    [8, 2, 4, 3],
  ]);
  // `side`: columns 8 to 11.
  const icon = (id: string, order: number): Block => ({
    ...common,
    id,
    type: 'pictogram',
    icon: 'wrench',
    tint: 'text',
    placement: { mode: 'grid', slot: 'side', order, span: null },
  });
  expect(cellsOf(page(icon('a', 0), icon('b', 1), icon('c', 2)))).toEqual([
    [8, 5, 2, 5],
    [10, 5, 2, 5],
    [8, 10, 4, 5],
  ]);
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
  const request = { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' };
  const data = { from: 'catalogue', request };
  const contents = [
    { type: 'text', role: 'body', text: [] },
    { type: 'kpi', kind: 'figure', target: null, data, label: null },
    { type: 'chart', kind: 'bar', data, options: neutralOptions(), title: null },
    { type: 'map', webmap: null, style: null, extent: 'auto' },
    {
      type: 'table',
      title: null,
      data,
      decor: { bars: false, arrows: false, heat: false, sparkline: false },
    },
    { type: 'pictogram', icon: 'wrench', tint: 'text' },
    { type: 'image', asset: null, crop: { x: 0, y: 0, width: 1, height: 1 }, tone: 'original' },
    { type: 'shape', shape: 'line', paint: { kind: 'solid', color: null } },
    { type: 'qr', url: 'https://workshop.example/' },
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
test('a page of the first template keeps its rectangles', () => {
  const recorded = formatIdSchema.options.flatMap((format) =>
    densitySchema.options.map((density) => {
      const hash = createHash('sha256');
      for (let seed = 0; seed < 200; seed++) {
        const { slots, rects, unplaced } = layoutPage(
          randomPage(seed),
          GRID_TEMPLATE,
          format,
          density,
          () => 0,
        );
        hash.update(JSON.stringify([slots, rects, unplaced]));
      }
      return `${format} ${density} ${hash.digest('hex').slice(0, 16)}`;
    }),
  );
  expect(recorded).toMatchInlineSnapshot(`
    [
      "a4-portrait airy b819de759462f6f1",
      "a4-portrait standard d1be6a921f397598",
      "a4-portrait dense d57714ed80945261",
      "a4-landscape airy 1b6b3fa2350ee878",
      "a4-landscape standard c125db270395a3b3",
      "a4-landscape dense e396d5de76a083ab",
      "a3-portrait airy 0cd80ff28cc4745e",
      "a3-portrait standard ae64dd7d0f617b78",
      "a3-portrait dense a798b949d133a3ce",
      "a3-landscape airy 82568182c2015808",
      "a3-landscape standard eaff426fedd8eace",
      "a3-landscape dense 73fee8c173b41137",
      "square airy 051e1775b8ec1515",
      "square standard c5666c547c92f003",
      "square dense 6592e0a87aafdfe4",
      "story airy 376887adfbc20663",
      "story standard e09aa0ac7822883b",
      "story dense f28280cdd41adf8e",
      "slide airy 93d95bee8624aea9",
      "slide standard efe9a8480295137a",
      "slide dense 3383d97416871053",
      "banner airy 33a351968986425d",
      "banner standard 29b1bbe69077c5e9",
      "banner dense 2bba46b585b6037d",
    ]
  `);
});
const options = { preferred: preferredOf, stacked: slotIdSchema.options };
test.each([GRID_TEMPLATE, { ...GRID_TEMPLATE, ref: 'test@1', ...options }])(
  'any page in $ref: every block is placed once, in its slot, without overlap, or named',
  (template) => {
    for (let seed = 0; seed < 200; seed++) {
      const p = randomPage(seed);
      for (const format of formatIdSchema.options)
        for (const density of densitySchema.options) {
          const run = () => layoutPage(p, template, format, density, () => 0);
          const { grid, slots, rects, unplaced } = run();
          const at = `seed ${seed}, ${format}, ${density}`;
          expect(run(), at).toEqual({
            density,
            grid,
            slots,
            rects,
            overflowing: [],
            unplaced,
            crowded: false,
          });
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
            // First row of each shelf, with the height asked for: at least one row.
            const asked = new Map<number, number>();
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
              asked.set(
                cell.row,
                Math.max(asked.get(cell.row) ?? 1, Math.min(placement.span?.rows ?? 1, area.rows)),
              );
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
            const total = [...asked.values()].reduce((sum, rows) => sum + rows, 0);
            expect(shrunk.length > 0, at).toBe(total > area.rows);
          }
        }
    }
  },
);

const words = (id: string, order: number, slot: SlotId = 'banner', span: Span = null): Block => ({
  ...common,
  id,
  type: 'text',
  role: 'title',
  text: [],
  placement: { mode: 'grid', slot, order, span },
});
const later = (more: Partial<Template>): Template => ({ ...GRID_TEMPLATE, ref: 'test@1', ...more });

// `side` leaves its columns to `main`.
const giving: Template['slots'] = (format, isEmpty) => {
  const slots = GRID_TEMPLATE.slots(format);
  if (!isEmpty?.('side')) return slots;
  return { ...slots, main: { ...slots.main, cols: 12 }, side: { ...slots.side, cols: 0, rows: 0 } };
};
test('a template says who takes the place of an empty slot', () => {
  const template = later({ slots: giving });
  const run = (p: Page) => layoutPage(p, template, 'a4-portrait', 'standard', () => 0);
  const { slots, rects } = run(page(chart('a')));
  expect(slots.main).toEqual({ col: 0, row: 5, cols: 12, rows: 10 });
  expect(rects.a?.width).toBeCloseTo(210 - 2 * gridOf('a4-portrait', 'standard').margin, 1);
  // The place depends on the blocks, not on their content. A blank page shows every slot.
  expect(run(page(chart('a'), words('empty', 0, 'side'))).slots.side.cols).toBe(4);
  expect(run(page()).slots.side.cols).toBe(4);
  // `grid@1` moves nothing.
  expect(layout(page(chart('a'))).slots).toEqual(GRID_TEMPLATE.slots('a4-portrait'));
});
test('the slots are known without a layout', () => {
  const p = page(chart('a'));
  for (const template of [GRID_TEMPLATE, later({ slots: giving })])
    expect(slotsOf(p, template, 'a4-portrait')).toEqual(
      layoutPage(p, template, 'a4-portrait', 'dense', () => 0).slots,
    );
});
test('the blocks of a slot that a format does not have are named', () => {
  for (const side of [
    { col: 0, row: 0, cols: 0, rows: 0 },
    { col: 8, row: 5, cols: 0, rows: 3 },
  ]) {
    const template = later({ slots: (format) => ({ ...GRID_TEMPLATE.slots(format), side }) });
    const p = page(chart('a', 0, 'side'), words('t', 0));
    expect(layoutPage(p, template, 'a4-portrait', 'standard', () => 0).unplaced).toEqual(['a']);
  }
});

test('blocks of one kind share a slot in equal parts, the fuller shelves first', () => {
  const template = later({ even: true, preferred: () => ({ cols: 4, rows: 2 }) });
  const run = (count: number, slot: SlotId) => {
    const p = page(...Array.from({ length: count }, (_, i) => kpi(`k-${i}`, i, slot)));
    const { grid, slots, rects } = layoutPage(p, template, 'a4-portrait', 'standard', () => 0);
    const all = Object.values(rects);
    const last = all.at(-1) as Rect;
    const area = rectOf(grid, slots[slot]);
    // Down to the corner of the slot.
    expect(last.x + last.width).toBeCloseTo(area.x + area.width, 6);
    expect(last.y + last.height).toBeCloseTo(area.y + area.height, 6);
    expect(new Set(all.map(({ height }) => round(height))).size).toBe(1);
    return [...new Set(all.map(({ y }) => y))].map((y) => all.filter((one) => one.y === y).length);
  };
  expect([2, 3, 4, 5, 6].map((count) => run(count, 'hero'))).toEqual([[2], [3], [2, 2], [3, 2], [3, 3]]);
  // Of 13 columns for 5: no block a cell wider than another.
  const five = page(...[0, 1, 2, 3, 4].map((i) => kpi(`k-${i}`, i)));
  const narrow = later({ even: true, preferred: () => ({ cols: 2, rows: 2 }) });
  const { rects } = layoutPage(five, narrow, 'a4-portrait', 'standard', () => 0);
  expect(new Set(Object.values(rects).map(({ width }) => round(width))).size).toBe(1);
});

test('texts of a stack whose heights are known follow each other', () => {
  const template = later({ stacked: ['banner'] });
  const heading = page(words('title', 0), words('subtitle', 1));
  const run = (height: number) => layoutPage(heading, template, 'a4-portrait', 'standard', () => height);
  const { grid, rects } = run(10);
  expect(rects.subtitle?.y).toBeCloseTo((rects.title?.y ?? 0) + 10 + 0.4 * grid.gutter, 6);
  expect(rects.title?.height).toBe(10);
  // Not known yet: a row each. Too high together: they share the slot, and are said to be too long.
  expect(run(0).rects.title?.height).toBeCloseTo(grid.cellHeight, 6);
  const { rects: cut, slots, overflowing } = run(20);
  const area = rectOf(grid, slots.banner);
  expect((cut.subtitle?.y ?? 0) + (cut.subtitle?.height ?? 0)).toBeCloseTo(area.y + area.height, 6);
  expect(overflowing).toEqual(['title', 'subtitle']);
});
test('a text has the rows that it needs, and the rest goes to what can use them', () => {
  const template = later({ even: true });
  const p = page(chart('c'), words('t', 1, 'main'));
  const rowsOf = (height: number) => {
    const { grid, rects, overflowing } = layoutPage(p, template, 'a4-portrait', 'standard', ({ type }) =>
      type === 'text' ? height : 0,
    );
    const rows = ({ height }: Rect) => Math.round((height + grid.gutter) / (grid.cellHeight + grid.gutter));
    return [rows(rects.c as Rect), rows(rects.t as Rect), overflowing.length];
  };
  expect([5, 40, 80].map(rowsOf)).toEqual([
    [9, 1, 0],
    [7, 3, 0],
    [5, 5, 0],
  ]);
});

test('a rectangle out of the page is brought back, and one that is inside does not move', () => {
  const at = (x: number, y: number) => withinPage('a4-portrait', { x, y, width: 40, height: 20 });
  expect(at(1000, 5000)).toEqual({ x: 190, y: 287, width: 40, height: 20 });
  expect(at(10.12345, -3)).toEqual({ x: 10.12345, y: -3, width: 40, height: 20 });
});

test('texts of a stacked slot take one row each, over the whole width', () => {
  const stacked = later({ stacked: ['banner'] });
  const heading = page(words('title', 0), words('subtitle', 1));
  expect(cellsOf(heading)).toEqual([
    [0, 0, 6, 2],
    [6, 0, 6, 2],
  ]);
  expect(cellsOf(heading, 'a4-portrait', stacked)).toEqual([
    [0, 0, 12, 1],
    [0, 1, 12, 1],
  ]);
  // A single row: side by side, rather than one left out.
  expect(cellsOf(heading, 'a4-landscape', stacked)).toEqual([
    [0, 0, 6, 1],
    [6, 0, 6, 1],
  ]);
  // Other blocks still share a row, and a chosen size wins.
  expect(
    cellsOf(page(kpi('a', 0, 'banner'), kpi('b', 1, 'banner'), words('c', 2)), 'a4-portrait', stacked),
  ).toEqual([
    [0, 0, 6, 1],
    [6, 0, 6, 1],
    [0, 1, 12, 1],
  ]);
  const sized = page(
    words('a', 0, 'banner', { cols: 4, rows: 1 }),
    words('b', 1, 'banner', { cols: 8, rows: 1 }),
  );
  expect(cellsOf(sized, 'a4-portrait', stacked)).toEqual([
    [0, 0, 4, 1],
    [4, 0, 8, 1],
  ]);
});

test('a chart grows with its width, not to the bottom of its slot', () => {
  const template = later({ preferred: preferredOf });
  const [figure, text] = [kpi('b', 1, 'main'), words('c', 1, 'main')];
  // 4 rows for 6 columns: 6 for 8. The rows left stay empty.
  expect(cellsOf(page(chart('a')), 'a4-portrait', template)).toEqual([[0, 5, 8, 6]]);
  // They go to a block that can use them.
  expect(cellsOf(page(chart('a'), text), 'a4-portrait', template)).toEqual([
    [0, 5, 8, 6],
    [0, 11, 8, 4],
  ]);
  // Beside such a block, the bottoms stay aligned.
  expect(cellsOf(page(chart('a', 0, 'hero'), figure, kpi('d', 1)), 'a4-portrait', template)[0]).toEqual([
    0, 2, 7, 3,
  ]);
  // A narrow chart keeps its preferred height, and a chosen size wins.
  expect(cellsOf(page(chart('a', 0, 'side')), 'a4-portrait', template)).toEqual([[8, 5, 4, 4]]);
  const tall: Block = {
    ...chart('a'),
    placement: { mode: 'grid', slot: 'main', order: 0, span: { cols: 5, rows: 9 } },
  };
  expect(cellsOf(page(tall), 'a4-portrait', template)).toEqual([[0, 5, 5, 9]]);
  expect(cellsOf(page(tall, chart('b', 1)), 'a4-portrait', template)).toEqual([
    [0, 5, 5, 9],
    [5, 5, 3, 9],
  ]);
});

const around = [words('title', 0), kpi('figure'), words('sources', 0, 'footer')];
const shapes: FormatId[] = ['a4-portrait', 'a4-landscape', 'square', 'story'];
// `side` is empty: `main` has the 12 columns.
const modern = later({ preferred: preferredOf, slots: giving });
test('charts alone in a slot leave no hole that they could fill', () => {
  // The part of the height of the page that is blank at the bottom of `main`, in per cent.
  const holes = (count: number) =>
    shapes.map((format) => {
      const charts = Array.from({ length: count }, (_, i) => chart(`c-${i}`, i));
      const { grid, slots, rects } = layoutPage(
        page(...around, ...charts),
        modern,
        format,
        'standard',
        () => 0,
      );
      const bottom = Math.max(...charts.map(({ id }) => (rects[id]?.y ?? 0) + (rects[id]?.height ?? 0)));
      const main = rectOf(grid, slots.main);
      return Math.abs(Math.round((100 * (main.y + main.height - bottom)) / FORMATS[format].height));
    });
  expect([2, 3, 4, 5, 6].map(holes)).toEqual([2, 3, 4, 5, 6].map(() => [0, 0, 0, 0]));
});
test('only the rows of charts that the hole needs are cut', () => {
  const four = page(...around, ...[0, 1, 2, 3].map((i) => chart(`c-${i}`, i)));
  expect(cellsOf(four, 'a4-portrait', modern).slice(3)).toEqual([
    [0, 5, 6, 4],
    [6, 5, 6, 4],
    [0, 9, 12, 3],
    [0, 12, 12, 3],
  ]);
  // A size chosen by the author keeps its neighbour.
  const sized: Block = {
    ...chart('a'),
    placement: { mode: 'grid', slot: 'main', order: 0, span: { cols: 6, rows: 4 } },
  };
  expect(cellsOf(page(...around, sized, chart('b', 1)), 'a4-portrait', modern).slice(3)).toEqual([
    [0, 5, 6, 4],
    [6, 5, 6, 4],
  ]);
});
test('beside a block that stretches, a chart keeps its proportions if another row can take the rest', () => {
  const beside = [chart('a'), words('b', 1, 'main')];
  expect(cellsOf(page(...around, ...beside, words('c', 2, 'main')), 'a4-portrait', modern).slice(3)).toEqual([
    [0, 5, 6, 4],
    [6, 5, 6, 4],
    [0, 9, 12, 6],
  ]);
  // Nothing else can: no hole.
  expect(cellsOf(page(...around, ...beside), 'a4-portrait', modern).slice(3)).toEqual([
    [0, 5, 6, 10],
    [6, 5, 6, 10],
  ]);
});

test('too many blocks for the density is said, and all are placed', () => {
  const template = later({ maxBlocks: { airy: 4, standard: 6, dense: 8 } });
  const figures = (count: number) =>
    page(...Array.from({ length: count }, (_, i) => kpi(`k-${i}`, i, i < 4 ? 'hero' : 'main')));
  const run = (count: number, density: 'airy' | 'dense' | 'auto') =>
    layoutPage(figures(count), template, 'a4-portrait', density, () => 0);
  expect(run(9, 'dense')).toMatchObject({ crowded: true, unplaced: [] });
  expect(run(8, 'dense').crowded).toBe(false);
  // The density chosen counts, and the advice does not change it.
  expect(run(5, 'auto')).toMatchObject({ density: 'airy', crowded: true });
  expect(layout(figures(30)).crowded).toBe(false);
});

test('the title, the subtitle and the sources are not content that crowds a page', () => {
  const template = later({ maxBlocks: { airy: 1, standard: 1, dense: 1 } });
  const crowdedWith = (role: Extract<Block, { type: 'text' }>['role']) => {
    const text = { ...words('t', 0), role } as Block;
    return layoutPage(page(kpi('a'), text), template, 'a4-portrait', 'dense', () => 0).crowded;
  };
  expect(textRoleSchema.options.filter((role) => !crowdedWith(role))).toEqual([
    'title',
    'subtitle',
    'sources',
  ]);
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

test('without room for all, a drawing gets smaller before a text is cut', () => {
  const template = later({ even: true });
  const p = page(chart('c'), words('t', 1, 'main'));
  const { rects, overflowing } = layoutPage(p, template, 'a4-portrait', 'dense', ({ type }) =>
    type === 'text' ? 60 : 130,
  );
  expect(rects.t?.height).toBeCloseTo(60, 0);
  expect(overflowing).not.toContain('t');
});
