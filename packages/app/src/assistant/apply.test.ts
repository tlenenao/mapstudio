import {
  ACTION_NAMES,
  type Action,
  type Block,
  blocksOfSlot,
  type ChartKind,
  contextOf,
  type Definition,
  type Entity,
  edit,
  type Fact,
  type Indicator,
  MAP_ACTION_NAMES,
  neutralOptions,
  type Period,
  pageOf,
  parseDefinition,
  plainText,
  prepareCharts,
  SKINS,
  slotIdSchema,
  TEMPLATES,
  templateOf,
  type Zoning,
} from '@mapstudio/core';
import { HOSTILE } from '@mapstudio/core/testing';
import { REPAIRS } from '@mapstudio/data/testing';
import { beforeAll, describe, expect, it, test } from 'vitest';
import { draw } from '../blocks/advice.ts';
import { append, dataBlock, emptyText, insertData, refOf } from '../blocks/data-blocks.ts';
import { type ObjectKind, objectBlock } from '../blocks/objects.ts';
import { writeText } from '../blocks/rich-text.ts';
import { chooseInPanel, panelOffers } from '../blocks/testing.ts';
import type { DataBlock } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { blockOf } from '../editor/announce.ts';
import { moveBlock, removeBlocks, resizeBlock } from '../editor/placement.ts';
import { createEditorStore } from '../editor/store.ts';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { panel as say } from '../texts/assistant.ts';
import { texts } from '../texts.ts';
import {
  APPLIED,
  type Applied,
  applierOf,
  applyActions,
  type ListTools,
  type Refused,
  stableIds,
  type Tools,
} from './apply.ts';

beforeAll(() => prepareCharts(['bar']));

const DELAYS: Indicator = { ...REPAIRS, id: 'delays', version: 2, name: 'Délai moyen' };
const STOCK: Indicator = { ...REPAIRS, id: 'stock', name: 'Pièces en stock', date: null, entityFields: {} };
const PLAIN: Indicator = { ...STOCK, id: 'plain', name: 'Total', dimensions: [] };
// No longer offered: only the versions that were read know it.
const OLD: Indicator = { ...REPAIRS, id: 'old', name: 'Ancien' };
const indicators = [REPAIRS, DELAYS, STOCK, PLAIN];
const versions = new Map<string, VersionState>([
  ['old@1', { status: 'ready', indicator: OLD, retired: true, isRaised: false }],
]);
const ZONE_A: Entity = { level: 'zone', code: 'A' };

function toolsOf(changes: Partial<Tools> = {}): Tools {
  let count = 0;
  return {
    settings: { indicators, subjects: [], zonings: [], skins: [...SKINS], timeZone: 'UTC', thresholds: [] },
    entities: new Map([['e1', ZONE_A]]),
    facts: new Map(),
    page: 0,
    versions,
    newId: () => `new-${++count}`,
    settle: ({ definition }) => definition,
    ...changes,
  };
}
const listTools = (tools = toolsOf()): ListTools => ({ ...tools, idOf: stableIds(tools.newId) });
const at = <T extends Block>(block: T, slot: 'hero' | 'main' | 'side', order: number): T => ({
  ...block,
  placement: { mode: 'grid', slot, order, span: null },
});
const typed: Block = {
  ...dataBlock('chart', 'typed-1', REPAIRS),
  ...{ type: 'chart', kind: 'bar', title: 'Saisi' },
  options: neutralOptions(),
  data: { from: 'table', table: 'table-1', label: 0, value: 1, previous: null, with: [] },
} as Block;
const base = parseDefinition({
  ...definitionOf(
    textBlock('text-1', 'banner', 0),
    dataBlock('kpi', 'kpi-1', REPAIRS),
    at(dataBlock('chart', 'main-1', REPAIRS), 'main', 0),
    at(dataBlock('chart', 'main-2', DELAYS), 'main', 1),
    at(dataBlock('chart', 'stock-1', STOCK), 'side', 0),
    at(dataBlock('chart', 'old-1', OLD), 'side', 1),
    at(typed, 'main', 2),
    freeBlock('free-1', 10, 10),
  ),
  tables: [
    {
      ...{ id: 'table-1', name: 'Saisi', source: 'Atelier', date: '2026-01-15' },
      columns: [
        { name: 'Zone', kind: 'text' },
        { name: 'Valeur', kind: 'number' },
      ],
      rows: [['A', 1]],
    },
  ],
});
const edited = (definition: Definition, recipe: (draft: Definition) => void) => edit(definition, recipe).next;
const applied = (action: Action, definition = base, tools = toolsOf()): Applied => {
  const result = applierOf(action, definition, tools);
  if ('refused' in result) throw new Error(result.refused);
  return result;
};
const open = (definition = base) =>
  createEditorStore(definition, {
    now: () => '2026-01-15T09:00:00.000Z',
    newId: () => 'c',
    author: { kind: 'assistant' },
    onChange: () => {},
  });
const { fields, periods } = texts.blocks;
const ZONING = { id: 'zone', name: 'Zone', hasShapes: false, denominators: [] } as unknown as Zoning;
const panels = { indicators, versions, zonings: [ZONING] };
const panel =
  (id: string, ...choices: [string, unknown][]) =>
  (draft: Definition) => {
    for (const [label, value] of choices) chooseInPanel(draft, id, label, value, panels);
  };
