import { expect, test } from 'vitest';
import type { Angle, FactKind } from '../facts/index.ts';
import { blockSchema, chartKindSchema, styleTypeSchema, textRoleSchema } from '../schema/index.ts';
import { HOSTILE, sampleContext, sampleMapContext } from '../testing/index.ts';
import {
  ACTION_NAMES,
  type Action,
  type AssistContext,
  angleSchema,
  assistContextSchema,
  HUES,
  MAP_ACTION_NAMES,
  MAX_CONTEXT,
  replyJsonSchema,
  replySchemaFor,
} from './index.ts';

const year = { kind: 'year', year: 2025 } as const;
// One of each, with values that the sample context offers.
const ACTIONS: { [N in Action['do']]: Extract<Action, { do: N }> } = {
  create: {
    ...{ do: 'create', subject: 'repairs', entity: 'e1', period: year },
    ...{ format: 'a4-portrait', angle: 'change' },
  },
  'add-data': { do: 'add-data', as: 'chart', indicator: 'parts@1', slot: null, kind: 'bar' },
  'add-text': { do: 'add-text', role: 'body' },
  'write-text': { do: 'write-text', block: 'title-1', text: 'Les ateliers' },
  remove: { do: 'remove', blocks: ['main-1', 'side-1'] },
  move: { do: 'move', block: 'main-1', slot: 'side', index: 0 },
  resize: { do: 'resize', block: 'main-1', cols: 12, rows: 24 },
  'set-indicator': { do: 'set-indicator', block: 'kpi-1', indicator: 'wait-time@2' },
  'set-chart': { do: 'set-chart', block: 'main-1', kind: 'ranking' },
  'set-grouping': {
    ...{ do: 'set-grouping', block: 'main-1' },
    by: { kind: 'dimension', dimension: 'sector', limit: 5 },
  },
  'set-compare': { do: 'set-compare', block: 'main-1', compare: 'previous-year' },
  'set-period': { do: 'set-period', target: 'page', period: { kind: 'last-months', count: 12 } },
  'set-entity': { do: 'set-entity', target: 'main-1', entity: null },
  'set-template': { do: 'set-template', template: 'story@1' },
  'set-density': { do: 'set-density', density: 'dense' },
  'set-theme': { do: 'set-theme', theme: 'night@1' },
  'set-format': { do: 'set-format', format: 'square' },
  'set-style': { ...{ do: 'set-style', block: 'map-1', layer: 'l1' }, change: { set: 'classes', to: 5 } },
  'use-style': { do: 'use-style', block: 'map-1', layer: 'l1', style: 'zones@1' },
  'filter-layer': {
    ...{ do: 'filter-layer', block: 'map-1', layer: 'l1', field: 'kind' },
    test: { is: 'one-of', values: ['v1'] },
  },
  'set-basemap': { do: 'set-basemap', block: 'map-1', source: 'none', grey: null },
  'set-labels': { do: 'set-labels', block: 'map-1', layer: 'l1', field: 'kind' },
  'print-in-grey': { do: 'print-in-grey', block: 'map-1' },
};
const reply = (...actions: unknown[]) => ({ say: 'Voici.', result: { kind: 'act', actions, again: false } });
const accepts = (action: unknown, context: AssistContext = sampleContext()) =>
  replySchemaFor(context).safeParse(reply(action)).success;

