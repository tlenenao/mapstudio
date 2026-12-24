import { expect, test } from 'vitest';
import type { Question } from '../charts/index.ts';
import {
  type ChartKind,
  chartKindSchema,
  dataRequestSchema,
  type Indicator,
  type Period,
} from '../schema/index.ts';
import { askFor, requestFor, usableOf } from './requests.ts';
import { CATALOGUE, CHOICE, dimensionOf, indicatorOf, REFERENCE } from './testing/index.ts';

const date = { field: 'day', precision: 'day', finest: 'month' } as const;
const FULL = indicatorOf('full', {
  ...{ date, measure: { kind: 'sum', field: 'amount' }, references: [REFERENCE] },
  dimensions: [dimensionOf('kind'), dimensionOf('sector', 'sector')],
});
const BARE = indicatorOf('bare');
const QUESTIONS: Question[] = [
  ...([
    'how-much',
    'over-time',
    'who-leads',
    'what-share',
    'how-spread',
    'related',
    'where',
    'against',
  ] as const),
];
const ask = (question: Question, kind: ChartKind | null = null, changes: Partial<Indicator> = {}) =>
  requestFor(question, kind, { ...FULL, ...changes });

test('every question and every form has a valid request when the indicator allows it', () => {
  const all = [
    ...QUESTIONS.map((question) => ask(question)),
    ...chartKindSchema.options.map((kind) => ask('how-much', kind)),
  ];
  for (const request of all) {
    expect(dataRequestSchema.safeParse(request).success).toBe(true);
    expect(request?.indicator).toBe('full@2');
  }
});

test('without a date nor a dimension, only a figure', () => {
  expect(QUESTIONS.filter((question) => requestFor(question, null, BARE))).toEqual(['how-much']);
  expect(requestFor('how-much', null, BARE)).toMatchObject({ groupBy: { kind: 'none' }, compare: 'none' });
  for (const kind of ['stacked-area', 'pyramid', 'heatmap', 'box-plot', 'dumbbell', 'slope'] as const)
    expect(requestFor('who-leads', kind, BARE)).toBeNull();
});

test('what each question asks for', () => {
  expect(ask('how-much')).toMatchObject({ compare: 'previous-year' });
  expect(ask('over-time')).toMatchObject({ groupBy: { kind: 'time', unit: 'month' } });
  expect(ask('over-time', null, { date: { ...date, finest: 'quarter' } })).toMatchObject({
    groupBy: { unit: 'quarter' },
  });
  expect(ask('over-time', null, { date: { ...date, finest: 'day' } })).toMatchObject({
    groupBy: { unit: 'month' },
  });
  expect(ask('who-leads')).toMatchObject({ groupBy: { dimension: 'sector' } });
  expect(ask('what-share')).toMatchObject({ groupBy: { dimension: 'kind' } });
  expect(ask('what-share', null, { additivity: 'ratio' })).toBeNull();
  expect(ask('where', null, { dimensions: [dimensionOf('kind')] })).toBeNull();
  expect(ask('how-spread')).toMatchObject({ spread: true });
  expect(ask('how-spread', null, { measure: { kind: 'count' } })).toMatchObject({
    spread: false,
    groupBy: { kind: 'time' },
  });
  expect(ask('related')).toMatchObject({ groupBy: { dimension: 'kind' }, splitBy: { dimension: 'sector' } });
  expect(ask('related', null, { dimensions: [dimensionOf('kind')] })).toMatchObject({
    splitBy: { kind: 'time' },
  });
  // Beside the sum of a whole, that of its parts is always small.
  expect(ask('against')).toMatchObject({ compare: 'previous-year', reference: null });
  expect(ask('against', null, { additivity: 'ratio' })).toMatchObject({ compare: 'none', reference: 'all' });
  expect(ask('against', null, { date: null })).toMatchObject({ compare: 'none', reference: 'all' });
  expect(ask('against', null, { date: null, references: [] })).toBeNull();
});

test('a curve has more than one point', () => {
  const over = (period: Period, finest: 'month' | 'quarter' | 'year' = 'month') =>
    askFor('over-time', { ...FULL, date: { ...date, finest } }, { period, entity: null });
  expect(over({ kind: 'last-complete', unit: 'month' })?.period).toEqual({ kind: 'last-months', count: 12 });
  expect(over({ kind: 'last-months', count: 1 })?.period).toEqual({ kind: 'last-months', count: 12 });
  expect(over({ kind: 'last-complete', unit: 'year' })).not.toHaveProperty('period');
  expect(over({ kind: 'year', year: 2024 }, 'quarter')).not.toHaveProperty('period');
  expect(over({ kind: 'year', year: 2024 }, 'year')?.period).toEqual({
    kind: 'between',
    from: '2020-01-01',
    to: '2024-12-31',
  });
  expect(over({ kind: 'year', year: 1901 }, 'year')?.period).toEqual({
    kind: 'between',
    from: '1900-01-01',
    to: '1901-12-31',
  });
  // No period of the definition says "the last five years, all of them whole".
  expect(over({ kind: 'last-complete', unit: 'year' }, 'year')).toBeNull();
  expect(over({ kind: 'between', from: '2024-03-01', to: '2024-03-31' })).toBeNull();
  expect(over({ kind: 'between', from: '2024-03-01', to: '2024-04-30' })).not.toHaveProperty('period');
});

test('an entity is shown among its peers, and otherwise alone', () => {
  const among = (level: string) =>
    askFor('who-leads', FULL, { period: CHOICE.period, entity: { level, code: 'S1' } });
  expect(among('sector')?.entity).toBeNull();
  expect(among('zone')).not.toHaveProperty('entity');
});

test('only what can be read for the entity and the period', () => {
  const inside = (indicator: Indicator, changes: Partial<typeof CHOICE>) =>
    usableOf({ ...CHOICE, ...changes }, { ...CATALOGUE, indicators: [indicator] })[0];
  const street = { level: 'street', code: 'A' };
  expect(inside(FULL, {})).toBeDefined();
  expect(inside(FULL, { entity: street })).toBeUndefined();
  expect(inside(FULL, { entity: { level: 'toString', code: 'A' } })).toBeUndefined();
  // A street has one sector, which is not compared to others.
  const own = { ...FULL, entityFields: { street: 'street' } };
  expect(inside(own, { entity: street })?.dimensions.map(({ id }) => id)).toEqual(['kind']);
  const references = ['zone', 'street', null].map((level) => ({ ...REFERENCE, id: `${level}`, level }));
  const compared = { ...own, references };
  expect(inside(compared, { entity: street })?.references.map(({ id }) => id)).toEqual(['zone', 'null']);
  expect(inside(compared, {})?.references.map(({ id }) => id)).toEqual(['null']);
  const yearly = { ...FULL, date: { ...date, finest: 'year' as const } };
  expect(inside(yearly, {})).toBeUndefined();
  expect(inside(yearly, { period: { kind: 'last-complete', unit: 'year' } })).toBeDefined();
  expect(inside(yearly, { period: { kind: 'between', from: '2024-01-01', to: '2024-12-31' } })).toBeDefined();
  expect(inside(yearly, { period: { kind: 'last-months', count: 6 } })).toBeUndefined();
});