// The forms are chosen on their pictures, by the same function.
const form = (id: string, kind: ChartKind) => (draft: Definition) => {
  const block = blockOf(draft, id);
  if (block?.type !== 'chart') throw new Error('no chart');
  const { data } = block;
  const known = indicators.find((one) => data.from === 'catalogue' && refOf(one) === data.request.indicator);
  draw(block, kind, known);
};
const changed = (block: DataBlock, recipe: (block: DataBlock) => void) => {
  recipe(block);
  return block;
};

type Case = [string, Action, (draft: Definition) => void];
const period = (period: Period): Action => ({ do: 'set-period', target: 'main-1', period });
const CASES: Case[] = [
  [
    'add-data, as the button does',
    { do: 'add-data', as: 'chart', indicator: 'delays@2', slot: null, kind: null },
    (draft) => insertData(draft, dataBlock('chart', 'new-1', DELAYS), 'new-2'),
  ],
  [
    'add-data, with a slot and a form',
    { do: 'add-data', as: 'chart', indicator: 'delays@2', slot: 'side', kind: 'line' },
    (draft) => {
      const block = changed(dataBlock('chart', 'new-1', DELAYS), (one) => {
        if (one.type === 'chart') one.kind = 'line';
      });
      insertData(draft, at(block, 'side', 0), 'new-2');
    },
  ],
  [
    'add-data, a key figure',
    { do: 'add-data', as: 'kpi', indicator: 'stock@1', slot: null, kind: null },
    (draft) => insertData(draft, dataBlock('kpi', 'new-1', STOCK), 'new-2'),
  ],
  ...(['title', 'subtitle', 'body'] as const).map(
    (role): Case => [
      `add-text, ${role}`,
      { do: 'add-text', role },
      (draft) => append(draft, emptyText(role, 'new-1')),
    ],
  ),
  [
    'write-text, as it is typed',
    { do: 'write-text', block: 'text-1', text: 'Les ateliers' },
    (draft) => {
      const block = blockOf(draft, 'text-1');
      if (block?.type === 'text')
        writeText(block.text, [{ kind: 'body', align: 'left', runs: [{ text: 'Les ateliers' }] }]);
    },
  ],
  [
    'remove',
    { do: 'remove', blocks: ['main-1', 'free-1'] },
    (draft) => removeBlocks(draft, ['main-1', 'free-1']),
  ],
  [
    'move',
    { do: 'move', block: 'main-1', slot: 'side', index: 1 },
    (draft) => moveBlock(draft, 'main-1', 'side', 1),
  ],
  [
    'resize',
    { do: 'resize', block: 'main-1', cols: 4, rows: 3 },
    (draft) => resizeBlock(draft, 'main-1', { cols: 4, rows: 3 }),
  ],
  [
    'set-indicator',
    { do: 'set-indicator', block: 'main-1', indicator: 'delays@2' },
    panel('main-1', [fields.indicator, 'delays@2']),
  ],
  [
    'set-indicator, of a key figure',
    { do: 'set-indicator', block: 'kpi-1', indicator: 'plain@1' },
    panel('kpi-1', [fields.indicator, 'plain@1']),
  ],
  ['set-chart', { do: 'set-chart', block: 'main-1', kind: 'line' }, form('main-1', 'line')],
  [
    'set-chart, of a typed table',
    { do: 'set-chart', block: 'typed-1', kind: 'donut' },
    form('typed-1', 'donut'),
  ],
  [
    'set-grouping, by a dimension',
    { do: 'set-grouping', block: 'main-1', by: { kind: 'dimension', dimension: 'outcome', limit: 5 } },
    panel('main-1', [fields.groupBy, 'dimension outcome'], [fields.limit, 5]),
  ],
  [
    'set-grouping, by time',
    { do: 'set-grouping', block: 'main-1', by: { kind: 'time', unit: 'quarter' } },
    panel('main-1', [fields.groupBy, 'time quarter']),
  ],
  [
    'set-compare',
    { do: 'set-compare', block: 'kpi-1', compare: 'previous-year' },
    panel('kpi-1', [fields.compare, 'previous-year']),
  ],
  [
    'set-compare, of an indicator that is no longer offered',
    { do: 'set-compare', block: 'old-1', compare: 'previous-period' },
    panel('old-1', [fields.compare, 'previous-period']),
  ],
  [
    'set-period, the last quarter',
    period({ kind: 'last-complete', unit: 'quarter' }),
    panel('main-1', [fields.period, 'quarter']),
  ],
  [
    'set-period, a year',
    period({ kind: 'year', year: 2024 }),
    panel('main-1', [fields.period, 'one-year'], [fields.year, 2024]),
  ],
  [
    'set-period, months',
    period({ kind: 'last-months', count: 6 }),
    panel('main-1', [fields.period, 'last-months'], [fields.months, 6]),
  ],
  [
    'set-period, two days',
    period({ kind: 'between', from: '2024-03-01', to: '2024-05-31' }),
    panel('main-1', [fields.period, 'between'], ['Between', { from: '2024-03-01', to: '2024-05-31' }]),
  ],
  [
    'set-entity',
    { do: 'set-entity', target: 'main-1', entity: 'e1' },
    panel('main-1', ['EntityFields', ZONE_A]),
  ],
  [
    'set-entity, none',
    { do: 'set-entity', target: 'kpi-1', entity: null },
    panel('kpi-1', ['EntityFields', null]),
  ],
];

