import { type DataRequest, type Indicator, neutralRequest } from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { buildRequest, type RequestSpec, replayFetch } from '../testing/recording.ts';
import { RECORDINGS, requests } from '../testing/synthetic.ts';
import { type LayerCapabilities, parseCapabilities } from './capabilities.ts';
import * as writer from './filter.ts';
import { DataError, type DataScope, MAX_QUERIES, MAX_ROWS, type Plan, planRequest } from './plan.ts';
import zones from './windows-zones.json' with { type: 'json' };

const recorded = async (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return (await replayFetch(RECORDINGS)(buildRequest(spec, 'https://portal.example'))).json();
};
const json = await recorded('layer');
const layer = parseCapabilities(json);
const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};

const ask = (groupBy: DataRequest['groupBy'], changes: Partial<DataRequest> = {}): DataRequest => ({
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy,
  compare: 'none',
  ...changes,
});
const alone = ask({ kind: 'none' });
const byZone = ask({ kind: 'dimension', dimension: 'zone', limit: 4 });
const byOutcome = ask({ kind: 'dimension', dimension: 'outcome', limit: 4 });
const byMonth = ask({ kind: 'time', unit: 'month' });

const instant = (indicator: Indicator): Indicator => ({
  ...indicator,
  date: { field: 'repaired_on', precision: 'instant', finest: 'day' },
});
const DISTINCT_ZONES: Indicator = { ...REPAIRS, measure: { kind: 'distinct', field: 'zone_code' } };
const inZone = (timeZone: string) =>
  parseCapabilities({ ...json, dateFieldsTimeReference: { timeZone } }, zones);
const withType = (name: string, type: string): LayerCapabilities => ({
  ...layer,
  fields: new Map(layer.fields).set(name, type),
});

function valid(plan: Plan) {
  if (plan.kind !== 'queries') throw new Error(plan.reason);
  return plan;
}
const queries = (...args: Parameters<typeof planRequest>) => valid(planRequest(...args)).queries;
const wheres = (...args: Parameters<typeof planRequest>) =>
  queries(...args).map(({ params }) => params.where);
const stats = (params: Readonly<Record<string, string>>) =>
  JSON.parse(params.outStatistics ?? '[]').map(
    (statistic: { outStatisticFieldName: string }) => statistic.outStatisticFieldName,
  );
const YEAR =
  "(repaired_on >= TIMESTAMP '2024-01-01 00:00:00' AND repaired_on < TIMESTAMP '2025-01-01 00:00:00')";

test('counts repairs by zone over a year', () => {
  const plan = planRequest(REPAIRS, byZone, layer, scope);
  if (plan.kind !== 'queries') throw new Error(plan.reason);
  expect(plan.period).toEqual({ from: '2024-01-01', to: '2024-12-31' });
  expect(plan.queries).toHaveLength(1);
  expect(plan.queries[0]).toMatchObject({
    series: 'current',
    term: 'value',
    bucket: null,
    shape: 'groups',
  });
  expect(plan.queries[0]?.params).toEqual({
    where:
      "(repaired_on >= TIMESTAMP '2024-01-01 00:00:00' AND repaired_on < TIMESTAMP '2025-01-01 00:00:00')",
    groupByFieldsForStatistics: 'zone_code,zone_name',
    outStatistics: '[{"statisticType":"count","onStatisticField":"OBJECTID","outStatisticFieldName":"n"}]',
    orderByFields: 'n DESC,zone_code,zone_name',
    returnGeometry: 'false',
  });
  expect(plan.previous).toBe(null);
  expect(plan.queries[0]?.groupFields).toEqual([
    { field: 'zone_code', role: 'dimension' },
    { field: 'zone_name', role: 'label' },
  ]);
});

