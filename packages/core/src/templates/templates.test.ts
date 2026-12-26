import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { commit, createHistory, undo } from '../history/index.ts';
import { type Cells, gridOf, layoutPage, slotOrderOf, slotsOf, type Want } from '../layout/index.ts';
import {
  type Block,
  type Definition,
  densitySchema,
  FORMATS,
  type FormatId,
  formatIdSchema,
  neutralOptions,
  neutralRequest,
  newDefinition,
  type Page,
  pageOf,
  type SlotId,
  slotIdSchema,
} from '../schema/index.ts';
import { newMapBlock } from '../style/neutral.ts';
import {
  bodyOf,
  changeTemplate,
  DOSSIER_TEMPLATE,
  EVEN_GRID,
  MAP_TEMPLATES,
  slotFor,
  TEMPLATES,
  templateIn,
  templateOf,
  templatesFor,
} from './index.ts';

const ALL = [...TEMPLATES, ...MAP_TEMPLATES];
const of = (id: string) => {
  const template = templateOf(`${id}@1`);
  if (!template) throw new Error(id);
  return template;
};
const data = {
  from: 'catalogue',
  request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
} as const;
const block = (kind: Want['block'], id: string, slot: SlotId = 'main', order = 0): Block => {
  const base = {
    id,
    mode: 'auto',
    alt: null,
    group: null,
    placement: { mode: 'grid', slot, order, span: null },
  } as const;
  switch (kind) {
    case 'figure':
      return { ...base, type: 'kpi', label: null, kind: 'figure', target: null, data };
    case 'chart':
    case 'map': {
      const form = kind === 'map' ? 'schematic-map' : 'bar';
      return { ...base, type: 'chart', kind: form, title: null, options: neutralOptions(), data };
    }
    case 'table': {
      const decor = { bars: false, arrows: false, heat: false, sparkline: false };
      return { ...base, type: 'table', title: null, data, decor };
    }
    case 'image':
      return {
        ...base,
        type: 'image',
        asset: null,
        tone: 'original',
        crop: { x: 0, y: 0, width: 1, height: 1 },
      };
    case 'pictogram':
      return { ...base, type: 'pictogram', icon: 'home', tint: 'primary' };
    default:
      return { ...base, mode: 'locked', type: 'text', role: kind, text: [] };
  }
};
const definitionOf = (blocks: Block[], ref = 'grid@1', format: FormatId = 'a4-portrait'): Definition => {
  const definition = newDefinition('page-1', format);
  definition.template.ref = ref;
  pageOf(definition).blocks = blocks;
  return definition;
};
const info = (id: string) =>
  ({ id, at: '2026-01-15T09:00:00.000Z', author: { kind: 'person', name: '' }, label: 'x' }) as const;
const typical = (wants: readonly Want[]): Block[] =>
  wants.flatMap(({ block: kind, slot, count }, w) =>
    Array.from({ length: count }, (_, i) => block(kind, `${kind}-${w}-${i}`, slot, 10 * w + i)),
  );
const slotsIn = ({ blocks }: Page) =>
  Object.fromEntries(blocks.map(({ id, placement }) => [id, placement.mode === 'grid' && placement.slot]));

test('one template for each angle, by a name that never changes', () => {
  expect(TEMPLATES.map(({ ref, angle }) => [ref, angle])).toEqual([
    ['overview@1', 'overview'],
    ['change@1', 'change'],
    ['comparison@1', 'comparison'],
    ['portrait@1', 'portrait'],
    ['figure@1', 'figure'],
    ['ranking@1', 'ranking'],
    ['map@1', 'place'],
    ['report@1', 'reference'],
  ]);
  expect(templateOf('grid@1')?.name).toBe('Grille');
  expect(templateOf('overview@9')).toBeNull();
  expect(templateIn(definitionOf([], 'overview@9')).ref).toBe('grid@1');
});