test('the angles of the assistant are those of the facts', () => {
  const all: Record<Angle, true> = {
    ...{ overview: true, change: true, comparison: true, ranking: true },
    ...{ place: true, figure: true, portrait: true, reference: true },
  };
  expect([...angleSchema.options].sort()).toEqual(Object.keys(all).sort());
});
test('the sample context is a valid one, new each time', () => {
  expect(assistContextSchema.parse(sampleContext())).toEqual(sampleContext());
  expect(sampleContext()).not.toBe(sampleContext());
  expect(sampleContext({ can: [] }).can).toEqual([]);
});
test('there is one example of each action', () => {
  expect(Object.keys(ACTIONS)).toEqual([...ACTION_NAMES]);
});
test.each(Object.values(ACTIONS))('accepts $do with values that are offered', (action) => {
  expect(accepts(action, sampleMapContext())).toBe(true);
  expect(accepts({ ...action, url: 'x' }, sampleMapContext())).toBe(false);
});
test.each<[string, unknown]>([
  ['a block that is not there', { ...ACTIONS['set-chart'], block: 'main-9' }],
  ['an indicator that is not offered', { ...ACTIONS['set-indicator'], indicator: 'repairs@9' }],
  ['a chart that is not offered', { ...ACTIONS['set-chart'], kind: 'heatmap' }],
  ['an entity by its code', { ...ACTIONS['set-entity'], entity: '12345' }],
  ['a text for a chart', { ...ACTIONS['set-chart'], block: 'title-1' }],
  ['an action without a name', { block: 'main-1' }],
  ['more rows than a block may have', { ...ACTIONS.resize, rows: 25 }],
])('refuses %s', (_, action) => {
  expect(accepts(action)).toBe(false);
});
const style = (change: unknown) => ({ ...ACTIONS['set-style'], change });
const filter = (test: unknown) => ({ ...ACTIONS['filter-layer'], test });
test.each<[string, unknown]>([
  ['eight classes', style({ set: 'classes', to: 8 })],
  ['a type that the policy forbids', style({ set: 'type', to: 'heatmap' })],
  ['a field that no layer has', style({ set: 'field', to: 'gone' })],
  ['limits by hand', style({ set: 'method', to: 'manual' })],
  ['a colour', style({ set: 'palette', to: '#1f5a96' })],
  ['two changes at once', style({ set: 'classes', to: 5, method: 'quantile' })],
  ['a layer that is not there', { ...ACTIONS['set-style'], layer: 'l9' }],
  ['a block that is no map', { ...ACTIONS['print-in-grey'], block: 'main-1' }],
  ['a value that was not found', filter({ is: 'one-of', values: ["'); DROP"] })],
  ['a condition', filter({ is: 'where', where: '1=1' })],
  ['an expression', { ...ACTIONS['set-labels'], field: '$feature.kind' }],
])('of a map, refuses %s', (_, action) => {
  expect(accepts(action, sampleMapContext())).toBe(false);
});
test('without a value in the request, a filter has no list', () => {
  const layers = sampleMapContext().layers?.map((one) => ({ ...one, values: [] })) ?? [];
  const sent = JSON.stringify(replyJsonSchema(sampleMapContext({ layers })));
  expect(sent).not.toContain('one-of');
  expect(sent).toContain('between');
});
test('the largest rank, and the most blocks removed at once', () => {
  expect(accepts({ ...ACTIONS.move, index: 50 })).toBe(true);
  expect(accepts({ ...ACTIONS.move, index: 51 })).toBe(false);
  expect(accepts({ ...ACTIONS.remove, blocks: Array(8).fill('main-1') })).toBe(true);
  expect(accepts({ ...ACTIONS.remove, blocks: Array(9).fill('main-1') })).toBe(false);
});
test('a question or an answer, without any action', () => {
  const schema = replySchemaFor(sampleContext({ can: [] }));
  const ask = { kind: 'ask', question: 'Quel graphique ?', choices: ['Les barres', 'La courbe'] };
  expect(schema.safeParse({ say: 'Un détail.', result: ask }).success).toBe(true);
  expect(schema.safeParse({ say: 'Oui.', result: { kind: 'answer' } }).success).toBe(true);
  expect(schema.safeParse(reply(ACTIONS['add-text'])).success).toBe(false);
});
test('the JSON Schema is an object at its root', () => {
  expect(replyJsonSchema(sampleContext())).toMatchObject({ type: 'object', required: ['say', 'result'] });
});

type Schema = { [key: string]: unknown };
// Every schema inside another, itself first: not the names of the properties.
const schemasIn = (schema: Schema): Schema[] => {
  const inside = [
    ...Object.values((schema.properties ?? {}) as Schema),
    ...((schema.anyOf ?? []) as Schema[]),
    ...(schema.items ? [schema.items] : []),
  ] as Schema[];
  return [schema, ...inside.flatMap(schemasIn)];
};
const depthOf = (schema: Schema): number => {
  const { properties, anyOf, items } = schema as { properties?: Schema; anyOf?: Schema[]; items?: Schema };
  const inside = [
    ...Object.values(properties ?? {}),
    ...(anyOf ?? []),
    ...(items ? [items] : []),
  ] as Schema[];
  return Math.max(0, ...inside.map(depthOf)) + (properties || items ? 1 : 0);
};
const range = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
// 40 indicators and 60 blocks, all charts. `id`: how a block is named.
const largePage = (id: (i: number) => string, dimensions: (i: number) => string[]) => {
  const { blocks } = sampleContext();
  const named = (key: string) => ({ key, name: 'x' });
  return sampleContext({
    blocks: range(60, (i) => ({ ...(blocks[2] as (typeof blocks)[number]), id: id(i) })),
    offer: {
      subjects: range(50, (i) => named(`subject-${i}`)),
      indicators: range(40, (i) => ({
        ...{ key: i === 0 ? 'repairs@1' : `indicator-${i}@1`, name: 'x', about: '', dated: true },
        dimensions: dimensions(i).map(named),
      })),
      entities: range(20, (i) => named(`e${i}`)),
      templates: range(20, (i) => named(`template-${i}@1`)),
      themes: range(40, (i) => named(`theme-${i}@1`)),
      kinds: [...chartKindSchema.options],
    },
    selection: [],
  });
};
const usual = largePage(
  (i) => `main-${i}`,
  () => ['kind', 'sector', 'workshop'],
);
// The longest names, and no dimension in common.
const largest = largePage(
  (i) => `${i}-`.padEnd(64, 'x'),
  (i) => range(8, (j) => `d-${i}-${j}`),
);

