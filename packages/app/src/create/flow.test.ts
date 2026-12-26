import { entryUrl, type Indicator, type Period, requestsIn, variantsOf } from '@mapstudio/core';
import { createTrust, judgePage } from '@mapstudio/data';
import {
  FAILURE_RATE,
  LOCATED,
  PARTS,
  REPAIRS,
  SECTORS,
  SETTINGS,
  WAIT_TIME,
  ZONES,
} from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import {
  addressOf,
  catalogueOf,
  type Flow,
  leftOut,
  PERIODS,
  periodsFor,
  readFlow,
  stepOf,
  subjectsOf,
  zoningsFor,
} from './flow.ts';

const id = 'workshop';
const subjects = [{ id, version: 1, name: 'Atelier', description: '', icon: null }];
const settings = { ...SETTINGS, subjects, indicators: [LOCATED], zonings: [ZONES, SECTORS] };
const LAYER = LOCATED.source.layerUrl;
const trusted = createTrust([new URL(LAYER).origin]);
const read = (search: string, offered = settings) => readFlow(search, offered, trusted);
const NOTHING: Flow = {
  ...{ subject: null, entity: null, period: null, format: null, back: null },
  ...{ layer: null, webmap: null, isFilterLeft: false },
};

test('an address leads to the first step without an answer', () => {
  expect(stepOf(read(''))).toBe('subject');
  expect(stepOf(read(`subject=${id}`))).toBe('place');
  expect(stepOf(read(`subject=${id}&period=month`))).toBe('format');
  expect(stepOf(read(`subject=${id}&period=month&format=square`))).toBe('variant');
  // Of a step that comes back, never further than the answers.
  expect(stepOf(read(`subject=${id}&period=month&format=square&step=place`))).toBe('place');
  expect(stepOf(read(`subject=${id}&step=format`))).toBe('place');
});
test('what is not valid is not there', () => {
  expect(read('subject=inconnu&period=month&format=square')).toEqual(NOTHING);
  expect(read('code=%27%20OR%201%3D1')).toEqual(NOTHING);
  const wrong = [
    'level=zone',
    'code=Z01',
    'level=nowhere&code=Z01',
    `level=zone&code=${'Z'.repeat(41)}`,
    'period=constructor',
    'format=toString',
    'step=away',
    'webmap=https://elsewhere.example',
    `webmap=${'a'.repeat(32)}&webmap=${'b'.repeat(32)}`,
  ];
  for (const one of wrong) expect(read(`subject=${id}&${one}`)).toEqual({ ...NOTHING, subject: id });
});
test('the address gives the same answers back', () => {
  const flow: Flow = {
    ...{ subject: id, entity: { level: ZONES.id, code: 'Z 1&x=é' }, period: '12-months' },
    ...{ format: 'story', back: 'place', layer: LAYER },
    ...{ webmap: 'a1'.repeat(16), isFilterLeft: true },
  };
  const address = addressOf(flow);
  expect(address).toMatch(/^\/new\?/);
  expect(read(new URL(address, 'https://app.example').search)).toEqual(flow);
  expect(addressOf(NOTHING)).toBe('/new');
});
test('only the places and the periods that have something to show', () => {
  expect(zoningsFor(id, settings).map(({ id }) => id)).toEqual([ZONES.id, SECTORS.id]);
  expect(zoningsFor(id, { ...settings, indicators: [{ ...LOCATED, entityFields: {} }] })).toEqual([]);
  expect(periodsFor(id, null, settings)).toEqual(['month', 'quarter', 'year', '12-months']);
  const byYear = { ...LOCATED, date: { field: 'day', precision: 'day', finest: 'year' } } as const;
  expect(periodsFor(id, null, { ...settings, indicators: [byYear] })).toEqual(['year', '12-months']);
  // Without a date, a period changes nothing.
  expect(periodsFor(id, null, { ...settings, indicators: [{ ...WAIT_TIME, date: null }] })).toEqual([]);
});

const entity = { level: ZONES.id, code: 'Z01' };
const filter = [{ field: 'outcome', op: 'in' as const, values: ['Réparé'] }];
const from = (entry: Partial<Parameters<typeof entryUrl>[1]>) =>
  new URL(entryUrl('https://app.example', { layer: LAYER, entity, filter: [], ...entry })).search;
const two = {
  ...settings,
  subjects: [...subjects, { ...subjects[0], id: 'other' }, { ...subjects[0], id: 'far' }] as typeof subjects,
  indicators: [
    LOCATED,
    { ...LOCATED, id: 'b', subject: 'other', entityFields: {} },
    {
      ...LOCATED,
      id: 'c',
      subject: 'far',
      source: { ...LOCATED.source, layerUrl: LAYER.replace(/\d+$/, '7') },
    },
  ],
};