test('version 1 never moves: the pages that use it stay as they are', () => {
  const placed = TEMPLATES.flatMap((template) =>
    formatIdSchema.options.flatMap((format) =>
      Array.from({ length: 32 }, (_, set) => {
        const isEmpty = (slot: SlotId) => !(set & (1 << slotIdSchema.options.indexOf(slot)));
        const page = pageOf(definitionOf(typical(template.wants).filter((_, i) => i % 5 !== set % 6)));
        const { rects } = layoutPage(page, template, format, 'auto', ({ type }) =>
          type === 'text' ? 14 : 0,
        );
        return [template.slots(format, isEmpty), template.order(format, isEmpty), rects];
      }),
    ),
  );
  expect(createHash('sha256').update(JSON.stringify(placed)).digest('hex')).toBe(
    'e7f5aabc3da0ce27a94d38f9b2f2d266b9506821ad9f17d32868e363aa7adce8',
  );
});

test('a new page has the even grid, a page of the first one keeps it', () => {
  expect(templateIn(newDefinition('page-1'))).toBe(EVEN_GRID);
  expect(templateIn(definitionOf([], 'grid@1')).even).toBe(false);
});

test('even grid: the blocks added one by one always reach both sides of the page', () => {
  const added: Block[] = [
    block('title', 'title', 'banner', 0),
    block('map', 'map', 'main', 0),
    block('figure', 'figure', 'hero', 0),
    block('chart', 'chart', 'main', 1),
    block('table', 'table', 'main', 2),
    block('takeaways', 'takeaways', 'side', 0),
    block('figure', 'second', 'hero', 1),
  ];
  for (const format of formatIdSchema.options)
    for (let count = 2; count <= added.length; count++) {
      const page = pageOf(definitionOf(added.slice(0, count)));
      const { rects, grid, unplaced } = layoutPage(page, EVEN_GRID, format, 'airy', () => 0);
      const all = Object.values(rects);
      const at = `${format}, ${count}`;
      expect(unplaced, at).toEqual([]);
      expect(Math.min(...all.map(({ x }) => x)), at).toBeCloseTo(grid.margin);
      expect(Math.max(...all.map(({ x, width }) => x + width)), at).toBeCloseTo(
        FORMATS[format].width - grid.margin,
      );
      expect(Math.max(...all.map(({ y, height }) => y + height)), at).toBeCloseTo(
        FORMATS[format].height - grid.margin,
      );
    }
});

test('even grid: a block that is added takes the place of no other', () => {
  const several = (kind: Want['block'], count: number, slot: SlotId) =>
    Array.from({ length: count }, (_, i) => block(kind, `${kind}-${i}`, slot, i));
  const first = [block('title', 'title', 'banner'), block('sources', 'sources', 'footer')];
  for (const format of formatIdSchema.options)
    for (const [figures, charts] of [
      [5, 1],
      [2, 20],
      [0, 20],
    ] as const) {
      const before = [...first, ...several('figure', figures, 'hero'), ...several('chart', charts, 'main')];
      const lost = (blocks: Block[]) =>
        layoutPage(pageOf(definitionOf(blocks)), EVEN_GRID, format, 'auto', () => 0).unplaced;
      const at = `${format}, ${figures} figures, ${charts} charts`;
      const was = lost(before);
      if (charts === 1) expect(was, at).toEqual([]);
      for (const slot of ['side', 'hero'] as const) {
        const kind = slot === 'side' ? 'takeaways' : 'figure';
        if (slot === 'hero' && figures > 4) continue;
        expect(lost([...before, block(kind, 'added', slot, 99)]), `${at}, ${kind}`).toEqual(was);
      }
    }
});

test('even grid: on a banner, the charts that would be too small have no place', () => {
  const charts = Array.from({ length: 9 }, (_, i) => block('chart', `chart-${i}`, 'main', i));
  const page = pageOf(definitionOf([block('title', 'title', 'banner'), ...charts]));
  const { rects, unplaced, grid } = layoutPage(page, EVEN_GRID, 'banner', 'auto', () => 0);
  expect(unplaced.length).toBeGreaterThan(0);
  expect(Object.keys(rects).length + unplaced.length).toBe(10);
  for (const [id, { height }] of Object.entries(rects))
    if (id !== 'title') expect(height).toBeGreaterThanOrEqual(2 * grid.cellHeight);
});

test('even grid: a size chosen by hand stays', () => {
  const sized = block('chart', 'sized', 'main', 0);
  sized.placement = { mode: 'grid', slot: 'main', order: 0, span: { cols: 5, rows: 3 } };
  const page = pageOf(definitionOf([sized, block('map', 'map', 'main', 1)]));
  const { rects, grid } = layoutPage(page, EVEN_GRID, 'a4-portrait', 'airy', () => 0);
  expect(rects.sized).toMatchObject({
    width: 5 * grid.cellWidth + 4 * grid.gutter,
    height: 3 * grid.cellHeight + 2 * grid.gutter,
  });
});