describe('an action does what the panel, the button or the keyboard does', () => {
  test.each(CASES)('%s', (_, action, byHand) => {
    const { recipe, label } = applied(action);
    const byAssistant = edited(base, recipe);
    expect(byAssistant).toEqual(edited(base, byHand));
    expect(byAssistant).not.toEqual(base);
    expect(parseDefinition(byAssistant)).toEqual(byAssistant);
    const store = open();
    store.getState().change(label, recipe);
    expect(store.getState().history.definition).toEqual(byAssistant);
    store.getState().undo();
    expect(store.getState().history.definition).toEqual(base);
  });
  it('covers every action that is applied', () => {
    const ofPage = ['create', 'set-template', 'set-density', 'set-theme', 'set-format'];
    const tested = new Set([...CASES.map(([, action]) => action.do), ...ofPage]);
    // Those of the maps have their own tests.
    const ofMaps: readonly string[] = MAP_ACTION_NAMES;
    const others = ACTION_NAMES.filter((name) => !ofMaps.includes(name)).sort();
    expect([...tested].sort()).toEqual(others);
    expect([...APPLIED].sort()).toEqual([...ACTION_NAMES].sort());
    const grey: Action = { do: 'print-in-grey', block: 'main-1' };
    expect(applierOf(grey, base, toolsOf())).toEqual({ refused: 'impossible' });
  });
  it('changes nothing by itself, and names the blocks that it touches', () => {
    const before = structuredClone(base);
    const blocks = CASES.map(([, action]) => applied(action).blocks);
    expect(base).toEqual(before);
    expect(blocks[0]).toEqual(['new-1']);
    expect(applied({ do: 'remove', blocks: ['main-1', 'free-1', 'main-1'] }).blocks).toEqual([
      'main-1',
      'free-1',
    ]);
  });
});

describe('a table of the catalogue', () => {
  const table = definitionOf(dataBlock('table', 'rows-1', REPAIRS));
  it('has the same settings as a chart, but no form', () => {
    const actions: Action[] = [
      { do: 'set-grouping', block: 'rows-1', by: { kind: 'time', unit: 'month' } },
      { do: 'set-compare', block: 'rows-1', compare: 'previous-year' },
    ];
    const { applied: change, refused } = applyActions(actions, table, listTools());
    expect(refused).toEqual([]);
    expect(edited(table, change?.recipe ?? (() => {}))).toEqual(
      edited(table, panel('rows-1', [fields.groupBy, 'time month'], [fields.compare, 'previous-year'])),
    );
    expect(applierOf({ do: 'set-chart', block: 'rows-1', kind: 'line' }, table, toolsOf())).toEqual({
      refused: 'impossible',
    });
  });
});
describe('new data in the slot that is asked for', () => {
  const REFS = ['grid@1', ...TEMPLATES.map(({ ref }) => ref)];
  const bare = parseDefinition(definitionOf(textBlock('text-1', 'banner', 0)));
  test.each(REFS)('%s: every slot, first and after others', (ref) => {
    expect(templateOf(ref)).not.toBeNull();
    for (const from of [bare, base])
      for (const as of ['kpi', 'chart'] as const)
        for (const slot of slotIdSchema.options) {
          const page = parseDefinition({ ...from, template: { ...from.template, ref } });
          const action: Action = { do: 'add-data', as, indicator: 'delays@2', slot, kind: null };
          const next = edited(page, applied(action, page).recipe);
          const there = blocksOfSlot(pageOf(next), slot).filter(
            (block) => !(block.type === 'text' && block.role === 'sources'),
          );
          expect(there.at(-1)?.id, `${as} in ${slot}`).toBe('new-1');
          // Each slot still counts from 0, without a gap.
          for (const one of slotIdSchema.options) {
            const orders = blocksOfSlot(pageOf(next), one).map(({ placement }) => placement.order);
            expect(orders).toEqual(orders.map((_, i) => i));
          }
        }
  });
  test.each(REFS)('%s: without one, where the button puts it', (ref) => {
    const page = parseDefinition({ ...base, template: { ...base.template, ref } });
    const action: Action = { do: 'add-data', as: 'chart', indicator: 'delays@2', slot: null, kind: null };
    expect(edited(page, applied(action, page).recipe)).toEqual(
      edited(page, (draft) => insertData(draft, dataBlock('chart', 'new-1', DELAYS), 'new-2')),
    );
  });
});