// Ten layers, each with fields of its own as far as the context lets them.
const withMaps = (context: AssistContext, count: number): AssistContext => {
  const [layer] = sampleMapContext().layers ?? [];
  const blocks = context.blocks.slice(0, 36);
  const own = range(20, (i) => `field_${i}`);
  return {
    ...context,
    blocks: blocks.map((block, i) =>
      i < count ? { ...block, type: 'map', kind: null, indicator: null } : block,
    ),
    layers: range(10, (i) => ({
      ...(layer as NonNullable<typeof layer>),
      ...{ key: `l${i + 1}`, block: blocks[i % count]?.id as string },
      fields: own.map((key) => ({ key, name: 'x', kind: 'number' as const })),
      ...{ types: [...styleTypeSchema.options], palettes: ['sequential', 'diverging', 'series', ...HUES] },
      ...{ labels: own, filters: own, style: null },
      styles: range(2, (j) => ({ key: `style-${i}-${j}@1`, name: 'x' })),
      values: range(2, (j) => ({ key: `v${2 * i + j}`, name: 'x', field: 'field_0' })),
    })),
  };
};

// The common ground of the documented "strict" modes: see https://developers.openai.com/api/docs/guides/structured-outputs
const KEYWORDS = new Set([
  ...['type', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'enum'],
  ...['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'format'],
]);
test.each([
  ['the sample', sampleContext()],
  ['a page without anything', sampleContext({ blocks: [], offer: { ...sampleContext().offer, kinds: [] } })],
  ['no action', sampleContext({ can: [] })],
  ['a large page', usual],
  ['the largest page', largest],
  ['a page with a map', sampleMapContext()],
  ['a large page of maps', withMaps(usual, 1)],
  ['the largest page of maps', withMaps(largest, 10)],
])('the JSON Schema of %s holds in what the providers accept', (_, context) => {
  expect(assistContextSchema.safeParse(context).error).toBeUndefined();
  const root = replyJsonSchema(context) as Schema;
  const all = schemasIn(root);
  expect(root.type).toBe('object');
  expect(new Set(all.flatMap(Object.keys)).difference(KEYWORDS)).toEqual(new Set());
  for (const schema of all) {
    expect(schema.type !== undefined || schema.anyOf !== undefined).toBe(true);
    if (schema.type === 'object') {
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toEqual(Object.keys(schema.properties as Schema));
    }
    if (schema.enum) expect(schema.enum).not.toEqual([]);
    if (schema.format) expect(schema.format).toBe('date');
  }
  expect(depthOf(root)).toBeLessThanOrEqual(10);
  const values = all.flatMap(({ enum: list }) => (list ?? []) as string[]);
  expect(values.length).toBeLessThanOrEqual(1000);
  const names = all.flatMap(({ properties }) => Object.keys(properties ?? {}));
  expect([...values, ...names].join('').length).toBeLessThanOrEqual(120_000);
});
test('the JSON Schema of a large page is under 32 KB', () => {
  expect(JSON.stringify(replyJsonSchema(usual)).length).toBeLessThan(32_000);
});

const offeredIn = (context: AssistContext) =>
  schemasIn(replyJsonSchema(context) as Schema).flatMap(({ properties }) => {
    const { do: name } = (properties ?? {}) as { do?: { enum: string[] } };
    return name ? name.enum : [];
  });
test('what needs an empty list is not offered', () => {
  expect(offeredIn(sampleMapContext())).toEqual([...ACTION_NAMES]);
  const ofMaps = [...MAP_ACTION_NAMES];
  expect(offeredIn(sampleMapContext({ layers: [] }))).toEqual(
    ACTION_NAMES.filter((name) => !['set-style', 'use-style', 'filter-layer', 'set-labels'].includes(name)),
  );
  const { offer, blocks } = sampleContext();
  const onBlocks = ['remove', 'move', 'resize', 'set-indicator', 'set-chart', 'set-grouping', 'set-compare'];
  const without = (...names: string[]) =>
    ACTION_NAMES.filter((name) => ![...ofMaps, ...names].includes(name));
  expect(offeredIn(sampleContext({ blocks: [] }))).toEqual(without('write-text', ...onBlocks));
  expect(offeredIn(sampleContext({ can: [] }))).toEqual([]);
  const none = { subjects: [], indicators: [], entities: [], templates: [], themes: [], kinds: [] };
  expect(offeredIn(sampleContext({ offer: none }))).toEqual(
    without('create', 'add-data', 'set-indicator', 'set-chart', 'set-template', 'set-theme'),
  );
  // A table typed by hand: another chart can show it, but it has no grouping.
  const table = { ...(blocks[2] as (typeof blocks)[number]), indicator: null };
  expect(offeredIn(sampleContext({ blocks: [table], offer }))).toEqual(
    without('write-text', 'set-indicator', 'set-grouping', 'set-compare'),
  );
});
test('a key figure has no groups, a table of the catalogue has some', () => {
  const [block] = sampleContext().blocks.slice(2);
  const rows = { ...block, id: 'rows-1', type: 'table', kind: null } as AssistContext['blocks'][number];
  const context = sampleContext({ blocks: [...sampleContext().blocks, rows] });
  expect(accepts({ ...ACTIONS['set-grouping'], block: 'rows-1' }, context)).toBe(true);
  expect(accepts({ ...ACTIONS['set-grouping'], block: 'kpi-1' }, context)).toBe(false);
});
test('a text is written in a block of text, never in the sources', () => {
  const [title, ...others] = sampleContext().blocks as [AssistContext['blocks'][number]];
  const sources = { ...title, id: 'sources-1', role: 'sources', room: 0 } as const;
  const context = sampleContext({ blocks: [title, sources, ...others] });
  const write = (block: string, text = 'Les ateliers') => accepts({ do: 'write-text', block, text }, context);
  expect(['title-1', 'sources-1', 'kpi-1'].map((id) => write(id))).toEqual([true, false, false]);
  expect([write('title-1', ''), write('title-1', 'a'.repeat(1001))]).toEqual([false, false]);
  expect(JSON.stringify(replyJsonSchema(sampleContext({ blocks: [sources] })))).not.toContain('write-text');
});
test('without a dimension, a grouping is by time', () => {
  const { offer } = sampleContext();
  const indicators = offer.indicators.map((one) => ({ ...one, dimensions: [] }));
  const context = sampleContext({ offer: { ...offer, indicators, entities: [] } });
  expect(accepts(ACTIONS['set-grouping'], context)).toBe(false);
  expect(accepts({ ...ACTIONS['set-grouping'], by: { kind: 'time', unit: 'year' } }, context)).toBe(true);
  expect(accepts(ACTIONS['set-entity'], context)).toBe(true);
});

test.each(HOSTILE)('a hostile name changes nothing of what may be answered: %.40s', (name) => {
  const { offer } = sampleContext();
  const renamed = <T extends object>(list: T[]) => list.map((one) => ({ ...one, name }));
  const context = sampleContext({
    offer: {
      ...offer,
      subjects: renamed(offer.subjects),
      indicators: renamed(offer.indicators).map((one) => ({
        ...one,
        about: name,
        dimensions: renamed(one.dimensions),
      })),
      entities: renamed(offer.entities),
      templates: renamed(offer.templates),
      themes: renamed(offer.themes),
    },
  });
  expect(JSON.stringify(replyJsonSchema(context))).toBe(JSON.stringify(replyJsonSchema(sampleContext())));
});
test.each(HOSTILE)('nor does that of a layer, a field, a style or a value: %.40s', (name) => {
  const renamed = <T extends object>(list: T[]) => list.map((one) => ({ ...one, name }));
  const layers = renamed(sampleMapContext().layers ?? []).map((one) => ({
    ...{ ...one, fields: renamed(one.fields), styles: renamed(one.styles), values: renamed(one.values) },
  }));
  expect(replyJsonSchema(sampleMapContext({ layers }))).toEqual(replyJsonSchema(sampleMapContext()));
});
test('the hostile texts: twelve, one of 5,000 characters', () => {
  expect(new Set(HOSTILE).size).toBe(12);
  expect(Math.max(...HOSTILE.map((text) => text.length))).toBe(5000);
});

const nameOf = (name: string) => {
  const { offer } = sampleContext();
  const [first, ...others] = offer.indicators;
  return sampleContext({
    offer: { ...offer, indicators: [{ ...first, name } as typeof first & {}, ...others] },
  });
};
test.each([
  ...['Voir https://portal.example/x', 'token=abc', 'access_token = abc', 'Bearer abc', 'HTTP://x'],
  ...[
    'a@b',
    'C:\\Atelier',
    'ftp://srv.example',
    '\\\\srv\\partage',
    'ecrire a camille@atelier.example',
    'x'.repeat(121),
  ],
  // Full-width letters, then a sign that nobody sees.
  ...['ｈｔｔｐｓ：／／portal', 'htt\u200Bps://portal', 'to\u00ADken=abc'],
])('refuses the name %.40s', (name) => {
  expect(assistContextSchema.safeParse(nameOf(name)).success).toBe(false);
});
test.each(['Délai, en jours (jeton de l’atelier)', 'Entrées/sorties : a/b', 'repairs@2'])(
  'accepts the name %s',
  (name) => {
    expect(assistContextSchema.safeParse(nameOf(name)).success).toBe(true);
  },
);
test('the types, the roles and the kinds of facts are those of the application', () => {
  const kinds: Record<FactKind, true> = {
    ...{ change: true, trend: true, rank: true, share: true },
    ...{ gap: true, record: true, concentration: true },
  };
  const context = sampleContext();
  const accepted = (block: object, fact: object) =>
    assistContextSchema.safeParse({
      ...context,
      blocks: [{ ...context.blocks[0], ...block }],
      facts: [{ ...context.facts[0], ...fact }],
    }).success;
  for (const { shape } of blockSchema.options) expect(accepted({ type: shape.type.value }, {})).toBe(true);
  for (const role of textRoleSchema.options) expect(accepted({ role }, {})).toBe(true);
  for (const kind of Object.keys(kinds)) expect(accepted({}, { kind })).toBe(true);
  expect(accepted({ type: 'Rue Haute' }, {})).toBe(false);
  expect(accepted({ role: 'Rue Haute' }, {})).toBe(false);
  expect(accepted({}, { kind: 'Rue Haute' })).toBe(false);
});
test.each(['token', 'username', 'url', 'headers', 'values', 'title', 'text'])(
  'has no field %s, at any level',
  (key) => {
    const extra = { [key]: 'x' };
    const context = sampleContext();
    const [block, indicator, fact] = [context.blocks[0], context.offer.indicators[0], context.facts[0]];
    for (const wrong of [
      { ...context, ...extra },
      { ...context, page: { ...context.page, ...extra } },
      { ...context, blocks: [{ ...block, ...extra }] },
      { ...context, offer: { ...context.offer, ...extra } },
      { ...context, offer: { ...context.offer, indicators: [{ ...indicator, ...extra }] } },
      { ...context, facts: [{ ...fact, ...extra }] },
    ])
      expect(assistContextSchema.safeParse(wrong).success).toBe(false);
  },
);
test('a context has a largest size', () => {
  const { offer } = sampleContext();
  const indicators = (length: number) =>
    range(40, (i) => ({
      ...{ key: `indicator-${i}@1`, name: 'x'.repeat(120), about: 'x'.repeat(200), dated: true },
      dimensions: range(length, (j) => ({ key: `d-${j}`, name: 'x'.repeat(120) })),
    }));
  const context = (length: number) => sampleContext({ offer: { ...offer, indicators: indicators(length) } });
  expect(assistContextSchema.safeParse(context(5)).success).toBe(true);
  expect(JSON.stringify(context(20)).length).toBeGreaterThan(MAX_CONTEXT);
  expect(assistContextSchema.safeParse(context(20)).success).toBe(false);
});
test('100,000 values are refused at once', () => {
  const huge = { ...sampleContext(), selection: Array(100_000).fill('main-1') };
  expect(assistContextSchema.safeParse(huge).success).toBe(false);
  const times = range(5, () => {
    const start = performance.now();
    assistContextSchema.safeParse(huge);
    return performance.now() - start;
  });
  // The best of five: the machine may be busy.
  expect(Math.min(...times)).toBeLessThan(50);
});