describe('period', () => {
  test.each<[string, Indicator, LayerCapabilities, string, string]>([
    ['instants, UTC', instant(REPAIRS), layer, '2023-12-31 23:00:00', '2024-12-31 23:00:00'],
    [
      'instants, same zone',
      instant(REPAIRS),
      inZone('W. Europe Standard Time'),
      '2024-01-01 00:00:00',
      '2025-01-01 00:00:00',
    ],
    [
      'instants, zone to the west',
      instant(REPAIRS),
      inZone('Eastern Standard Time'),
      '2023-12-31 18:00:00',
      '2024-12-31 18:00:00',
    ],
    ['days', REPAIRS, inZone('W. Europe Standard Time'), '2024-01-01 00:00:00', '2025-01-01 00:00:00'],
    [
      'days, unknown zone',
      REPAIRS,
      parseCapabilities({ ...json, datesInUnknownTimezone: true }),
      '2024-01-01 00:00:00',
      '2025-01-01 00:00:00',
    ],
    [
      'instants, unknown zone',
      instant(REPAIRS),
      parseCapabilities({ ...json, datesInUnknownTimezone: true }),
      '2024-01-01 00:00:00',
      '2025-01-01 00:00:00',
    ],
  ])('%s', (_, indicator, capabilities, from, end) => {
    expect(wheres(indicator, byZone, capabilities, scope)).toEqual([
      `(repaired_on >= TIMESTAMP '${from}' AND repaired_on < TIMESTAMP '${end}')`,
    ]);
  });
  test.each([REPAIRS, instant(REPAIRS)])('a field of days without time ($date.precision)', (indicator) => {
    const days = withType('repaired_on', 'esriFieldTypeDateOnly');
    const plan = valid(planRequest(indicator, byMonth, { ...days, timeZones: new Map() }, scope));
    expect(plan.layerTimeZone).toBe('UTC');
    expect(plan.queries.map(({ params }) => params.where)).toEqual([
      "(repaired_on >= DATE '2024-01-01' AND repaired_on < DATE '2024-04-10')",
      "(repaired_on >= DATE '2024-04-10' AND repaired_on < DATE '2024-07-19')",
      "(repaired_on >= DATE '2024-07-19' AND repaired_on < DATE '2024-10-27')",
      "(repaired_on >= DATE '2024-10-27' AND repaired_on < DATE '2025-01-01')",
    ]);
  });
  test('the bounds follow summer time', () => {
    const between = { kind: 'between', from: '2024-03-31', to: '2024-10-26' } as const;
    expect(wheres(instant(REPAIRS), { ...alone, period: between }, layer, scope)).toEqual([
      "(repaired_on >= TIMESTAMP '2024-03-30 23:00:00' AND repaired_on < TIMESTAMP '2024-10-26 22:00:00')",
    ]);
  });
  test('the period of the request wins over that of the page', () => {
    const request = { ...alone, period: { kind: 'last-complete', unit: 'month' } } as const;
    expect(valid(planRequest(REPAIRS, request, layer, scope)).period).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
  });
  test('gives the time zone in which to read the days again', () => {
    const zone = (capabilities: LayerCapabilities, indicator = REPAIRS) =>
      valid(planRequest(indicator, alone, capabilities, scope)).layerTimeZone;
    expect(zone(layer)).toBe('UTC');
    expect(zone(inZone('W. Europe Standard Time'))).toBe('Europe/Berlin');
    expect(zone(parseCapabilities({ ...json, datesInUnknownTimezone: true }))).toBe('UTC');
    expect(zone(inZone('Imaginary Standard Time'), { ...REPAIRS, date: null })).toBe('UTC');
  });
  const under = (from: string, to: string, compare: DataRequest['compare'], today: string) => {
    const request = { ...alone, compare, period: { kind: 'between', from, to } } as const;
    const { period, previous } = valid(planRequest(REPAIRS, request, layer, { ...scope, today }));
    return [period, previous].map((range) => range && `${range.from} ${range.to}`);
  };
  test.each<[string, string, string, string]>([
    ['2026-01-01', '2026-12-31', '2026-01-15', '2025-01-01 2025-01-15'],
    ['2028-01-01', '2028-12-31', '2028-02-28', '2027-01-01 2027-02-28'],
    ['2028-01-01', '2028-12-31', '2028-02-29', '2027-01-01 2027-02-28'],
    ['2025-01-01', '2025-12-31', '2025-02-28', '2024-01-01 2024-02-29'],
    ['2026-01-01', '2026-12-31', '2026-04-30', '2025-01-01 2025-04-30'],
    ['2026-01-01', '2026-12-31', '2026-12-31', '2025-01-01 2025-12-31'],
    // From the middle of a month: the same day of the year before, on both sides of a leap day.
    ['2025-01-15', '2025-06-14', '2025-03-10', '2024-01-15 2024-03-10'],
    ['2028-02-29', '2028-12-31', '2028-03-30', '2027-02-28 2027-03-30'],
  ])('%s to %s, seen on %s, against the year before', (from, to, today, previous) => {
    expect(under(from, to, 'previous-year', today)).toEqual([`${from} ${today}`, previous]);
  });
  test.each<[string, string, string, string]>([
    ['2026-01-01', '2026-12-31', '2026-01-15', '2025-01-01 2025-01-15'],
    ['2026-01-01', '2026-03-31', '2026-02-15', '2025-10-01 2025-11-15'],
    ['2026-01-01', '2026-03-31', '2026-02-28', '2025-10-01 2025-11-30'],
    // March against February: never beyond the end of the month reached.
    ['2026-03-01', '2026-03-31', '2026-03-28', '2026-02-01 2026-02-28'],
    ['2026-03-01', '2026-03-31', '2026-03-30', '2026-02-01 2026-02-28'],
    ['2026-04-01', '2026-06-30', '2026-05-30', '2026-01-01 2026-02-28'],
    ['2026-04-01', '2026-06-30', '2026-05-31', '2026-01-01 2026-02-28'],
    // Not whole months: as many days on both sides.
    ['2026-02-10', '2026-04-20', '2026-03-10', '2025-12-02 2025-12-30'],
    ['2026-03-01', '2026-03-30', '2026-03-29', '2026-01-30 2026-02-27'],
    ['2026-03-10', '2026-03-16', '2026-03-10', '2026-03-03 2026-03-03'],
  ])('%s to %s, seen on %s, against the period before', (from, to, today, previous) => {
    expect(under(from, to, 'previous-period', today)).toEqual([`${from} ${today}`, previous]);
  });
  test('a comparison to date only grows from one day to the next, up to the whole range', () => {
    for (const compare of ['previous-period', 'previous-year'] as const) {
      for (const [from, to] of [
        ['2025-10-01', '2026-06-30'],
        ['2027-11-15', '2028-05-20'],
        ['2028-01-01', '2028-12-31'],
      ] as const) {
        let last = '';
        const whole = String(under(from, to, compare, to)[1]);
        for (let day = Temporal.PlainDate.from(from); `${day}` <= to; day = day.add({ days: 1 })) {
          const previous = String(under(from, to, compare, `${day}`)[1]);
          expect(previous >= last && previous <= whole, `${compare} ${day}`).toBe(true);
          last = previous;
        }
        expect(last).toBe(whole);
      }
    }
  });
  test('a period that ends today, or before, is asked whole', () => {
    const [from, to] = ['2025-01-01', '2025-12-31'];
    for (const today of [to, '2026-01-01', '2030-06-01']) {
      expect(under(from, to, 'previous-period', today)).toEqual([`${from} ${to}`, '2024-01-01 2024-12-31']);
    }
  });
  test('every query stops at today, whatever the grouping', () => {
    const request = { period: { kind: 'year', year: 2026 } } as const;
    const end = "repaired_on < TIMESTAMP '2026-01-16 00:00:00')";
    for (const base of [alone, byZone, byMonth]) {
      for (const where of wheres(REPAIRS, { ...base, ...request }, layer, scope))
        expect(where).toContain(end);
    }
    const months = queries(instant(REPAIRS), { ...byMonth, ...request }, layer, scope);
    expect(months.map(({ bucket, params }) => [bucket, params.where])).toEqual([
      [
        '2026-01',
        "(repaired_on >= TIMESTAMP '2025-12-31 23:00:00' AND repaired_on < TIMESTAMP '2026-01-15 23:00:00')",
      ],
    ]);
  });
  test('a period that has not started is refused, unless nothing depends on it', () => {
    const request = { ...alone, period: { kind: 'between', from: '2026-01-16', to: '2026-02-01' } } as const;
    expect(planRequest(REPAIRS, request, layer, scope)).toEqual({
      kind: 'refused',
      reason: 'period-not-started',
    });
    expect(planRequest({ ...REPAIRS, date: null }, request, layer, scope)).toMatchObject({
      kind: 'queries',
      period: { from: '2026-01-16', to: '2026-02-01' },
    });
  });
});