describe('limits', () => {
  it('brings the sources with the first data, and leaves them after the last', () => {
    const add: Action = { do: 'add-data', as: 'kpi', indicator: 'repairs@1', slot: null, kind: null };
    const one = edited(definitionOf(), applied(add, definitionOf()).recipe);
    expect(pageOf(one).blocks).toMatchObject([{ id: 'new-1' }, { id: 'new-2', role: 'sources' }]);
    const none = edited(one, applied({ do: 'remove', blocks: ['new-1'] }, one).recipe);
    expect(pageOf(none).blocks).toMatchObject([{ id: 'new-2', role: 'sources' }]);
  });
  it('moves to the end when the rank is too high', () => {
    const next = edited(base, applied({ do: 'move', block: 'main-1', slot: 'side', index: 50 }).recipe);
    expect(blockOf(next, 'main-1')?.placement).toMatchObject({ slot: 'side', order: 2 });
  });
  it('cuts a size to the slot, and says the size that is obtained', () => {
    const { recipe, label } = applied({ do: 'resize', block: 'stock-1', cols: 12, rows: 24 });
    const { placement } = blockOf(edited(base, recipe), 'stock-1') as Block;
    const span = placement.mode === 'grid' ? placement.span : null;
    expect(span?.cols).toBe(4);
    expect(span?.rows).toBeLessThan(24);
    expect(label).toBe(`Redimensionner « Pièces en stock » : 4 colonnes sur ${span?.rows} rangées`);
  });
  it('compares no more an indicator without a date', () => {
    const compared = edited(
      base,
      applied({ do: 'set-compare', block: 'main-1', compare: 'previous-year' }).recipe,
    );
    const next = edited(
      compared,
      applied({ do: 'set-indicator', block: 'main-1', indicator: 'stock@1' }, compared).recipe,
    );
    expect(blockOf(next, 'main-1')).toMatchObject({ data: { request: { compare: 'none' } } });
  });
  it('says that the filter goes with the indicator', () => {
    const action = { do: 'set-indicator', block: 'main-1', indicator: 'plain@1' } as const;
    const filtered = edited(base, (draft) => {
      const block = blockOf(draft, 'main-1');
      if (block?.type === 'chart' && block.data.from === 'catalogue')
        block.data.request.filter = {
          match: 'all',
          groups: [{ match: 'all', conditions: [{ op: 'empty', dimension: 'outcome' }] }],
        };
    });
    expect(applied(action, filtered).label).toMatch(/, sans son filtre$/);
    expect(applied(action, base).label).not.toMatch(/filtre/);
  });
  it('drops the second grouping that another indicator cannot have, as the panel does', () => {
    const split = edited(base, (draft) => {
      const block = blockOf(draft, 'main-1');
      if (block?.type === 'chart' && block.data.from === 'catalogue')
        block.data.request.splitBy = { kind: 'dimension', dimension: 'outcome', limit: 3 };
    });
    const { recipe } = applied({ do: 'set-indicator', block: 'main-1', indicator: 'plain@1' }, split);
    const next = edited(split, recipe);
    expect(next).toEqual(edited(split, panel('main-1', [fields.indicator, 'plain@1'])));
    expect(blockOf(next, 'main-1')).toMatchObject({
      data: { request: { groupBy: { kind: 'none' }, splitBy: null } },
    });
  });
});

