import {
  type Action,
  type Definition,
  edit,
  type Indicator,
  pageOf,
  parseDefinition,
  prepareCharts,
  type Subject,
  TEMPLATES,
  variantsOf,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { beforeAll, describe, expect, it, test } from 'vitest';
import { dataBlock } from '../blocks/data-blocks.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import { type Applied, applierOf, applyActions, type Tools } from './apply.ts';

beforeAll(() => prepareCharts(['bar', 'line']));

const SUBJECT = { id: REPAIRS.subject, name: 'Réparations', icon: null } as Subject;
const STOCK: Indicator = { ...REPAIRS, id: 'stock', name: 'Pièces en stock', date: null };
const settings = {
  indicators: [REPAIRS, STOCK],
  subjects: [SUBJECT],
  zonings: [],
  skins: [],
  timeZone: 'UTC',
};
const ZONE_A = { level: 'zone', code: 'A' };
function toolsOf(changes: Partial<Tools> = {}): Tools {
  let count = 0;
  return {
    ...{ settings, entities: new Map([['e1', ZONE_A]]), facts: new Map() },
    newId: () => `new-${++count}`,
    ...changes,
  };
}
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
    const page = after({ do: 'set-theme', theme: 'editorial@1' });
    const next = after(create(), page);
    expect(unnamed(next)).toEqual(unnamed(variant.definition));
    expect(next.title).toEqual(variant.definition.title);
    expect(next.template).toEqual(variant.definition.template);
    expect(next.parameters).toEqual({ ...variant.definition.parameters, theme: 'editorial@1' });
    expect(parseDefinition(next)).toEqual(next);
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
      toolsOf(),
    );
    expect(refused).toEqual([{ index: 1, refused: 'gone' }]);
    expect(change?.blocks).toEqual(
      pageOf(edit(base, change?.recipe ?? (() => {})).next).blocks.map(({ id }) => id),
    );
  });
  it('takes the forms of the data that are there', () => {
    const settle: Tools['settle'] = ({ definition }) => ({
      ...definition,
      pages: [{ ...pageOf(definition), blocks: pageOf(definition).blocks.slice(0, 1) }],
    });
    expect(applied(create(), base, toolsOf({ settle })).blocks).toHaveLength(1);
  });
  test.each([
    ['an unknown subject', { ...create(), subject: 'nothing' }],
    ['an unknown entity', { ...create(), entity: 'e9' }],
  ])('is refused for %s', (_, action) => {
    expect(applierOf(action, base, toolsOf())).toEqual({ refused: 'impossible' });
  });
});

describe('the settings of the page', () => {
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
