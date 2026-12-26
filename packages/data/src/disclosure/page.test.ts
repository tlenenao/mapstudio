import {
  type DataRequest,
  type Indicator,
  type LayerThreshold,
  MAX_ZONES,
  neutralRequest,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import type { DataScope } from '../planner/plan.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { type Asked, judgePage } from './page.ts';

const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};
const OUTCOMES = [
  { code: 'fixed', label: 'Réparé' },
  { code: 'failed', label: 'Échec' },
];
const guarded = (indicator: Indicator): Indicator => ({
  ...indicator,
  disclosureThreshold: 5,
  dimensions: indicator.dimensions.map((one) => (one.id === 'outcome' ? { ...one, values: OUTCOMES } : one)),
});
const ZONES = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
const KINDS = { kind: 'dimension', dimension: 'outcome', limit: 10 } as const;
const MONTHS = { kind: 'time', unit: 'month' } as const;
const ONE_OUTCOME: DataRequest['filter'] = {
  match: 'all',
  groups: [{ match: 'all', conditions: [{ op: 'in', dimension: 'outcome', values: ['failed'] }] }],
};
const ask = (changes: Partial<DataRequest> = {}, indicator = REPAIRS): Asked => ({
  indicator: guarded(indicator),
  request: {
    ...neutralRequest(),
    ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
    ...changes,
  },
});
/** On its layer an author may write a statistic, unless a threshold says otherwise. */
const OFFERED = [PARTS];
/** One block for each request. */
const judge = (asked: readonly Asked[], page = scope, published: readonly LayerThreshold[] = []) =>
  judgePage(
    asked.map((one) => [one]),
    page,
    published,
    OFFERED,
  ).map((verdict) => ('reason' in verdict ? verdict.reason : null));
/** Something that no schema accepts today. */
const unknown = (changes: object): Asked => ask(changes as Partial<DataRequest>);
const withMeasure = (measure: object): Asked =>
  ask({}, { ...REPAIRS, measure: measure as Indicator['measure'] });

test('what a page may ask', () => {
  expect(
    judge([
      ask(),
      ask({ groupBy: ZONES, compare: 'previous-year' }),
      ask({ groupBy: { ...ZONES, limit: MAX_ZONES + 1 } }),
      ask({ groupBy: ZONES }, FAILURE_RATE),
      ask({ groupBy: ZONES, spread: true }, WAIT_TIME),
      ask({ normaliseBy: 'residents' }),
    ]),
  ).toEqual([null, null, null, null, null, null]);
  expect(judge([ask({ groupBy: KINDS })])).toEqual([null]);
  expect(judge([ask({ groupBy: MONTHS, compare: 'previous-period' })])).toEqual([null]);
});

test.each<[string, Asked, string]>([
  ['a period of its own', ask({ period: { kind: 'year', year: 2023 } }), 'protected-period'],
  ['an entity of its own', ask({ entity: { level: 'zone', code: 'Z01' } }), 'protected-entity'],
  ['a second grouping', ask({ groupBy: ZONES, splitBy: MONTHS }), 'protected-split'],
  ['a reference', ask({ reference: 'all' }), 'protected-reference'],
  ['a grouping without a list', ask({ groupBy: { ...ZONES, dimension: 'free' } }), 'protected-list'],
  ['an unknown grouping', ask({ groupBy: { ...ZONES, dimension: 'other' } }), 'protected-request'],
  ['different values', withMeasure({ kind: 'distinct', field: 'zone_code' }), 'protected-measure'],
  [
    'a rate of different values',
    withMeasure({ ...FAILURE_RATE.measure, denominator: { kind: 'distinct', field: 'parts' } }),
    'protected-measure',
  ],
  // The value of a single row.
  ['a minimum', withMeasure({ kind: 'min', field: 'wait_min' }), 'protected-measure'],
  ['a maximum', withMeasure({ kind: 'max', field: 'wait_min' }), 'protected-measure'],
  ['a standard deviation', withMeasure({ kind: 'stddev', field: 'wait_min' }), 'protected-measure'],
  [
    'a rate of a maximum',
    withMeasure({ ...FAILURE_RATE.measure, numerator: { kind: 'max', field: 'parts' } }),
    'protected-measure',
  ],
  ['a filter', ask({ filter: ONE_OUTCOME }), 'protected-request'],
  // Not in any schema today.
  ['a new measure', withMeasure({ kind: 'median', field: 'wait_min' }), 'protected-measure'],
  ['a new key of a measure', withMeasure({ kind: 'count', having: 'n > 1' }), 'protected-measure'],
  ['a new unit', unknown({ groupBy: { kind: 'time', unit: 'week' } }), 'protected-request'],
  ['a new kind of grouping', unknown({ groupBy: { kind: 'bins', field: 'wait_min' } }), 'protected-request'],
  ['a new key of a grouping', unknown({ groupBy: { ...ZONES, bins: 3 } }), 'protected-request'],
  ['a new key', unknown({ having: "outcome = 'failed'" }), 'protected-request'],
  ['a new comparison', unknown({ compare: 'previous-week' }), 'protected-request'],
])('%s is refused', (_, asked, reason) => {
  const free = { id: 'free', name: 'Libre', field: 'outcome', zoning: null };
  const { indicator, request } = asked;
  const own = { indicator: { ...indicator, dimensions: [...indicator.dimensions, free] }, request };
  expect(judge([own])).toEqual([reason]);
  // Without a threshold, everything stays free.
  expect(judge([{ indicator: { ...own.indicator, disclosureThreshold: null }, request }])).toEqual([null]);
});