const impossible: Refused = { refused: 'impossible' };
const gone: Refused = { refused: 'gone' };
describe('an action that is refused', () => {
  test.each<[string, Action]>([
    ['a block placed freely, moved', { do: 'move', block: 'free-1', slot: 'main', index: 0 }],
    ['a block placed freely, resized', { do: 'resize', block: 'free-1', cols: 2, rows: 2 }],
    [
      'the period of a typed table',
      { do: 'set-period', target: 'typed-1', period: { kind: 'year', year: 2024 } },
    ],
    ['the indicator of a typed table', { do: 'set-indicator', block: 'typed-1', indicator: 'delays@2' }],
    ['the indicator of a text', { do: 'set-indicator', block: 'text-1', indicator: 'delays@2' }],
    ['an unknown indicator', { do: 'set-indicator', block: 'main-1', indicator: 'nothing@1' }],
    ['an indicator that is no longer offered', { do: 'set-indicator', block: 'main-1', indicator: 'old@1' }],
    [
      'new data of an unknown indicator',
      { do: 'add-data', as: 'kpi', indicator: 'nothing@1', slot: null, kind: null },
    ],
    ['the form of a key figure', { do: 'set-chart', block: 'kpi-1', kind: 'line' }],
    ['a form whose file is not there', { do: 'set-chart', block: 'main-1', kind: 'pyramid' }],
    [
      'new data in such a form',
      { do: 'add-data', as: 'chart', indicator: 'delays@2', slot: null, kind: 'pyramid' },
    ],
    [
      'the groups of a key figure',
      { do: 'set-grouping', block: 'kpi-1', by: { kind: 'time', unit: 'month' } },
    ],
    [
      'the months of an indicator without a date',
      { do: 'set-grouping', block: 'stock-1', by: { kind: 'time', unit: 'month' } },
    ],
    [
      'a dimension of another indicator',
      { do: 'set-grouping', block: 'main-1', by: { kind: 'dimension', dimension: 'shelf', limit: 5 } },
    ],
    [
      'the comparison of an indicator without a date',
      { do: 'set-compare', block: 'stock-1', compare: 'previous-year' },
    ],
    [
      'the period of an indicator without a date',
      { do: 'set-period', target: 'stock-1', period: { kind: 'year', year: 2024 } },
    ],
    ['an unknown entity', { do: 'set-entity', target: 'main-1', entity: 'e9' }],
    ['an entity that the indicator does not know', { do: 'set-entity', target: 'stock-1', entity: 'e1' }],
    ['an unknown entity, for the page', { do: 'set-entity', target: 'page', entity: 'e9' }],
    ['an unknown template', { do: 'set-template', template: 'nothing@1' }],
    ['an unknown skin', { do: 'set-theme', theme: 'nothing@1' }],
  ])('%s', (_, action) => {
    expect(applierOf(action, base, toolsOf())).toEqual(impossible);
    // Nor with others.
    expect(applyActions([action], base, listTools())).toEqual({
      applied: null,
      refused: [{ index: 0, ...impossible }],
    });
  });
  it('is one that the panel does not offer', () => {
    const offers = (id: string, label: string, value: string) => panelOffers(base, id, label, value, panels);
    expect(offers('main-1', fields.groupBy, 'time month')).toBe(true);
    expect(offers('kpi-1', fields.groupBy, 'time month')).toBe(false);
    expect(offers('stock-1', fields.groupBy, 'time month')).toBe(false);
    expect(offers('main-1', fields.groupBy, 'dimension shelf')).toBe(false);
    expect(offers('stock-1', fields.compare, 'previous-year')).toBe(false);
    expect(offers('stock-1', fields.period, 'one-year')).toBe(false);
    expect(offers('typed-1', fields.period, 'one-year')).toBe(false);
    expect(offers('typed-1', fields.indicator, 'delays@2')).toBe(false);
    expect(offers('main-1', fields.indicator, 'old@1')).toBe(false);
    expect(Object.keys(periods)).toContain('one-year');
  });
  test.each<[string, Action]>([
    ['the same form', { do: 'set-chart', block: 'main-1', kind: 'bar' }],
    ['the same indicator', { do: 'set-indicator', block: 'main-1', indicator: 'repairs@1' }],
    [
      'the same groups',
      { do: 'set-grouping', block: 'main-1', by: { kind: 'dimension', dimension: 'zone', limit: 10 } },
    ],
    ['no comparison, twice', { do: 'set-compare', block: 'main-1', compare: 'none' }],
    ['the same place', { do: 'move', block: 'main-1', slot: 'main', index: 0 }],
  ])('would change nothing: %s', (_, action) => {
    expect(applierOf(action, base, toolsOf())).toEqual(impossible);
  });
  it('would change nothing, once done', () => {
    const again: Action[] = [
      { do: 'resize', block: 'main-1', cols: 4, rows: 3 },
      { do: 'set-period', target: 'main-1', period: { kind: 'year', year: 2024 } },
      { do: 'set-entity', target: 'main-1', entity: 'e1' },
    ];
    for (const action of again) {
      const once = edited(base, applied(action).recipe);
      expect(applierOf(action, once, toolsOf())).toEqual(impossible);
    }
  });
  it('names a block that went away', () => {
    const later = edited(base, (draft) => removeBlocks(draft, ['main-1']));
    for (const [, action] of CASES) {
      const names = JSON.stringify(action).includes('"main-1"');
      expect('refused' in applierOf(action, later, toolsOf())).toBe(names);
      if (names) expect(applierOf(action, later, toolsOf())).toEqual(gone);
    }
  });
  it('would break a limit of the definition', () => {
    const full = definitionOf(...Array.from({ length: 200 }, (_, i) => textBlock(`t-${i}`, 'main', i)));
    expect(applierOf({ do: 'add-text', role: 'body' }, full, toolsOf())).toEqual(impossible);
  });
});

describe('a pictogram, an image, a shape or a QR code', () => {
  const KINDS: ObjectKind[] = ['pictogram', 'image', 'shape', 'qr'];
  const objects = KINDS.map((kind) => ({
    ...objectBlock(kind, `${kind}-1`, { icon: 'house', url: 'https://atelier.example/bilan' }),
    alt: 'Une description',
  }));
  const page = edited(base, (draft) => void pageOf(draft).blocks.push(...objects));

  it.each(KINDS)('%s: is moved, sized and removed, and keeps the rest', (kind) => {
    const id = `${kind}-1`;
    const { placement: _, ...rest } = blockOf(page, id) as Block;
    const { recipe } = applied({ do: 'move', block: id, slot: 'side', index: 0 }, page);
    const moved = edited(page, recipe);
    expect(blockOf(moved, id)).toMatchObject({ ...rest, placement: { slot: 'side' } });
    const sized = applied({ do: 'resize', block: id, cols: 2, rows: 2 }, moved);
    expect(blockOf(edited(moved, sized.recipe), id)).toMatchObject(rest);
    expect(blockOf(edited(page, applied({ do: 'remove', blocks: [id] }, page).recipe), id)).toBeUndefined();
  });
  it.each(KINDS)('%s: has no data to set', (kind) => {
    const block = `${kind}-1`;
    const actions: Action[] = [
      { do: 'set-indicator', block, indicator: 'delays@2' },
      { do: 'set-chart', block, kind: 'bar' },
      { do: 'set-compare', block, compare: 'previous-year' },
    ];
    for (const action of actions)
      expect(applierOf(action, page, toolsOf())).toEqual({ refused: 'impossible' });
  });
  it('is untouched by the other actions', () => {
    // But for its rank, when a block takes a place before it.
    const held = (definition: Definition) =>
      objects.map(({ id }) => {
        const { placement, ...rest } = blockOf(definition, id) as Block;
        return { ...rest, slot: placement.mode === 'grid' && placement.slot };
      });
    for (const [, action] of CASES)
      expect(held(edited(page, applied(action, page).recipe))).toEqual(held(page));
  });
  it('tells the assistant its type and its slot, never what it holds', () => {
    const { context } = contextOf({
      ...{ definition: page, page: 0, selection: [], request: 'Range la page', can: APPLIED },
      settings: { subjects: [], indicators, skins: [] },
      ...{ entities: [], templates: [], kinds: [], facts: [] },
    });
    expect(context.blocks.map(({ type }) => type)).toEqual(expect.arrayContaining(KINDS));
    expect(JSON.stringify(context)).not.toMatch(/atelier\.example|Une description|house/);
  });
});