test.each([...ALL, EVEN_GRID])(
  '$ref: in every format, whatever is empty, the slots cover the grid once',
  (template) => {
    for (const format of formatIdSchema.options)
      for (let mask = 0; mask < 32; mask++) {
        const used = slotIdSchema.options.filter((_, i) => mask & (1 << i));
        const slots = slotsOf(
          pageOf(definitionOf(used.map((slot) => block('note', slot, slot)))),
          template,
          format,
        );
        const { rows: rowCount } = gridOf(format, 'standard');
        const at = `${format}, ${used.join(' ')}`;
        // By twentieths of a row: a slot may end within a cell, never within a column.
        const seen = new Set<number>();
        let count = 0;
        for (const { col, row, cols, rows } of Object.values<Cells>(slots)) {
          expect([col, cols].every(Number.isInteger), at).toBe(true);
          // Not at each cell: these are hundreds of thousands.
          expect(
            col >= 0 && col + cols <= 12 && row >= 0 && Math.round(20 * (row + rows)) <= 20 * rowCount,
            at,
          ).toBe(true);
          for (let c = col; c < col + cols; c++)
            for (let r = Math.round(20 * row); r < Math.round(20 * (row + rows)); r++) {
              seen.add(12 * r + c);
              count++;
            }
        }
        expect([seen.size, count], at).toEqual([240 * rowCount, 240 * rowCount]);
        // Nothing left for the empty ones, unless the page is blank.
        if (mask > 0)
          expect(
            slotIdSchema.options.filter((slot) => slots[slot].cols > 0),
            at,
          ).toEqual(used);
      }
  },
);

test.each(ALL)('$ref: all that it expects has a place in every format and density', (template) => {
  const page = pageOf(definitionOf(typical(template.wants)));
  for (const format of formatIdSchema.options)
    for (const density of densitySchema.options) {
      const { rects, unplaced } = layoutPage(page, template, format, density, () => 0);
      expect([Object.keys(rects).length, unplaced], `${format}, ${density}`).toEqual([
        page.blocks.length,
        [],
      ]);
    }
  expect(layoutPage(page, template, 'a4-portrait', 'dense', () => 0).crowded).toBe(false);
});
test.each([...ALL, EVEN_GRID])('$ref: a text far too long covers nothing else', (template) => {
  for (const format of formatIdSchema.options)
    for (const density of densitySchema.options) {
      const page = pageOf(definitionOf(typical(template.wants), template.ref, format));
      const { rects } = layoutPage(page, template, format, density, () => 5000);
      const all = Object.entries(rects);
      for (const [i, [a, one]] of all.entries())
        for (const [b, other] of all.slice(i + 1)) {
          const across = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x);
          const down = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
          expect(Math.min(across, down), `${format} ${density}: ${a}, ${b}`).toBeLessThan(0.01);
        }
    }
});
test.each(ALL)('$ref: each block of its own content goes to the slot that expects it', (template) => {
  const there: Block[] = [];
  for (const { block: kind, slot, count } of template.wants)
    for (let i = 0; i < count; i++) {
      const one = block(kind, `${kind}-${there.length}`);
      const found = slotFor(template, one, there);
      expect(found, kind).toBe(slot);
      there.push({ ...one, placement: { mode: 'grid', slot: found, order: there.length, span: null } });
    }
});

test('one figure stands out, the others go beside it, and what is not expected goes to the main slot', () => {
  const figures = [0, 1, 2, 3, 4].map((i) => block('figure', `f-${i}`, 'main', i));
  const definition = definitionOf([
    ...figures,
    block('table', 't', 'side'),
    block('title', 'title', 'main', 9),
  ]);
  changeTemplate(definition, 'overview@1');
  expect(slotsIn(pageOf(definition))).toEqual({
    ...{ 'f-0': 'hero', 'f-1': 'side', 'f-2': 'side', 'f-3': 'side', 'f-4': 'side' },
    ...{ t: 'main', title: 'banner' },
  });
});