const ownAsk = (changes: Partial<DataRequest> = {}, indicator = PARTS, disclosureThreshold = 5): Asked => ({
  ...ask(changes, indicator),
  indicator: { ...guarded(indicator), disclosureThreshold },
  own: true,
});
test('a statistic of the author is refused as soon as its layer has a threshold, and changes nothing else', () => {
  const published = [{ layer: PARTS.source.layerUrl, threshold: 3 }];
  for (const threshold of [3, 5, 1000]) {
    const own = ownAsk({}, PARTS, threshold);
    expect(judge([own, ask({ groupBy: ZONES })], scope, published)).toEqual(['protected-request', null]);
    // The threshold may be that of an indicator of the page, of a series beside it, or of the same block.
    expect(judge([own, ask({}, PARTS)])).toEqual(['protected-request', null]);
    expect(judgePage([[own, ask({}, PARTS)]], scope, [], OFFERED)).toEqual([{ reason: 'protected-request' }]);
  }
});
test('it is refused on any layer but those of the offered indicators, and in a service with a threshold', () => {
  const on = (layerUrl: string) => ownAsk({}, { ...PARTS, source: { ...PARTS.source, layerUrl } });
  const { layerUrl } = PARTS.source;
  expect(judge([on(layerUrl)])).toEqual([null]);
  for (const other of [
    `${layerUrl}3`,
    layerUrl.replace('Feature', 'Map'),
    layerUrl.replace('Server/', '_view/Server/'),
  ])
    if (other !== layerUrl) expect(judge([on(other)]), other).toEqual(['protected-request']);
  // Nobody said what is offered.
  expect(judgePage([[on(layerUrl)]], scope, [])).toEqual([{ reason: 'protected-request' }]);
  expect(judge([on(layerUrl)], scope, [{ layer: `${layerUrl}7`, threshold: 5 }])).toEqual([
    'protected-request',
  ]);
});
test('no filter, least, greatest nor deviation beside a threshold of the same service', () => {
  const free = (changes: Partial<DataRequest>, indicator = REPAIRS) => ({ ...ask(changes), indicator });
  const least = { ...REPAIRS, measure: { kind: 'min' as const, field: 'wait_min' } };
  const asked = [free({}), free({ filter: ONE_OUTCOME }), free({}, least)];
  expect(judge(asked)).toEqual([null, null, null]);
  const beside = [{ layer: `${REPAIRS.source.layerUrl}7`, threshold: 5 }];
  expect(judge(asked, scope, beside)).toEqual([null, 'protected-request', 'protected-measure']);
  // That of an indicator of the page, and for a series.
  const other = {
    ...PARTS,
    disclosureThreshold: 5,
    source: { ...PARTS.source, layerUrl: `${REPAIRS.source.layerUrl}7` },
  };
  expect(judge([...asked, ask({}, other)])).toEqual([null, 'protected-request', 'protected-measure', null]);
  expect(judgePage([[free({}), free({}, least)]], scope, beside)).toEqual([{ reason: 'protected-measure' }]);
});
test('on a free layer, it follows the rules of a layer with a threshold', () => {
  const values = { ...ZONES };
  expect(judge([ownAsk(), ownAsk({ groupBy: values })])).toEqual([null, null]);
  expect(judge([ownAsk({ filter: ONE_OUTCOME })])).toEqual(['protected-request']);
  expect(judge([ownAsk({ groupBy: ZONES }), ownAsk({ groupBy: MONTHS })])).toEqual([
    null,
    'protected-grouping',
  ]);
  for (const kind of ['min', 'max', 'stddev', 'distinct'] as const)
    expect(judge([ownAsk({}, { ...PARTS, measure: { kind, field: 'price' } })])).toEqual([
      'protected-measure',
    ]);
});
test('its threshold is at least the highest of the catalogue: its layer may be the twin of a protected one', () => {
  const thresholdOf = (written: number, published: readonly LayerThreshold[]) => {
    const [found] = judgePage([[ownAsk({}, PARTS, written)]], scope, published, OFFERED);
    return found && 'asked' in found ? found.asked[0]?.indicator.disclosureThreshold : found?.reason;
  };
  expect(thresholdOf(3, [])).toBe(5);
  expect(
    thresholdOf(3, [{ layer: 'https://maps.example/rest/services/Other/FeatureServer/3', threshold: 11 }]),
  ).toBe(11);
  expect(
    thresholdOf(20, [{ layer: 'https://maps.example/rest/services/Other/FeatureServer/3', threshold: 11 }]),
  ).toBe(20);
});