describe('several actions', () => {
  const actions: Action[] = [
    { do: 'set-chart', block: 'main-1', kind: 'line' },
    { do: 'remove', blocks: ['main-2'] },
    // Gone by the action before.
    { do: 'set-chart', block: 'main-2', kind: 'line' },
    { do: 'add-text', role: 'body' },
  ];
  const together = (list: readonly Action[], definition = base): Applied => {
    const { applied } = applyActions(list, definition, listTools());
    if (!applied) throw new Error('refused');
    return applied;
  };
  it('make a single step to undo', () => {
    const store = open();
    const change = together(actions, store.getState().history.definition);
    expect(change.label).toBe('3 changements de l’assistant');
    expect(change.blocks).toEqual(['main-1', 'main-2', 'new-1']);
    store.getState().change(change.label, change.recipe);
    const { history, undo } = store.getState();
    expect(history.past).toHaveLength(1);
    expect(blockOf(history.definition, 'main-1')).toMatchObject({ kind: 'line' });
    expect(blockOf(history.definition, 'main-2')).toBeUndefined();
    expect(blockOf(history.definition, 'new-1')).toMatchObject({ type: 'text' });
    undo();
    expect(store.getState().history.definition).toEqual(base);
  });
  it('give the same page as one after the other', () => {
    const tools = toolsOf();
    let page = base;
    for (const action of actions) {
      const one = applierOf(action, page, tools);
      if (!('refused' in one)) page = edited(page, one.recipe);
    }
    expect(edited(base, together(actions).recipe)).toEqual(page);
  });
  it('keep the label of the only one that is left', () => {
    expect(together(actions.slice(0, 1))).toMatchObject({
      label: 'Passer « Réparations » en courbe',
      blocks: ['main-1'],
    });
  });
  it('tell which ones are refused, and why, even when others are applied', () => {
    expect(applyActions(actions, base, listTools()).refused).toEqual([{ index: 2, ...gone }]);
  });
  it('tell each refusal when none is left, the first and the last with their own reason', () => {
    const later = edited(base, (draft) => removeBlocks(draft, ['main-1']));
    const both: Action[] = [
      { do: 'set-chart', block: 'main-1', kind: 'line' },
      { do: 'set-chart', block: 'kpi-1', kind: 'line' },
    ];
    expect(applyActions(both, later, listTools())).toEqual({
      applied: null,
      refused: [
        { index: 0, ...gone },
        { index: 1, ...impossible },
      ],
    });
    expect(applyActions(both.toReversed(), later, listTools()).refused).toEqual([
      { index: 0, ...impossible },
      { index: 1, ...gone },
    ]);
  });
  it('are all refused when the page would be too large with them', () => {
    // As many rows as fit: eight texts are over the 55,000 values.
    const rows = (count: number) =>
      Array.from({ length: count }, () => Array.from({ length: 20 }, () => null));
    const columns = Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, kind: 'text' as const }));
    const tableOf = (id: string, count: number) => ({
      ...{ id, name: id, source: 'Atelier', date: '2026-01-15', columns, rows: rows(count) },
    });
    const definitionWith = (last: number): Definition => ({
      ...definitionOf(textBlock('t', 'main', 0)),
      tables: [500, 500, 500, 500, 500, last].map((count, i) => tableOf(`table-${i}`, count)),
    });
    const fits = (definition: Definition) => {
      try {
        return !!parseDefinition(definition);
      } catch {
        return false;
      }
    };
    let last = 500;
    while (!fits(definitionWith(last))) last--;
    const full = definitionWith(last);
    const texts = Array.from({ length: 8 }, (): Action => ({ do: 'add-text', role: 'body' }));
    const { applied: change, refused } = applyActions(texts, full, listTools());
    expect(change).toBeNull();
    expect(refused).toEqual(texts.map((_, index) => ({ index, ...impossible })));
  });
});