test('from any template to any other, no block is lost, and one step goes back', () => {
  for (const from of TEMPLATES)
    for (const { ref } of [...TEMPLATES, templateIn(definitionOf([], 'gone@1'))]) {
      const free = {
        ...block('note', 'free'),
        placement: {
          mode: 'free',
          slot: null,
          density: null,
          rect: { x: 1, y: 2, width: 30, height: 9 },
          rotation: 0,
          z: 3,
        },
      } as Block;
      const start = definitionOf([...typical(from.wants), free], from.ref);
      const sized = pageOf(start).blocks[2] as Block;
      if (sized.placement.mode === 'grid') sized.placement.span = { cols: 3, rows: 1 };
      const saved = structuredClone(start);
      const { history } = commit(createHistory(start), info('c1'), (draft) => changeTemplate(draft, ref));
      const next = history.definition;
      const bare = ({ placement: _, ...rest }: Block) => rest;
      expect(pageOf(next).blocks.map(bare)).toEqual(pageOf(saved).blocks.map(bare));
      expect(pageOf(next).blocks.at(-1)).toEqual(free);
      if (from.ref !== ref) expect((pageOf(next).blocks[2] as Block).placement).toMatchObject({ span: null });
      if (from.ref !== ref) expect(undo(history, info('c2')).history.definition).toEqual(saved);
    }
});
test('every page takes the new template, and its larger text', () => {
  const [first, second] = [
    definitionOf([block('figure', 'f'), block('title', 't')]),
    definitionOf([block('figure', 'g'), block('title', 'u')]),
  ];
  const definition = { ...first, pages: [pageOf(first), { ...pageOf(second), id: 'page-2' }] };
  changeTemplate(definition, 'overview@1');
  expect(slotsIn(pageOf(definition, 1))).toEqual({ g: 'hero', u: 'banner' });
  const figure = definitionOf([], 'figure@1');
  const both = {
    ...figure,
    pages: [...figure.pages, { id: 'page-2', grid: null, blocks: [block('takeaways', 'w')] }],
  };
  const grid = gridOf('a4-portrait', 'standard');
  expect(bodyOf(both, 'w', grid)).toBeGreaterThan(grid.body);
});
test('out of the grid, a text keeps the size that its slot and its density gave it', () => {
  const definition = definitionOf([block('note', 'w')], 'figure@1');
  const at = { rect: { x: 0, y: 0, width: 50, height: 50 }, rotation: 0, z: 0 };
  const written = pageOf(definition).blocks[0] as Block;
  const [airy, dense] = [gridOf('a4-portrait', 'airy'), gridOf('a4-portrait', 'dense')];
  written.placement = { mode: 'free', ...at, slot: null, density: null };
  expect(bodyOf(definition, 'w', airy)).toBe(airy.body);
  written.placement = { mode: 'free', ...at, slot: 'main', density: 'dense' };
  expect(bodyOf(definition, 'w', airy)).toBe(1.5 * dense.body);
  // The one chosen for the whole page is for every text.
  definition.template.density = 'airy';
  expect(bodyOf(definition, 'w', airy)).toBe(1.5 * airy.body);
});
test('a page with a map is offered the templates made for it, and always the one that it has', () => {
  const refs = (definition: Definition) =>
    templatesFor(definition)
      .filter(({ pages }) => !pages)
      .map(({ ref }) => ref);
  const map = newMapBlock('m', { mode: 'grid', slot: 'main', order: 0, span: null });
  const first = TEMPLATES.map(({ ref }) => ref);
  expect(refs(definitionOf([]))).toEqual(first);
  expect(refs(definitionOf([], 'ranking@2'))).toEqual(
    first.map((ref) => (ref === 'ranking@1' ? 'ranking@2' : ref)),
  );
  const second = { ...definitionOf([], 'overview@1') };
  second.pages.push({ id: 'page-2', grid: null, blocks: [map] });
  expect(refs(second)).toEqual(refs(definitionOf([map], 'overview@1')));
  expect(refs(definitionOf([map], 'overview@1'))).toEqual([
    'overview@1',
    'change@1',
    'comparison@2',
    'portrait@1',
    'figure@1',
    'ranking@2',
    'map@1',
    'report@1',
  ]);
});
test('the template of several pages: offered on A4, or where it is already', () => {
  const isOffered = (ref: string, format: FormatId) =>
    templatesFor(definitionOf([], ref, format)).includes(DOSSIER_TEMPLATE);
  for (const format of formatIdSchema.options)
    expect(isOffered('grid@2', format), format).toBe(format.startsWith('a4'));
  expect(isOffered(DOSSIER_TEMPLATE.ref, 'banner')).toBe(true);
  expect(templateOf('dossier@1')).toBe(DOSSIER_TEMPLATE);
  expect(TEMPLATES).not.toContain(DOSSIER_TEMPLATE);
});
test('the template of several pages: every page of its own content fits, at every density', () => {
  // Read alone, a page says its period.
  for (const wants of DOSSIER_TEMPLATE.pages ?? [])
    expect(wants.filter(({ block }) => block === 'subtitle')).toHaveLength(1);
  for (const format of DOSSIER_TEMPLATE.formats ?? [])
    for (const wants of DOSSIER_TEMPLATE.pages ?? [])
      for (const density of densitySchema.options) {
        const page = pageOf(definitionOf(typical(wants), 'dossier@1', format));
        const { rects, unplaced } = layoutPage(page, DOSSIER_TEMPLATE, format, density, () => 0);
        expect([Object.keys(rects).length, unplaced]).toEqual([page.blocks.length, []]);
      }
});
test('the template of several pages: every page takes it, and none is lost with another one', () => {
  const start = definitionOf([], 'dossier@1');
  start.pages = (DOSSIER_TEMPLATE.pages ?? []).map((wants, i) => ({
    id: `page-${i + 1}`,
    grid: null,
    blocks: typical(wants).map((one) => ({ ...one, id: `${i}-${one.id}` })),
  }));
  start.pages.push({ id: 'page-4', grid: null, blocks: [block('note', 'last')] });
  const ids = ({ pages }: Definition) => pages.map(({ blocks }) => blocks.map(({ id }) => id).sort());
  const before = ids(start);
  for (const ref of ['overview@1', 'dossier@1', 'grid@2']) {
    changeTemplate(start, ref);
    expect(ids(start)).toEqual(before);
  }
});
test('the same template, or one that is gone, changes nothing', () => {
  const start = definitionOf(typical(of('map').wants), 'map@1');
  const saved = structuredClone(start);
  changeTemplate(start, 'map@1');
  changeTemplate(start, 'map@9');
  expect(start).toEqual(saved);
});
test('the format is a parameter like another: there and back, the definition is the same', () => {
  const page = definitionOf(typical(of('report').wants), 'report@1');
  const there = (format: FormatId) => layoutPage(pageOf(page), of('report'), format, 'auto', () => 0);
  const before = there('a4-portrait');
  there('banner');
  expect(there('a4-portrait')).toEqual(before);
});