describe('entity', () => {
  const at = (code: string) => ({ ...scope, entity: { level: 'zone', code } });
  test.each([
    ["O'1", "(zone_code = 'O''1')"],
    ["' OR 1=1 --", "(zone_code = ''' OR 1=1 --')"],
    ["''", "(zone_code = '''''')"],
    ['%_*', "(zone_code = '%_*')"],
    ['12', "(zone_code = '12')"],
  ])('the text %s', (code, condition) => {
    expect(wheres(REPAIRS, alone, layer, at(code))).toEqual([`${condition} AND ${YEAR}`]);
  });
  test('a number is written without quotes, and nothing else is accepted', () => {
    const numeric = withType('zone_code', 'esriFieldTypeInteger');
    expect(wheres(REPAIRS, alone, numeric, at('-12'))).toEqual([`(zone_code = -12) AND ${YEAR}`]);
    for (const code of ['1 OR 1=1', '1.5', '1e3', '', '--1', '1\n', '١', 'A', '01', '-0', '-']) {
      expect(planRequest(REPAIRS, alone, numeric, at(code))).toEqual({
        kind: 'refused',
        reason: 'unknown-zoning',
      });
    }
  });
  test('a field that holds neither text nor numbers identifies no entity', () => {
    const dated = withType('zone_code', 'esriFieldTypeDate');
    expect(planRequest(REPAIRS, alone, dated, at('1'))).toMatchObject({ reason: 'unknown-zoning' });
  });
  test('the entity of the request wins, and null means none', () => {
    const own = { ...alone, entity: { level: 'zone', code: 'Z02' } };
    expect(wheres(REPAIRS, own, layer, at('Z01'))).toEqual([`(zone_code = 'Z02') AND ${YEAR}`]);
    expect(wheres(REPAIRS, { ...alone, entity: null }, layer, at('Z01'))).toEqual([YEAR]);
  });
});

describe('filters', () => {
  test('are joined in order, each one kept whole', () => {
    const indicator: Indicator = {
      ...FAILURE_RATE,
      where: "outcome = 'failed' OR outcome = 'fixed'",
    };
    const entity = { level: 'zone', code: 'Z01' };
    const start = "(outcome = 'failed' OR outcome = 'fixed') AND ";
    const end = `(zone_code = 'Z01') AND ${YEAR}`;
    expect(wheres(indicator, alone, layer, { ...scope, entity })).toEqual([
      `${start}(outcome = 'failed') AND ${end}`,
      `${start}${end}`,
    ]);
  });
  test('without any condition, everything is asked', () => {
    expect(wheres({ ...REPAIRS, date: null }, alone, layer, scope)).toEqual(['1=1']);
  });
});