describe('the page of the moment', () => {
  it('is the one that is changed, with what was done since', () => {
    const store = open();
    store.getState().change('écrire', (draft) => {
      const block = blockOf(draft, 'main-1');
      if (block?.type === 'chart') block.title = 'Écrit depuis';
    });
    const { history, change } = store.getState();
    const { label, recipe } = applied({ do: 'set-chart', block: 'main-1', kind: 'line' }, history.definition);
    change(label, recipe);
    expect(label).toBe('Passer « Écrit depuis » en courbe');
    const now = store.getState().history.definition;
    expect(blockOf(now, 'main-1')).toMatchObject({ title: 'Écrit depuis', kind: 'line' });
  });
  it('is not changed when the block went away before the recipe', () => {
    const named = CASES.filter(([, action]) => !action.do.startsWith('add-'));
    const empty = definitionOf(textBlock('other', 'main', 0));
    for (const [, action] of named) expect(edited(empty, applied(action).recipe)).toBe(empty);
  });
});

describe('labels', () => {
  const labelOf = (action: Action, definition = base) => applied(action, definition).label;
  it('are ours', () => {
    expect(CASES.map(([, action]) => labelOf(action))).toEqual([
      'Ajouter le graphique « Délai moyen »',
      'Ajouter le graphique « Délai moyen » en courbe',
      'Ajouter le chiffre clé « Pièces en stock »',
      'Ajouter un titre',
      'Ajouter un sous-titre',
      'Ajouter un texte',
      'Écrire le texte de « Texte text-1 »',
      'Supprimer 2 blocs',
      'Déplacer « Réparations » dans l’emplacement latéral',
      'Redimensionner « Réparations » : 4 colonnes sur 3 rangées',
      'Passer « Réparations » à l’indicateur « Délai moyen »',
      'Passer « Réparations » à l’indicateur « Total »',
      'Passer « Réparations » en courbe',
      'Passer « Saisi » en anneau',
      'Regrouper « Réparations » par « Issue », 5 groupes au plus',
      'Regrouper « Réparations » par trimestre',
      'Comparer « Réparations » à la même période, un an avant',
      'Comparer « Ancien » à la période précédente',
      'Période de « Réparations » : dernier trimestre complet',
      'Période de « Réparations » : année 2024',
      'Période de « Réparations » : 6 derniers mois',
      'Période de « Réparations » : du 1er mars 2024 au 31 mai 2024',
      'Changer l’entité de « Réparations »',
      'Ne plus limiter « Réparations » à une entité',
    ]);
    expect(labelOf({ do: 'remove', blocks: ['text-1'] })).toBe('Supprimer « Texte text-1 »');
    const compared = edited(
      base,
      applied({ do: 'set-compare', block: 'main-1', compare: 'previous-year' }).recipe,
    );
    expect(labelOf({ do: 'set-compare', block: 'main-1', compare: 'none' }, compared)).toBe(
      'Retirer la comparaison de « Réparations »',
    );
    expect(labelOf(period({ kind: 'last-months', count: 1 }))).toBe(
      'Période de « Réparations » : dernier mois',
    );
  });
  test.each(HOSTILE)('hold a hostile title as a text, cut: %j', (title) => {
    const hostile = edited(base, (draft) => {
      const block = blockOf(draft, 'main-1');
      if (block?.type === 'chart') block.title = title.slice(0, 200);
    });
    const label = labelOf({ do: 'set-chart', block: 'main-1', kind: 'line' }, hostile);
    expect(label).toMatch(/^Passer « .{1,41} » en courbe$/u);
    // They would turn the end of the sentence around.
    expect(label).not.toMatch(/\p{Cf}/u);
  });
  it.each(CASES)('fit in the history with the longest names: %s', (_, action) => {
    // Two units of a text for each sign, as the service counts them.
    const long = '🔧'.repeat(60);
    const renamed = indicators.map((one) => ({
      ...{ ...one, name: long },
      dimensions: one.dimensions.map((dimension) => ({ ...dimension, name: long })),
    }));
    const tools = toolsOf({ settings: { ...toolsOf().settings, indicators: renamed } });
    const { label } = applied(action, base, tools);
    expect(label.length).toBeLessThanOrEqual(200);
    expect(label.isWellFormed()).toBe(true);
  });
  it('hold no hidden sign, and call by its indicator a block that only has some', () => {
    const titled = (title: string) =>
      edited(base, (draft) => {
        const block = blockOf(draft, 'main-1');
        if (block?.type === 'chart') block.title = title;
      });
    const hidden = '\u200B\u2066 \u00AD\u202E';
    const line: Action = { do: 'set-chart', block: 'main-1', kind: 'line' };
    expect(labelOf(line, titled(hidden))).toBe('Passer « Réparations » en courbe');
    expect(labelOf(line, titled(`${hidden.repeat(12)}Pannes`))).toBe('Passer « Pannes » en courbe');
    const dirty: Indicator = { ...DELAYS, name: ' Délai\u202E \n\u200B  moyen ' };
    const tools = toolsOf({ settings: { ...toolsOf().settings, indicators: [REPAIRS, dirty] } });
    const toDirty: Action = { do: 'set-indicator', block: 'main-1', indicator: 'delays@2' };
    expect(applied(toDirty, base, tools).label).toBe('Passer « Réparations » à l’indicateur « Délai moyen »');
    expect(applied({ do: 'set-chart', block: 'main-2', kind: 'line' }, base, tools).label).toBe(
      'Passer « Délai moyen » en courbe',
    );
    const blank = edited(base, (draft) => {
      const block = blockOf(draft, 'text-1');
      if (block?.type === 'text') block.text = [{ kind: 'body', align: 'left', runs: [{ text: hidden }] }];
    });
    expect(labelOf({ do: 'remove', blocks: ['text-1'] }, blank)).toBe('Supprimer « texte »');
  });
});

