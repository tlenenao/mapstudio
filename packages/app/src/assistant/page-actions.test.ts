import {
  type Action,
  type Definition,
  edit,
  type Indicator,
  pageOf,
  parseDefinition,
  prepareCharts,
  SKINS,
  type Subject,
  slotsOf,
  TEMPLATES,
  templateIn,
  variantsOf,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { beforeAll, describe, expect, it, test } from 'vitest';
import { dataBlock } from '../blocks/data-blocks.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import { type Applied, applierOf, applyActions, type ListTools, stableIds, type Tools } from './apply.ts';

beforeAll(() => prepareCharts(['bar', 'line']));

const SUBJECT = { id: REPAIRS.subject, name: 'Réparations', icon: null } as Subject;
const STOCK: Indicator = { ...REPAIRS, id: 'stock', name: 'Pièces en stock', date: null };
const settings = {
  indicators: [REPAIRS, STOCK],
  subjects: [SUBJECT],
  zonings: [],
  skins: [...SKINS],
  timeZone: 'UTC',
  thresholds: [],
};
const ZONE_A = { level: 'zone', code: 'A' };
function toolsOf(changes: Partial<Tools> = {}): Tools {
  let count = 0;
  return {
    ...{ settings, entities: new Map([['e1', ZONE_A]]), facts: new Map(), page: 0 },
    newId: () => `new-${++count}`,
    settle: ({ definition }) => definition,
    ...changes,
  };
}
const listTools = (tools = toolsOf()): ListTools => ({ ...tools, idOf: stableIds(tools.newId) });
const FIXED = dataBlock('chart', 'fixed-1', REPAIRS);
if (FIXED.data.from === 'catalogue') {
  FIXED.data.request.period = { kind: 'year', year: 2020 };
  FIXED.data.request.entity = null;
}
const base = parseDefinition({
  ...definitionOf(
    textBlock('text-1', 'banner', 0),
    dataBlock('chart', 'main-1', REPAIRS),
    dataBlock('kpi', 'stock-1', STOCK),
    FIXED,
  ),
  template: { ref: 'grid@1', density: 'airy' },
});
const applied = (action: Action, page = base, tools = toolsOf()): Applied => {
  const result = applierOf(action, page, tools);
  if ('refused' in result) throw new Error(result.refused);
  return result;
};
const after = (action: Action, page = base): Definition => edit(page, applied(action, page).recipe).next;

const YEAR = { kind: 'last-complete', unit: 'year' } as const;
const create = (angle: 'change' | 'place' | null = 'change'): Extract<Action, { do: 'create' }> => ({
  ...{ do: 'create', subject: SUBJECT.id, entity: null, period: YEAR, format: 'square', angle },
});
const choice = { subject: SUBJECT.id, entity: null, period: YEAR, format: 'square' } as const;
const variants = () => variantsOf(choice, { ...settings, templates: TEMPLATES });
const unnamed = (definition: Definition) => pageOf(definition).blocks.map((block) => ({ ...block, id: '' }));

describe('a whole page', () => {
  it('is the one that the first steps offer for the same choice, in the skin of this page', () => {
    const variant = variants().find(({ angle }) => angle === 'change');
    if (!variant) throw new Error('no such page');
    const themed = after({ do: 'set-theme', theme: 'editorial@1' });
    const page = { ...themed, pages: [{ ...pageOf(themed), id: 'kept' }] };
    const next = after(create(), page);
    expect(unnamed(next)).toEqual(unnamed(variant.definition));
    expect(next.title).toEqual(variant.definition.title);
    expect(next.template).toEqual(variant.definition.template);
    expect(next.parameters).toEqual({ ...variant.definition.parameters, theme: 'editorial@1' });
    expect(parseDefinition(next)).toEqual(next);
    // The same page for what follows it, such as the words of the assistant.
    expect(pageOf(next).id).toBe('kept');
  });
  it('says that the texts go, and the angle that is not possible', () => {
    expect(applied(create()).label).toBe(
      'Remplacer toute la page, textes compris, par « Réparations » : évolution',
    );
    expect(variants().map(({ angle }) => angle)).not.toContain('place');
    expect(applied(create('place')).label).toContain('« répartition par lieu » n’est pas possible');
    expect(unnamed(after(create('place')))).toEqual(unnamed(variants()[0]?.definition as Definition));
    expect(applied(create(null)).label).not.toContain('possible');
  });
  it('keeps no block of the page before, even of the same name', () => {
    const { applied: change, refused } = applyActions(
      [create(), { do: 'set-chart', block: 'main-1', kind: 'line' }],
      base,
      listTools(),
    );
    expect(refused).toEqual([{ index: 1, refused: 'gone' }]);
    expect(change?.blocks).toEqual(
      pageOf(edit(base, change?.recipe ?? (() => {})).next).blocks.map(({ id }) => id),
    );
  });
  it('keeps its blocks when the list is done again with another action, for the next turn', () => {
    const tools = listTools();
    const [first] = applyActions([create()], base, tools).applied?.blocks ?? [];
    const { applied: both, refused } = applyActions(
      [create(), { do: 'remove', blocks: [first as string] }],
      base,
      tools,
    );
    expect(refused).toEqual([]);
    const { blocks } = pageOf(edit(base, both?.recipe ?? (() => {})).next);
    expect(blocks.map(({ id }) => id)).not.toContain(first);
  });
  it('is said to take the place of the whole page, whatever comes with it', () => {
    const { label } = applied(create());
    const more: Action[] = [
      { do: 'add-text', role: 'body' },
      { do: 'set-format', format: 'banner' },
    ];
    const labelOf = (...list: Action[]) => applyActions(list, base, listTools()).applied?.label;
    expect(labelOf(create(), ...more)).toBe(`${label}, et 2 autres changements`);
    expect(labelOf(...more.slice(0, 1), create())).toBe(`${label}, et un autre changement`);
    expect(labelOf(...more)).toBe('2 changements de l’assistant');
  });
  it('takes the forms of the data that are there', () => {
    const settle: Tools['settle'] = ({ definition }) => ({
      ...definition,
      pages: [{ ...pageOf(definition), blocks: pageOf(definition).blocks.slice(0, 1) }],
    });
    expect(applied(create(), base, toolsOf({ settle })).blocks).toHaveLength(1);
    const wanted = (tools: Partial<Tools>) => applied(create(), base, toolsOf(tools));
    // Its wishes name the blocks that the page takes.
    wanted({
      settle: ({ definition, wants }) => {
        const ids = pageOf(definition).blocks.map(({ id }) => id);
        expect(Object.keys(wants).length).toBeGreaterThan(0);
        expect(ids).toEqual(expect.arrayContaining(Object.keys(wants)));
        return definition;
      },
    });
  });
  test.each([
    ['an unknown subject', { ...create(), subject: 'nothing' }],
    ['an unknown entity', { ...create(), entity: 'e9' }],
  ])('is refused for %s', (_, action) => {
    expect(applierOf(action, base, toolsOf())).toEqual({ refused: 'impossible' });
  });
});

describe('the settings of the page', () => {
  it('take a skin of the catalogue only, as the context offers them', () => {
    const none = toolsOf({ settings: { ...settings, skins: [] } });
    const action: Action = { do: 'set-theme', theme: 'editorial@1' };
    const plain = after({ do: 'set-theme', theme: `${SKINS.at(-1)?.id}@${SKINS.at(-1)?.version}` });
    expect(applierOf(action, plain, none)).toEqual({ refused: 'impossible' });
    expect(applied(action, plain).label).toBeTruthy();
  });
  it('come back to the same definition with the first format', () => {
    const banner = after({ do: 'set-format', format: 'banner' });
    expect(banner.parameters.format).toBe('banner');
    expect(pageOf(banner)).toEqual(pageOf(base));
    expect(after({ do: 'set-format', format: 'a4-portrait' }, banner)).toEqual(base);
  });
  it('change the period of the blocks that follow the page', () => {
    const action: Action = { do: 'set-period', target: 'page', period: { kind: 'year', year: 2024 } };
    expect(applied(action)).toMatchObject({ blocks: ['main-1'], label: 'Période de la page : année 2024' });
    const next = after(action);
    expect(next).toEqual({
      ...base,
      parameters: { ...base.parameters, period: { kind: 'year', year: 2024 } },
    });
  });
  it('change its entity, or take it away', () => {
    const limit: Action = { do: 'set-entity', target: 'page', entity: 'e1' };
    expect(applied(limit)).toMatchObject({
      blocks: ['main-1', 'stock-1'],
      label: 'Changer l’entité de la page',
    });
    const limited = after(limit);
    expect(limited.parameters.entity).toEqual(ZONE_A);
    expect(after({ do: 'set-entity', target: 'page', entity: null }, limited)).toEqual(base);
  });
  test.each<[Action, string, (page: Definition) => unknown, unknown]>([
    [
      { do: 'set-density', density: 'auto' },
      'Densité : Automatique',
      (page) => page.template.density,
      'auto',
    ],
    [
      { do: 'set-theme', theme: 'editorial@1' },
      'Habillage : Éditorial',
      (page) => page.parameters.theme,
      'editorial@1',
    ],
    [
      { do: 'set-template', template: TEMPLATES[0]?.ref as string },
      `Gabarit : ${TEMPLATES[0]?.name}`,
      (page) => page.template.ref,
      TEMPLATES[0]?.ref,
    ],
  ])('%j, as in the panel', (action, label, read, value) => {
    expect(applied(action).label).toBe(label);
    const next = after(action);
    expect(read(next)).toBe(value);
    expect(pageOf(next).blocks).toHaveLength(pageOf(base).blocks.length);
    // Already so.
    expect(applierOf(action, next, toolsOf())).toEqual({ refused: 'impossible' });
  });
});

describe('with several pages', () => {
  const pages = parseDefinition({
    ...base,
    pages: [
      base.pages[0],
      { id: 'page-2', grid: null, blocks: [dataBlock('chart', 'second-1', REPAIRS)] },
      { id: 'page-3', grid: null, blocks: [textBlock('third-1', 'banner', 0)] },
    ],
  });
  it('a whole page takes the place of the one shown: the title and the other pages stay', () => {
    const { recipe, blocks } = applied(create(), pages, toolsOf({ page: 1 }));
    const next = parseDefinition(edit(pages, recipe).next);
    expect(next.pages[1]?.id).toBe('page-2');
    expect(next.pages[1]?.blocks.map(({ id }) => id)).toEqual(blocks);
    expect(blocks).not.toContain('second-1');
    expect([next.pages[0], next.pages[2]]).toEqual([pages.pages[0], pages.pages[2]]);
    expect(next.title).toEqual(pages.title);
  });
  it('a whole page leaves what every page shares, and says so', () => {
    const asked = { ...create(), entity: 'e1', period: { kind: 'year', year: 2023 } } as const;
    const { label, recipe } = applied(asked, pages, toolsOf({ page: 1 }));
    expect(label).toBe(
      'Remplacer toute la page, textes compris, par « Réparations » : évolution, avec la période, l’entité et le format du document',
    );
    const next = edit(pages, recipe).next;
    expect(next).toEqual({ ...pages, pages: next.pages });
    // Its blocks are where the template of the document expects them.
    for (const { ref } of TEMPLATES) {
      const other = { ...pages, template: { ...pages.template, ref } };
      const moved = edit(other, applied(asked, other, toolsOf({ page: 1 })).recipe).next;
      expect(moved.template).toEqual(other.template);
      const slots = slotsOf(pageOf(moved, 1), templateIn(moved), moved.parameters.format);
      for (const { placement } of pageOf(moved, 1).blocks)
        expect(placement.mode === 'grid' && slots[placement.slot].rows, ref).toBeGreaterThan(0);
    }
  });
  it('a whole page about another subject says which, as the document keeps its own', () => {
    const titleOf = (subject: string) => {
      const other = { ...pages, parameters: { ...pages.parameters, subject } };
      const { next } = edit(other, applied(create(), other, toolsOf({ page: 1 })).recipe);
      return pageOf(next, 1).blocks.find((block) => block.type === 'text' && block.role === 'title');
    };
    expect(titleOf(SUBJECT.id)).toMatchObject({ mode: 'auto' });
    expect(titleOf('other')).toMatchObject({
      ...{ mode: 'locked', text: [{ runs: [{ text: 'Réparations' }] }] },
    });
  });
  it('the period names the blocks of every page that follow it', () => {
    const period = { kind: 'year', year: 2023 } as const;
    expect(applied({ do: 'set-period', target: 'page', period }, pages).blocks).toEqual([
      'main-1',
      'second-1',
    ]);
  });
});