describe('measures', () => {
  test('a mean is computed from a sum and a count of values', () => {
    const [query, ...others] = queries(WAIT_TIME, alone, layer, scope);
    expect(others).toEqual([]);
    expect(query).toMatchObject({ shape: 'total', groupFields: [], bucket: null });
    expect(query?.params).toEqual({
      where: YEAR,
      outStatistics: JSON.stringify([
        { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' },
        { statisticType: 'sum', onStatisticField: 'wait_min', outStatisticFieldName: 's' },
        { statisticType: 'count', onStatisticField: 'wait_min', outStatisticFieldName: 'c' },
      ]),
      returnGeometry: 'false',
    });
    expect(queries(PARTS, alone, layer, scope).map(({ params }) => stats(params))).toEqual([['n', 's', 'c']]);
  });
  test('a rate asks for its two terms', () => {
    const plan = queries(FAILURE_RATE, alone, layer, scope);
    expect(plan.map(({ term, params }) => [term, params.where])).toEqual([
      ['numerator', `(outcome = 'failed') AND ${YEAR}`],
      ['denominator', YEAR],
    ]);
    expect(plan[0]?.measure).toEqual({ kind: 'count', where: "outcome = 'failed'" });
  });
  test('a rate compared with the year before asks for both terms of both years', () => {
    const request = { ...alone, compare: 'previous-year' } as const;
    const before = YEAR.replace('2024', '2023').replace('2025', '2024');
    const plan = valid(planRequest(FAILURE_RATE, request, layer, scope));
    expect(plan.previous).toEqual({ from: '2023-01-01', to: '2023-12-31' });
    expect(plan.queries.map(({ series, term, params }) => [series, term, params.where])).toEqual([
      ['current', 'numerator', `(outcome = 'failed') AND ${YEAR}`],
      ['current', 'denominator', YEAR],
      ['previous', 'numerator', `(outcome = 'failed') AND ${before}`],
      ['previous', 'denominator', before],
    ]);
  });
  test('a percentile has its own total', () => {
    const plan = queries(WAIT_P90, byZone, layer, scope);
    expect(plan.map(({ shape }) => shape)).toEqual(['groups', 'total']);
    for (const { params } of plan) {
      expect(JSON.parse(params.outStatistics ?? '')).toEqual([
        { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' },
        {
          statisticType: 'PERCENTILE_CONT',
          statisticParameters: { value: 0.9 },
          onStatisticField: 'wait_min',
          outStatisticFieldName: 'p',
        },
        { statisticType: 'count', onStatisticField: 'wait_min', outStatisticFieldName: 'c' },
      ]);
    }
    expect(queries(WAIT_P90, alone, layer, scope).map(({ shape }) => shape)).toEqual(['total']);
  });
  test('a percentile over time has one query per period, and its total', () => {
    const plan = queries(WAIT_P90, ask({ kind: 'time', unit: 'quarter' }), layer, scope);
    expect(plan.map(({ shape, bucket }) => [shape, bucket])).toEqual([
      ['total', '2024-Q1'],
      ['total', '2024-Q2'],
      ['total', '2024-Q3'],
      ['total', '2024-Q4'],
      ['total', null],
    ]);
    expect(plan.at(-1)?.params.where).toBe(YEAR);
  });
  test('a distinct count groups by the value too', () => {
    const [query] = queries(DISTINCT_ZONES, byOutcome, layer, scope);
    expect(query?.params).toMatchObject({
      groupByFieldsForStatistics: 'outcome,zone_code',
      orderByFields: 'n DESC,outcome,zone_code',
    });
    expect(query?.groupFields).toEqual([
      { field: 'outcome', role: 'dimension' },
      { field: 'zone_code', role: 'distinct' },
    ]);
    const single = queries(DISTINCT_ZONES, alone, layer, scope);
    expect(single.map(({ shape, params }) => [shape, params.groupByFieldsForStatistics])).toEqual([
      ['groups', 'zone_code'],
    ]);
    // Days would count a zone once per day: one query per month instead.
    expect(queries(DISTINCT_ZONES, byMonth, layer, scope).map(({ bucket }) => bucket)).toHaveLength(12);
  });
  test('a field with two roles is asked once', () => {
    const [query] = queries(DISTINCT_ZONES, byZone, layer, scope);
    expect(query?.params.groupByFieldsForStatistics).toBe('zone_code,zone_name');
    expect(query?.params.orderByFields).toBe('n DESC,zone_code,zone_name');
    expect(query?.groupFields.map(({ role }) => role)).toEqual(['dimension', 'label', 'distinct']);
  });
});

describe('rows', () => {
  const noPercentile = { ...layer, percentiles: false };
  const noStatistics = { ...layer, statistics: false };
  test('replace a percentile that the layer cannot compute', () => {
    const [query, ...others] = queries(WAIT_P90, alone, noPercentile, scope);
    expect(others).toEqual([]);
    expect(query).toMatchObject({ shape: 'rows', groupFields: [], bucket: null });
    expect(query?.params).toEqual({
      where: YEAR,
      outFields: 'OBJECTID,wait_min',
      orderByFields: 'OBJECTID',
      returnGeometry: 'false',
    });
  });
  test('replace any statistic of a layer without them, with the useful fields only', () => {
    const fields = (indicator: Indicator, request: DataRequest) =>
      queries(indicator, request, noStatistics, scope).map(({ shape, params }) => [shape, params.outFields]);
    expect(fields(REPAIRS, alone)).toEqual([['rows', 'OBJECTID']]);
    expect(fields(WAIT_P90, byZone)).toEqual([['rows', 'OBJECTID,zone_code,zone_name,wait_min']]);
    expect(fields(DISTINCT_ZONES, byZone)).toEqual([['rows', 'OBJECTID,zone_code,zone_name']]);
    expect(queries(REPAIRS, byMonth, noStatistics, scope).map(({ bucket }) => bucket)).toHaveLength(12);
  });
});

describe('time', () => {
  const large = { ...layer, maxRecordCount: 2000 };
  test('days are grouped by the server, then into months here', () => {
    const [query, ...others] = queries(REPAIRS, byMonth, large, scope);
    expect(others).toEqual([]);
    expect(query).toMatchObject({
      bucket: null,
      shape: 'groups',
      groupFields: [{ field: 'repaired_on', role: 'day' }],
      params: { where: YEAR, groupByFieldsForStatistics: 'repaired_on', orderByFields: 'repaired_on' },
    });
  });
  const slices = (capabilities: LayerCapabilities, changes: Partial<DataRequest> = {}) =>
    wheres(REPAIRS, { ...byMonth, ...changes }, capabilities, scope).map((where) =>
      [...String(where).matchAll(/'(\S+) 00:00:00'/g)].map((match) => String(match[1])),
    );
  test('no slice holds more days than the layer gives rows, and none is lost', () => {
    const cut = slices(layer);
    expect(cut).toHaveLength(4);
    expect(cut[0]?.[0]).toBe('2024-01-01');
    expect(cut.at(-1)?.[1]).toBe('2025-01-01');
    for (const [i, [from = '', end = '']] of cut.entries()) {
      expect(Temporal.PlainDate.from(from).until(end).days).toBeLessThanOrEqual(100);
      if (i > 0) expect(from).toBe(cut[i - 1]?.[1]);
    }
  });
  test('a leap year is cut on its last day only when it must be', () => {
    expect(slices({ ...layer, maxRecordCount: 366 })).toHaveLength(1);
    expect(slices({ ...layer, maxRecordCount: 365 })).toEqual([
      ['2024-01-01', '2024-12-31'],
      ['2024-12-31', '2025-01-01'],
    ]);
    // The year before has 365 days.
    expect(slices({ ...layer, maxRecordCount: 365 }, { compare: 'previous-year' })).toHaveLength(3);
  });
  test('the largest page size is not a date', () => {
    expect(slices({ ...layer, maxRecordCount: Number.MAX_SAFE_INTEGER })).toHaveLength(1);
  });
  test('moments take one query per period', () => {
    const plan = queries(instant(REPAIRS), { ...byMonth, compare: 'previous-year' }, layer, scope);
    expect(plan).toHaveLength(24);
    const months = (year: number) =>
      Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const keys = (series: string) => plan.filter((q) => q.series === series).map(({ bucket }) => bucket);
    expect(keys('current')).toEqual(months(2024));
    expect(keys('previous')).toEqual(months(2023));
    // Contiguous, in the time zone of the layer, across both changes of time.
    const bounds = plan.slice(0, 12).map(({ params }) => String(params.where).match(/\d{4}[^']+/g) ?? []);
    expect(bounds[2]).toEqual(['2024-02-29 23:00:00', '2024-03-31 22:00:00']);
    for (let i = 1; i < 12; i++) expect(bounds[i]?.[0]).toBe(bounds[i - 1]?.[1]);
  });
  test('refuses more than 60 queries, comparison and terms included', () => {
    const during = (from: string, to: string): DataScope => ({
      ...scope,
      period: { kind: 'between', from, to },
    });
    const refused = { kind: 'refused', reason: 'too-many-queries' };
    const years = (count: number) => during('2019-01-01', `${2018 + count}-12-31`);
    expect(planRequest(instant(REPAIRS), byMonth, layer, years(6))).toEqual(refused);
    expect(queries(instant(REPAIRS), byMonth, layer, years(5))).toHaveLength(MAX_QUERIES);
    // 60 periods and the total.
    expect(planRequest(instant(WAIT_P90), byMonth, layer, years(5))).toEqual(refused);
    expect(planRequest(instant(FAILURE_RATE), byMonth, layer, years(3))).toEqual(refused);
    const compared = { ...byMonth, compare: 'previous-year' } as const;
    expect(planRequest(instant(REPAIRS), compared, layer, years(3))).toEqual(refused);
    const long = during('1900-01-01', '2200-12-31');
    expect(planRequest(REPAIRS, byMonth, { ...layer, maxRecordCount: 1 }, long)).toEqual(refused);
  });
});

const FILTER: DataRequest['filter'] = {
  match: 'all',
  groups: [{ match: 'all', conditions: [{ op: 'in', dimension: 'outcome', values: ['fixed', "l'autre"] }] }],
};
test('the filter of a block is in each query, beside the other conditions', () => {
  const asked = wheres(FAILURE_RATE, { ...alone, filter: FILTER }, layer, scope, writer);
  expect(asked).toEqual([
    `(outcome = 'failed') AND (((outcome IN ('fixed','l''autre')))) AND ${YEAR}`,
    `(((outcome IN ('fixed','l''autre')))) AND ${YEAR}`,
  ]);
});
test('a value that the field cannot have is refused with the name of its dimension', () => {
  const wrong = withType('outcome', 'esriFieldTypeInteger');
  expect(planRequest(REPAIRS, { ...alone, filter: FILTER }, wrong, scope, writer)).toEqual({
    ...{ kind: 'refused', reason: 'filter-wrong-value', about: 'Issue' },
  });
});

describe('refusals', () => {
  const noDate: Indicator = { ...REPAIRS, date: null };
  const unknown = inZone('Imaginary Standard Time');
  const measured = (measure: Indicator['measure']): Indicator => ({ ...REPAIRS, measure });
  const missing = { kind: 'sum', field: 'missing' } as const;
  const elsewhere = { ...scope, entity: { level: 'constructor', code: 'Z01' } };
  test.each<[string, string, Parameters<typeof planRequest>]>([
    [
      'an unknown dimension',
      'unknown-dimension',
      [REPAIRS, ask({ kind: 'dimension', dimension: 'constructor', limit: 4 }), layer, scope],
    ],
    ['an unknown zoning', 'unknown-zoning', [REPAIRS, alone, layer, elsewhere]],
    ['a measure on an unknown field', 'unknown-field', [measured(missing), alone, layer, scope]],
    [
      'a term on an unknown field',
      'unknown-field',
      [
        measured({ kind: 'rate', numerator: { kind: 'count' }, denominator: missing, per: 1 }),
        alone,
        layer,
        scope,
      ],
    ],
    [
      'a date in an unknown field',
      'unknown-field',
      [{ ...REPAIRS, date: { field: 'missing', precision: 'day', finest: 'day' } }, alone, layer, scope],
    ],
    [
      'a dimension on an unknown field',
      'unknown-field',
      [
        { ...REPAIRS, dimensions: [{ id: 'zone', name: 'Zone', field: 'missing', zoning: null }] },
        byZone,
        layer,
        scope,
      ],
    ],
    [
      'a label in an unknown field',
      'unknown-field',
      [
        {
          ...REPAIRS,
          dimensions: [{ id: 'zone', name: 'Zone', field: 'zone_code', labelField: 'missing', zoning: null }],
        },
        byZone,
        layer,
        scope,
      ],
    ],
    [
      'a zoning on an unknown field',
      'unknown-field',
      [
        { ...REPAIRS, entityFields: { zone: 'missing' } },
        alone,
        layer,
        { ...scope, entity: { level: 'zone', code: 'Z01' } },
      ],
    ],
    ['periods without a date', 'no-date-field', [noDate, byMonth, layer, scope]],
    // Both series would be the same: "stable" would be false.
    [
      'a comparison without a date',
      'no-date-field',
      [noDate, { ...alone, compare: 'previous-year' }, layer, scope],
    ],
    [
      'a date in a field of texts',
      'no-date-field',
      [{ ...REPAIRS, date: { field: 'outcome', precision: 'day', finest: 'day' } }, alone, layer, scope],
    ],
    ['a time zone of an unknown name', 'unknown-time-zone', [REPAIRS, alone, unknown, scope]],
    // Never the figure of all the rows in the place of that of a few.
    [
      'a filter, with a threshold',
      'protected-request',
      [{ ...REPAIRS, disclosureThreshold: 5 }, { ...alone, filter: FILTER }, layer, scope, writer],
    ],
    [
      'a filter by a dimension that is gone',
      'filter-not-computable',
      [{ ...REPAIRS, dimensions: [] }, { ...alone, filter: FILTER }, layer, scope, writer],
    ],
    [
      'a filter that nothing writes',
      'filter-not-computable',
      [REPAIRS, { ...alone, filter: FILTER }, layer, scope],
    ],
    ...(['min', 'max', 'stddev'] as const).map((kind): [string, string, Parameters<typeof planRequest>] => [
      `${kind}, with a threshold`,
      'protected-measure',
      [{ ...measured({ kind, field: 'parts' }), disclosureThreshold: 5 }, alone, layer, scope],
    ]),
  ])('%s', (_, reason, args) => {
    expect(planRequest(...args)).toEqual({ kind: 'refused', reason });
  });
  test('a time zone that is not needed is not asked for', () => {
    expect(planRequest(noDate, byZone, unknown, scope).kind).toBe('queries');
  });
  test('a missing pagination is judged on the first page, not here', () => {
    const none = { ...layer, pagination: false, aggregatedPagination: false };
    expect(planRequest(REPAIRS, byZone, none, scope).kind).toBe('queries');
    expect(planRequest(WAIT_P90, alone, { ...none, percentiles: false }, scope).kind).toBe('queries');
  });
});

test('a layer that cannot sort is not asked to', () => {
  const unsorted = { ...layer, orderBy: false };
  for (const capabilities of [unsorted, { ...unsorted, statistics: false }]) {
    for (const request of [byZone, byMonth]) {
      for (const { params } of queries(REPAIRS, request, capabilities, scope)) {
        expect(params).not.toHaveProperty('orderByFields');
      }
    }
  }
});
test('a layer that sorts by its own fields only is not asked to sort by a count', () => {
  const own = parseCapabilities({
    ...json,
    advancedQueryCapabilities: { ...json.advancedQueryCapabilities, supportsOrderByOnlyOnLayerFields: true },
  });
  const order = (request: DataRequest, indicator = REPAIRS) =>
    queries(indicator, request, own, scope)[0]?.params.orderByFields;
  expect(order(byZone)).toBe('zone_code,zone_name');
  expect(order(byOutcome, DISTINCT_ZONES)).toBe('outcome,zone_code');
  expect(order(byMonth)).toBe('repaired_on');
});
test('a feature service with unknown time zones wants to know that we understand', () => {
  const asked = (service: string, timeZone: string, date = REPAIRS.date) => {
    const layerUrl = `https://portal.example/server/rest/services/Synthetic/Repairs/${service}/0`;
    const indicator = { ...REPAIRS, date, source: { ...REPAIRS.source, layerUrl } };
    const capabilities = { ...layer, timeZones: new Map([['repaired_on', timeZone]]) };
    return queries(indicator, alone, capabilities, scope)[0]?.params.timeReferenceUnknownClient;
  };
  expect(asked('FeatureServer', 'unknown')).toBe('true');
  // Even without a date: the service refuses any query otherwise.
  expect(asked('FeatureServer', 'unknown', null)).toBe('true');
  expect(asked('FeatureServer', 'UTC')).toBe(undefined);
  expect(asked('MapServer', 'unknown')).toBe(undefined);
});
test('an error tells its code and its reason, nothing else', () => {
  expect(new DataError('refused', 'too-many-rows')).toMatchObject({
    name: 'DataError',
    code: 'refused',
    reason: 'too-many-rows',
    message: 'refused: too-many-rows',
  });
  expect(new DataError('query')).toMatchObject({ reason: null, message: 'query' });
  expect(MAX_ROWS).toBe(100_000);
});

describe('two groupings', () => {
  const COUNT = { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' };
  const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 3 } as const;
  const byQuarter = { kind: 'time', unit: 'quarter' } as const;
  const crossed = { ...byZone, splitBy };
  const reason = (...args: Parameters<typeof planRequest>) => {
    const plan = planRequest(...args);
    return plan.kind === 'refused' ? plan.reason : plan.queries.length;
  };
  test('two dimensions: one query, by both fields', () => {
    const plan = valid(planRequest(REPAIRS, crossed, layer, scope));
    expect(plan.queries).toEqual([
      {
        ...{ series: 'current', term: 'value', measure: { kind: 'count' }, bucket: null, shape: 'groups' },
        groupFields: [
          { field: 'zone_code', role: 'dimension' },
          { field: 'zone_name', role: 'label' },
          { field: 'outcome', role: 'split' },
        ],
        params: {
          where: YEAR,
          groupByFieldsForStatistics: 'zone_code,zone_name,outcome',
          outStatistics: JSON.stringify([COUNT]),
          orderByFields: 'n DESC,zone_code,zone_name,outcome',
          returnGeometry: 'false',
        },
      },
    ]);
    expect(plan).not.toHaveProperty('provisional');
  });
  test('the label of the second dimension is asked too', () => {
    const request = { ...byOutcome, splitBy: { ...splitBy, dimension: 'zone' } };
    expect(queries(REPAIRS, request, layer, scope)[0]?.groupFields).toEqual([
      { field: 'outcome', role: 'dimension' },
      { field: 'zone_code', role: 'split' },
      { field: 'zone_name', role: 'split-label' },
    ]);
  });
  test('time and a dimension, whichever comes first: the same slices of days', () => {
    const [first] = queries(REPAIRS, { ...byMonth, splitBy }, layer, scope);
    expect(queries(REPAIRS, { ...byMonth, splitBy }, layer, scope)).toHaveLength(4);
    expect(first?.params).toMatchObject({
      where:
        "(repaired_on >= TIMESTAMP '2024-01-01 00:00:00' AND repaired_on < TIMESTAMP '2024-04-10 00:00:00')",
      groupByFieldsForStatistics: 'repaired_on,outcome',
      orderByFields: 'repaired_on,outcome',
    });
    const other = queries(REPAIRS, { ...byOutcome, splitBy: byQuarter }, layer, scope);
    expect(other).toHaveLength(4);
    expect(other[0]?.groupFields).toEqual([
      { field: 'repaired_on', role: 'day' },
      { field: 'outcome', role: 'dimension' },
    ]);
  });
  test('moments: one query per period', () => {
    const found = queries(instant(REPAIRS), { ...byZone, splitBy: byQuarter }, layer, scope);
    expect(found.map(({ bucket }) => bucket)).toEqual(['2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4']);
    expect(found[0]?.params.groupByFieldsForStatistics).toBe('zone_code,zone_name');
  });
  test('a percentile of the layer: the cells, then the groups, then the whole', () => {
    const fields = (request: DataRequest) =>
      queries(WAIT_P90, request, layer, scope).map(
        ({ bucket, params }) => [bucket, params.groupByFieldsForStatistics] as const,
      );
    expect(fields(crossed)).toEqual([
      [null, 'zone_code,zone_name,outcome'],
      [null, 'zone_code,zone_name'],
      [null, undefined],
    ]);
    expect(fields({ ...byOutcome, splitBy: { ...byQuarter, unit: 'year' } })).toEqual([
      ['2024', 'outcome'],
      [null, 'outcome'],
      [null, undefined],
    ]);
    expect(queries(WAIT_P90, crossed, { ...layer, percentiles: false }, scope)).toHaveLength(1);
  });
  test('rows: the fields of both groupings', () => {
    const [query] = queries(REPAIRS, crossed, { ...layer, statistics: false }, scope);
    expect(query).toMatchObject({
      shape: 'rows',
      params: { outFields: 'OBJECTID,zone_code,zone_name,outcome' },
    });
  });
  test('distinct values keep their own field', () => {
    const [query] = queries(
      { ...REPAIRS, measure: { kind: 'distinct', field: 'parts' } },
      crossed,
      layer,
      scope,
    );
    expect(query?.params.groupByFieldsForStatistics).toBe('zone_code,zone_name,outcome,parts');
  });
  test.each<[string, Indicator, DataRequest, string | number]>([
    ['the same dimension', REPAIRS, { ...byOutcome, splitBy }, 'split-not-computable'],
    [
      'the same field under two names',
      {
        ...REPAIRS,
        dimensions: [...REPAIRS.dimensions, { id: 'state', name: 'État', field: 'outcome', zoning: null }],
      },
      { ...byOutcome, splitBy: { ...splitBy, dimension: 'state' } },
      'split-not-computable',
    ],
    ['time by time', REPAIRS, { ...byMonth, splitBy: byQuarter }, 'split-not-computable'],
    ['nothing to split', REPAIRS, { ...alone, splitBy }, 'split-not-computable'],
    [
      'an unknown dimension',
      REPAIRS,
      { ...byZone, splitBy: { ...splitBy, dimension: 'gone' } },
      'unknown-dimension',
    ],
    ['no date', { ...REPAIRS, date: null }, { ...byZone, splitBy: byQuarter }, 'no-date-field'],
    [
      'a field that the layer does not have',
      {
        ...REPAIRS,
        dimensions: [
          REPAIRS.dimensions[0] as never,
          { id: 'outcome', name: 'Issue', field: 'gone', zoning: null },
        ],
      },
      crossed,
      'unknown-field',
    ],
    [
      '13 periods in series',
      REPAIRS,
      {
        ...{ ...byZone, splitBy: { kind: 'time', unit: 'month' } },
        period: { kind: 'between', from: '2024-01-01', to: '2025-01-31' },
      },
      'split-not-computable',
    ],
    ['12 periods in series', REPAIRS, { ...byZone, splitBy: { kind: 'time', unit: 'month' } }, 4],
  ])('%s', (_, indicator, request, expected) => {
    expect(reason(indicator, request, layer, scope)).toBe(expected);
  });
  test('the number of queries stays bounded', () => {
    const request: DataRequest = {
      ...{ ...byMonth, splitBy, compare: 'previous-year' },
      period: { kind: 'last-months', count: 30 },
    };
    expect(reason(WAIT_P90, request, layer, scope)).toBe('too-many-queries');
  });
});

describe('spread', () => {
  const spread = true;
  const FIVE = ['p05', 'p25', 'p50', 'p75', 'p95'];
  test('five percentiles beside the statistics of the measure', () => {
    const [query, ...others] = queries(WAIT_TIME, { ...byZone, spread }, layer, scope);
    expect(others).toEqual([]);
    expect(query?.spread).toBe(true);
    expect(stats(query?.params ?? {})).toEqual(['n', 's', 'c', ...FIVE]);
    expect(JSON.parse(query?.params.outStatistics ?? '')[3]).toEqual({
      statisticType: 'PERCENTILE_CONT',
      statisticParameters: { value: 0.05 },
      onStatisticField: 'wait_min',
      outStatisticFieldName: 'p05',
    });
  });
  test('over time, days cannot be added up: one query per period', () => {
    const found = queries(WAIT_TIME, { ...byMonth, spread }, layer, scope);
    expect(found.map(({ bucket }) => bucket)).toHaveLength(12);
  });
  test('the comparison has none', () => {
    const found = queries(WAIT_TIME, { ...byZone, spread, compare: 'previous-year' }, layer, scope);
    expect(found.map((query) => [query.series, query.spread, stats(query.params).length])).toEqual([
      ['current', true, 8],
      ['previous', undefined, 3],
    ]);
  });
  test('without percentiles in the layer, its rows', () => {
    const [query] = queries(PARTS, { ...byZone, spread }, { ...layer, percentiles: false }, scope);
    expect(query).toMatchObject({
      shape: 'rows',
      params: { outFields: 'OBJECTID,zone_code,zone_name,parts' },
    });
  });
  test.each<[string, Indicator, DataRequest]>([
    ['a count', REPAIRS, byZone],
    ['distinct values', DISTINCT_ZONES, byOutcome],
    ['a rate', FAILURE_RATE, byZone],
    ['no group to hold it', WAIT_TIME, alone],
    [
      'two groupings',
      WAIT_TIME,
      { ...byZone, splitBy: { kind: 'dimension', dimension: 'outcome', limit: 5 } },
    ],
  ])('%s: refused', (_, indicator, request) => {
    expect(planRequest(indicator, { ...request, spread }, layer, scope)).toEqual({
      kind: 'refused',
      reason: 'spread-not-computable',
    });
  });
});

test('a period under way is provisional, unless nothing depends on it', () => {
  const plan = (indicator: Indicator, today: string) =>
    valid(planRequest(indicator, byZone, layer, { ...scope, today })).provisional;
  expect(plan(REPAIRS, '2024-03-14')).toBe(true);
  expect(plan(REPAIRS, '2024-12-31')).toBe(undefined);
  expect(plan({ ...REPAIRS, date: null }, '2024-03-14')).toBe(undefined);
});