test('a block is refused as a whole when one of its indicators has not the dimension of its filter', () => {
  const free = (one: Asked): Asked => ({
    ...one,
    indicator: { ...one.indicator, disclosureThreshold: null },
  });
  const main = free(ask({ filter: ONE_OUTCOME }));
  const second = { ...main, indicator: { ...main.indicator, dimensions: [] } };
  expect(judgePage([[main, second], [main]], scope, [])).toMatchObject([
    { reason: 'filter-not-computable' },
    { asked: [{}] },
  ]);
});

test('a period written in another way is the same one', () => {
  expect(judge([ask({ period: { kind: 'between', from: '2024-01-01', to: '2024-12-31' } })])).toEqual([null]);
});

test('one grouping for the whole page: the first one', () => {
  expect(judge([ask({ groupBy: ZONES }), ask({ groupBy: KINDS }), ask(), ask({ groupBy: MONTHS })])).toEqual([
    null,
    'protected-grouping',
    null,
    'protected-grouping',
  ]);
  const quarters = ask({ groupBy: { kind: 'time', unit: 'quarter' } });
  expect(judge([ask({ groupBy: MONTHS }), quarters])).toEqual([null, 'protected-grouping']);
  // The same name for another field.
  const other = ask({ groupBy: ZONES });
  const dimensions = other.indicator.dimensions.map((one) => ({ ...one, field: 'customer_zone' }));
  expect(
    judge([ask({ groupBy: ZONES }), { ...other, indicator: { ...other.indicator, dimensions } }]),
  ).toEqual([null, 'protected-grouping']);
});

test('two conditions at most: that of the indicator, that of its terms, and the values that are missing', () => {
  const one = (where: string) => ask({}, { ...REPAIRS, where });
  expect(judge([one('a = 1'), one('a = 2'), ask(), one('a = 3'), one('a = 1')])).toEqual([
    ...[null, null, null],
    ...['protected-conditions', null],
  ]);
  expect(judge([ask({}, FAILURE_RATE), ask({}, WAIT_TIME), ask({}, WAIT_P90), ask({}, PARTS)])).toEqual([
    ...[null, null, null],
    'protected-conditions',
  ]);
});

test('one comparison, that never counts a day twice, and period by period', () => {
  const [year, before] = [ask({ compare: 'previous-year' }), ask({ compare: 'previous-period' })];
  expect(judge([year, before])).toEqual([null, 'protected-compare']);
  const long = { ...scope, period: { kind: 'between', from: '2023-01-01', to: '2024-06-30' } } as const;
  expect(judge([year], long)).toEqual(['protected-compare']);
  expect(judge([before], long)).toEqual([null]);
  // 30 days of March, against 30 days that are in two months.
  const days = { ...scope, period: { kind: 'between', from: '2024-03-01', to: '2024-03-30' } } as const;
  expect(judge([ask({ groupBy: MONTHS, compare: 'previous-period' })], days)).toEqual(['protected-compare']);
  // Whichever block brings the periods.
  expect(judge([before, ask({ groupBy: MONTHS })], days)).toEqual([null, 'protected-compare']);
});

