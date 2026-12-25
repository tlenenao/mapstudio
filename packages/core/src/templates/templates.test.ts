import { expect, test } from 'vitest';
import { commit, createHistory, undo } from '../history/index.ts';
import { type Cells, gridOf, layoutPage, slotsOf, type Want } from '../layout/index.ts';
import {
  type Block,
  type Definition,
  densitySchema,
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
import { changeTemplate, slotFor, TEMPLATES, templateIn, templateOf } from './index.ts';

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
  const base = { id, mode: 'auto', alt: null, placement: { mode: 'grid', slot, order, span: null } } as const;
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

test.each(TEMPLATES)(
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
        const seen = new Set<string>();
        let count = 0;
        for (const { col, row, cols, rows } of Object.values<Cells>(slots)) {
          expect([col, cols].every(Number.isInteger), at).toBe(true);
          for (let c = col; c < col + cols; c++)
            for (let r = Math.round(20 * row); r < Math.round(20 * (row + rows)); r++) {
              seen.add(`${c} ${r}`);
              count++;
              expect(c >= 0 && c < 12 && r >= 0 && r < 20 * rowCount).toBe(true);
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

test.each(TEMPLATES)('$ref: all that it expects has a place in every format and density', (template) => {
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
test.each(TEMPLATES)('$ref: a text far too long covers nothing else', (template) => {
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
test.each(TEMPLATES)('$ref: each block of its own content goes to the slot that expects it', (template) => {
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
        placement: { mode: 'free', rect: { x: 1, y: 2, width: 30, height: 9 }, rotation: 0, z: 3 },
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