test('the layer and the place of a map lead to the format', () => {
  const flow = read(from({}));
  expect(flow).toEqual({ ...NOTHING, subject: id, entity, layer: LAYER, period: flow.period });
  expect(stepOf(flow)).toBe('format');
  // One layer, however it is written.
  expect(read(from({ layer: LAYER.replace('FeatureServer', 'MapServer') })).subject).toBe(id);
  // The place is still to choose.
  expect(stepOf(read(from({ entity: null })))).toBe('place');
  const search = from({ entity: { level: 'nowhere', code: '1' } });
  expect(stepOf(read(search))).toBe('place');
  expect(leftOut(search, read(search))).toEqual(['place']);
});
test('of several subjects, the person chooses', () => {
  const flow = read(from({}), two);
  expect(flow).toEqual({ ...NOTHING, entity, layer: LAYER });
  expect(subjectsOf(two, LAYER).map(({ id }) => id)).toEqual([id, 'other']);
  expect(subjectsOf(two)).toHaveLength(3);
});
test('a filter is never taken, and stays said from one step to the next', () => {
  for (const search of [from({ filter }), `${from({})}&filter=`, `${from({})}&filter=1%3D1&filter=x`]) {
    const flow = read(search);
    expect(flow).toMatchObject({ subject: id, isFilterLeft: true });
    const next = addressOf({ ...flow, format: 'square' });
    expect(next).not.toContain('outcome');
    expect(read(next.slice('/new'.length))).toEqual({ ...flow, format: 'square' });
  }
});
test('a layer that is not offered leads to the usual creation', () => {
  const unknown = from({ layer: LAYER.replace(/\d+$/, '9') });
  expect(read(unknown)).toEqual({ ...NOTHING, entity });
  expect(leftOut(unknown, read(unknown))).toEqual(['indicator']);
  // Even if an indicator names it: its server is not one of the configuration.
  const away = readFlow(from({}), settings, createTrust(['https://elsewhere.example']));
  expect(away).toEqual({ ...NOTHING, entity });
});
test('a hostile, too long or repeated address chooses nothing', () => {
  const layer = encodeURIComponent(LAYER);
  for (const search of [
    `${from({})}&x=${'a'.repeat(2000)}`,
    from({}).replace('v=1', 'v=2'),
    `${from({})}&v=1`,
  ]) {
    expect(read(search)).toEqual(NOTHING);
    expect(leftOut(search, NOTHING)).toEqual(['link']);
  }
  const wrong = [`${layer}&layer=${layer}`, `${layer}%3Ftoken%3Da`, 'javascript%3Aalert(1)', ''];
  for (const one of wrong) {
    expect(read(`v=1&layer=${one}`)).toEqual(NOTHING);
    expect(leftOut(`v=1&layer=${one}`, NOTHING)).toEqual(['layer']);
  }
  expect(read(`subject=${id}&subject=${id}`)).toEqual(NOTHING);
  expect(read(`subject=${id}&period=month&period=year`).period).toBeNull();
});

test.each([
  ['no list of values', () => undefined],
  ['one list of values', () => ['a', 'b']],
  ['a list for each indicator', (rank: number) => ['a', `b${rank}`]],
])('no page is proposed that the rule of the thresholds refuses: %s', (_, listOf) => {
  const { entityFields, dimensions, references } = LOCATED;
  const located = (one: Indicator) => ({ ...one, entityFields, dimensions, references });
  const people = { kind: 'distinct', field: 'person' } as const;
  const indicators = [
    LOCATED,
    ...[PARTS, WAIT_TIME, FAILURE_RATE].map(located),
    { ...located(REPAIRS), id: 'people', measure: people },
  ].map((one, rank) => {
    const values = listOf(rank)?.map((code) => ({ code, label: code }));
    const listed = one.dimensions.map((by) => (by.zoning === null && values ? { ...by, values } : by));
    return { ...one, dimensions: listed };
  });
  // Said by the catalogue only: the threshold of an old version, or of a retired indicator.
  const thresholds = [{ layer: LAYER, threshold: 11 }];
  const catalogue = catalogueOf({ ...settings, indicators, thresholds });
  const periods: Period[] = [
    ...Object.values(PERIODS),
    { kind: 'last-months', count: 24 },
    { kind: 'year', year: 2024 },
    { kind: 'between', from: '2022-01-01', to: '2024-12-31' },
    { kind: 'between', from: '2024-02-10', to: '2024-03-20' },
  ];
  let pages = 0;
  const groups = new Set<string>();
  for (const entity of [null, { level: ZONES.id, code: 'Z01' }, { level: SECTORS.id, code: 'S1' }])
    for (const period of periods)
      for (const { angle, definition } of variantsOf(
        { subject: id, entity, period, format: 'square' },
        catalogue,
      )) {
        pages++;
        const blocks = requestsIn(definition).map((request) => {
          if (request.groupBy.kind === 'dimension') groups.add(request.groupBy.dimension);
          const indicator = indicators.find((one) => `${one.id}@${one.version}` === request.indicator);
          return [{ indicator: indicator as Indicator, request }];
        });
        const scope = { ...definition.parameters, today: '2025-06-15', timeZone: 'UTC' };
        const refused = judgePage(blocks, scope, thresholds).filter((one) => 'reason' in one);
        expect(refused, JSON.stringify([angle, entity, period])).toEqual([]);
      }
  expect(pages).toBeGreaterThan(10);
  // Chosen when its list is known, and only then.
  const lists = LOCATED.dimensions.filter(({ zoning }) => zoning === null).map((by) => by.id);
  expect(lists.some((one) => groups.has(one))).toBe(listOf(0) !== undefined);
});