test('the same field of dates and of entities for all', () => {
  const [{ request, indicator }, page] = [
    ask(),
    { ...scope, entity: { level: 'zone', code: 'Z01' } } as const,
  ];
  const dated = { ...indicator, date: { ...indicator.date, field: 'asked_on' } } as Indicator;
  const located = { ...indicator, entityFields: { zone: 'customer_zone' } };
  for (const other of [dated, located, { ...indicator, date: null }])
    expect(judge([ask(), { request, indicator: other }], page)).toEqual([null, 'protected-fields']);
});

test('a block enters as a whole or not at all, and leaves the page to the next ones', () => {
  const [refused, admitted] = judgePage(
    [
      [ask({ groupBy: KINDS, compare: 'previous-year' }), ask({ splitBy: MONTHS })],
      [ask({ groupBy: ZONES })],
    ],
    scope,
    [],
  );
  expect(refused).toEqual({ reason: 'protected-split' });
  expect(admitted).toMatchObject({
    asked: [{ frame: { groupBy: { field: 'zone_code' }, compare: 'none' } }],
  });
});

const elsewhere = { ...REPAIRS, source: { ...REPAIRS.source, layerUrl: `${REPAIRS.source.layerUrl}2` } };

test('one block does not put side by side the groups of two layers, when one has a threshold', () => {
  const pair = (request: DataRequest, first = ask().indicator) => [
    [
      { indicator: first, request },
      { indicator: elsewhere, request },
    ],
  ];
  const refused = [{ reason: 'protected-mixed' }];
  expect(judgePage(pair(ask({ groupBy: ZONES }).request), scope, [])).toEqual(refused);
  expect(judgePage(pair(ask().request), scope, [])).toMatchObject([{ asked: [{}, { frame: null }] }]);
  expect(judgePage(pair(ask({ groupBy: ZONES }).request, REPAIRS), scope, [])).toMatchObject([
    { asked: [{}, {}] },
  ]);
});

test('every block of a layer has the same frame and the same threshold; the other layers have their own', () => {
  const verdicts = judgePage(
    [
      [ask({ groupBy: ZONES })],
      [{ ...ask({}, FAILURE_RATE), indicator: { ...FAILURE_RATE, disclosureThreshold: null } }],
      [ask({ groupBy: ZONES, spread: true }, WAIT_TIME)],
      [{ indicator: elsewhere, request: ask({ splitBy: MONTHS, groupBy: ZONES }).request }],
    ],
    scope,
    [],
  );
  const asked = verdicts.flatMap((verdict) => ('asked' in verdict ? verdict.asked : []));
  expect(asked.map(({ indicator }) => indicator.disclosureThreshold)).toEqual([7, 7, 7, null]);
  expect(asked[0]?.frame).toEqual(asked[1]?.frame);
  expect(asked[0]?.frame).toEqual(asked[2]?.frame);
  expect(asked[0]?.frame?.conditions).toEqual(['', "(outcome = 'failed')", '(wait_min IS NOT NULL)']);
  expect(asked[3]?.frame).toBeNull();
});

test('the thresholds of the catalogue hold for a page that does not name their indicators', () => {
  const free = { indicator: REPAIRS, request: ask({ groupBy: ZONES, splitBy: MONTHS }).request };
  const published = [
    { layer: REPAIRS.source.layerUrl.replace('MapServer/0', 'FeatureServer/0/'), threshold: 11 },
  ];
  expect(judge([free])).toEqual([null]);
  expect(judge([free], scope, published)).toEqual(['protected-split']);
  expect(judge([{ ...free, indicator: elsewhere }], scope, published)).toEqual([null]);
  const [one] = judgePage([[{ ...free, request: ask().request }]], scope, published);
  expect(one).toMatchObject({
    asked: [{ indicator: { disclosureThreshold: 11 }, frame: { groupBy: null } }],
  });
});