test('an empty side leaves no blank band: the hero goes over the main slot', () => {
  const page = pageOf(
    definitionOf([block('title', 't', 'banner'), block('figure', 'f', 'hero'), block('chart', 'c')]),
  );
  for (const id of ['comparison', 'ranking']) {
    const { hero, main } = slotsOf(page, of(id), 'a4-portrait');
    expect([hero.cols, main.cols], id).toEqual([12, 12]);
  }
});

test('two charts of a chosen size, which do not fill their slot, both keep it', () => {
  for (const { ref } of TEMPLATES) {
    const sized = (id: string, order: number): Block => ({
      ...block('chart', id, 'main', order),
      placement: { mode: 'grid', slot: 'main', order, span: { cols: 12, rows: 3 } },
    });
    const { grid, rects } = layoutPage(
      pageOf(definitionOf([block('title', 't', 'banner'), sized('a', 0), sized('b', 1)])),
      of(ref.slice(0, -2)),
      'a4-portrait',
      'standard',
      () => 0,
    );
    const height = 3 * grid.cellHeight + 2 * grid.gutter;
    expect([rects.a?.height, rects.b?.height], ref).toEqual([height, height]);
  }
});

test('any page, in any template and format: a rectangle for each block, or its name, and never one over another', () => {
  // The same pages each time.
  let seed = 7;
  const random = (count: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * count);
  };
  const pick = <T>(all: readonly T[]): T => all[random(all.length)] as T;
  const kinds = [
    ...(['figure', 'chart', 'map', 'table', 'image', 'pictogram'] as const),
    ...(['title', 'subtitle', 'takeaways', 'note', 'sources'] as const),
  ];
  for (let n = 0; n < 400; n++) {
    const sized = pick([0, 3, 10]);
    const blocks = Array.from({ length: pick([1, 2, 3, 5, 9, 20, 45]) }, (_, i): Block => {
      const one = block(pick(kinds), `b${i}`);
      const span = random(10) < sized ? { cols: 1 + random(12), rows: 1 + random(9) } : null;
      return {
        ...one,
        placement: { mode: 'grid', slot: pick(slotIdSchema.options), order: i % 7, span },
      } as Block;
    });
    for (const template of TEMPLATES) {
      const [format, density] = [pick(formatIdSchema.options), pick(densitySchema.options)];
      const need = pick([0, 8, 40, 90]);
      const { grid, rects, unplaced, slots } = layoutPage(
        pageOf(definitionOf(blocks)),
        template,
        format,
        density,
        ({ type }, width) => (type === 'text' ? need + 300 / width : need),
      );
      const at = `page ${n}, ${template.ref}, ${format}, ${density}, ${need}`;
      expect([...Object.keys(rects), ...unplaced].toSorted(), at).toEqual(
        blocks.map(({ id }) => id).toSorted(),
      );
      const all = Object.entries(rects);
      for (const [id, { x, y, width, height }] of all) {
        const { placement, type } = blocks.find((one) => one.id === id) as Block;
        if (placement.mode !== 'grid') continue;
        const area = slots[placement.slot];
        const [left, top] = [
          area.col * (grid.cellWidth + grid.gutter),
          area.row * (grid.cellHeight + grid.gutter),
        ];
        expect(width, `${at}, ${id}`).toBeGreaterThan(1);
        // Texts that are one under the other are cut in the same way.
        const least = type === 'text' ? 0.1 : 0.99 * Math.min(need || Infinity, grid.cellHeight);
        expect(height, `${at}, ${id}`).toBeGreaterThan(least);
        expect(x - grid.margin, `${at}, ${id}`).toBeGreaterThan(left - 0.01);
        expect(y - grid.margin, `${at}, ${id}`).toBeGreaterThan(top - 0.01);
        const bottom = (area.row + area.rows) * (grid.cellHeight + grid.gutter) - grid.gutter;
        expect(y + height - grid.margin, `${at}, ${id}`).toBeLessThan(bottom + 0.01);
      }
      all.forEach(([id, a], i) => {
        for (const [other, b] of all.slice(i + 1)) {
          const isOver =
            Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.01 &&
            Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.01;
          expect(isOver, `${at}: ${id} and ${other}`).toBe(false);
        }
      });
    }
  }
}, 60_000);