describe('with several pages', () => {
  const pages = parseDefinition({
    ...base,
    pages: [
      base.pages[0],
      { id: 'page-2', grid: null, blocks: [at(dataBlock('chart', 'second-1', REPAIRS), 'main', 0)] },
      { id: 'page-3', grid: null, blocks: [textBlock('third-1', 'banner', 0)] },
    ],
  });
  const onSecond = toolsOf({ page: 1 });
  test.each<Action>([
    { do: 'add-data', as: 'chart', indicator: 'repairs@1', slot: 'main', kind: null },
    { do: 'add-text', role: 'body' },
    { do: 'remove', blocks: ['second-1'] },
    { do: 'set-chart', block: 'second-1', kind: 'line' },
  ])('%j: on the page shown, and the others stay', (action) => {
    const next = edited(pages, applied(action, pages, onSecond).recipe);
    expect(next.pages[1]).not.toEqual(pages.pages[1]);
    expect([next.pages[0], next.pages[2]]).toEqual([pages.pages[0], pages.pages[2]]);
  });
});

describe('a text of the page', () => {
  const change: Fact = {
    ...{ id: 'change:repairs@1', kind: 'change', indicator: 'repairs@1', word: 'up', sense: 'neutral' },
    ...{ subject: { name: 'Réparations', sentence: null }, provisional: false, score: 1 },
    values: {
      change: { kind: 'number', value: 12, unit: '%', decimals: 0 },
      compared: { kind: 'name', text: 'previous-period' },
    },
  };
  const tools = toolsOf({ facts: new Map([['f1', change]]) });
  const SHAPE = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  const write = (text: string, block = 'text-1'): Action => ({ do: 'write-text', block, text });
  const textIn = (definition: Definition, id: string) => {
    const block = blockOf(definition, id);
    if (block?.type !== 'text') throw new Error('no text');
    return { mode: block.mode, text: plainText(block.text) };
  };
  test('is written with its figures, once and for all', () => {
    const auto = edited(base, (draft) => {
      const block = blockOf(draft, 'text-1');
      if (block?.type === 'text') Object.assign(block, { role: 'title', mode: 'auto', text: [] });
    });
    const { recipe, notes, facts } = applied(write(SHAPE), auto, tools);
    const { mode, text } = textIn(edited(auto, recipe), 'text-1');
    expect(mode).toBe('locked');
    expect(text).toMatch(/^Réparations.*hausse de 12.%/);
    expect(notes).toEqual([say.lasting]);
    expect(facts).toEqual([change]);
  });
  test('only the facts that the text names: the same one of another turn is not one of them', () => {
    const later = {
      ...change,
      values: { ...change.values, change: { ...change.values.change, value: 3 } },
    } as Fact;
    const facts = new Map([
      ['f1', change],
      ['f1-2', later],
    ]);
    const text = SHAPE.replaceAll('f1.', 'f1-2.');
    expect(applied(write(text), base, toolsOf({ facts })).facts).toEqual([later]);
  });
  test('without a fact, nobody checked it', () => {
    const { recipe, notes, facts } = applied(write('Les ateliers'), base, tools);
    expect(textIn(edited(base, recipe), 'text-1').text).toBe('Les ateliers');
    expect(notes).toEqual([say.lasting, say.unproven]);
    expect(facts).toEqual([]);
  });
  test('a hostile name in a hole is written as a text', () => {
    for (const name of HOSTILE) {
      const facts = new Map([['f1', { ...change, subject: { name, sentence: null } }]]);
      const result = applierOf(write(SHAPE), base, toolsOf({ facts }));
      // One that has nothing to read gives no sentence.
      if ('refused' in result) continue;
      const next = edited(base, result.recipe);
      const block = blockOf(next, 'text-1');
      expect(block?.type === 'text' && block.text.length).toBe(1);
      expect(textIn(next, 'text-1').text.length).toBeLessThan(400);
      expect(parseDefinition(next)).toEqual(next);
    }
  });
  test('nothing for the sources, another block, or a fact that is not there', () => {
    const sources = edited(base, (draft) => {
      const block = blockOf(draft, 'text-1');
      if (block?.type === 'text') block.role = 'sources';
    });
    const impossible = { refused: 'impossible' };
    expect(applierOf(write('Les ateliers'), sources, tools)).toEqual(impossible);
    expect(applierOf(write('Les ateliers', 'main-1'), base, tools)).toEqual(impossible);
    expect(applierOf(write(SHAPE), base, toolsOf())).toEqual(impossible);
    expect(applierOf(write('Une part de 12 %'), base, tools)).toEqual(impossible);
  });
});