test('the slots are read as they are on the page: down, then to the right', () => {
  const orders = ALL.flatMap((template) =>
    formatIdSchema.options.flatMap((format) =>
      // Every set of slots with a block.
      Array.from({ length: 32 }, (_, set) => {
        const used = slotIdSchema.options.filter((_, i) => set & (1 << i));
        const page = pageOf(definitionOf(used.map((slot) => block('chart', slot, slot))));
        const slots = slotsOf(page, template, format);
        const order = slotOrderOf(page, template, format);
        const at = `${template.ref}, ${format}, ${used}`;
        expect(order.toSorted(), at).toEqual(slotIdSchema.options.toSorted());
        const shown = order.map((slot) => slots[slot]).filter(({ rows }) => rows > 0);
        shown.forEach((a, i) => {
          for (const b of shown.slice(i + 1)) {
            const isUnder =
              a.row >= b.row + b.rows - 0.001 && a.col < b.col + b.cols && b.col < a.col + a.cols;
            const isRight = a.col >= b.col + b.cols && a.row < b.row + b.rows && b.row < a.row + a.rows;
            expect(isUnder || isRight, at).toBe(false);
          }
        });
        return order;
      }),
    ),
  );
  expect(orders).toHaveLength(ALL.length * formatIdSchema.options.length * 32);
  // The figures of a place are over its chart.
  const { order } = of('portrait');
  expect(order('a4-portrait').indexOf('hero')).toBeLessThan(order('a4-portrait').indexOf('main'));
});
