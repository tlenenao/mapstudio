/**
 * Runs planned queries on the synthetic rows, in SQLite, and compares the figures with a direct computation.
 * The dates are stored as texts in the time zone of the layer: SQLite has no TIMESTAMP literal, so that word is
 * removed. This checks the conditions and the grouping, not how an ArcGIS server reads them.
 */
import { DatabaseSync } from 'node:sqlite';
import { bucketsOf, type DataRequest, type DayRange, type Indicator, neutralRequest } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { buildRequest, type RequestSpec, replayFetch } from '../testing/recording.ts';
import { RECORDINGS, requests } from '../testing/synthetic.ts';
import { parseCapabilities } from './capabilities.ts';
import { type DataScope, type PlannedQuery, planRequest } from './plan.ts';

type Row = {
  OBJECTID: number;
  zone_code: string | null;
  outcome: string;
  parts: number;
  wait_min: number | null;
  repaired_on: number;
};
type Answer = Record<string, string | number | null>;

const replay = replayFetch(RECORDINGS);
const recorded = async (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return (await replay(buildRequest(spec, 'https://portal.example'))).json();
};
const json = await recorded('layer');
const pages = await Promise.all(['page-1', 'page-2', 'page-3'].map(recorded));
const days: Row[] = pages.flatMap((page) => page.features.map((f: { attributes: Row }) => f.attributes));
// The same repairs at any time of their day, for the indicators of moments.
const moments = days.map((row) => ({
  ...row,
  repaired_on: row.repaired_on + ((row.OBJECTID * 397) % 1440) * 60_000,
}));

const localTime = (moment: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(moment).toZonedDateTimeISO(zone).toPlainDateTime();

function serverOf(rows: Row[], zone: string) {
  const database = new DatabaseSync(':memory:');
  database.exec(
    'CREATE TABLE layer (OBJECTID INT, zone_code TEXT, zone_name TEXT, outcome TEXT, parts INT, wait_min REAL, repaired_on TEXT)',
  );
  database.aggregate('percentile_cont', {
    start: '',
    step: (values, value) => (value === null ? values : `${values} ${value}`),
    result: (values) => percentile(String(values).split(' ').filter(Boolean).map(Number)),
  });
  const insert = database.prepare('INSERT INTO layer VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const row of rows) {
    const date = localTime(row.repaired_on, zone).toString({ smallestUnit: 'second' }).replace('T', ' ');
    insert.run(row.OBJECTID, row.zone_code, row.zone_code, row.outcome, row.parts, row.wait_min, date);
  }
  return ({ params }: PlannedQuery): Answer[] => {
    const { where = '', outStatistics = '[]', groupByFieldsForStatistics: groups, orderByFields } = params;
    const statistics = JSON.parse(outStatistics).map(
      (s: Record<string, string>) =>
        `${s.statisticType}(${s.onStatisticField}) AS ${s.outStatisticFieldName}`,
    );
    const columns = params.outFields ?? [groups, ...statistics].filter(Boolean).join(', ');
    const sql = [
      `SELECT ${columns} FROM layer WHERE ${where.replaceAll('TIMESTAMP ', '')}`,
      groups && `GROUP BY ${groups}`,
      orderByFields && `ORDER BY ${orderByFields}`,
    ];
    return database.prepare(sql.filter(Boolean).join(' ')).all() as Answer[];
  };
}
function percentile(values: number[], p = 0.9): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const position = p * (sorted.length - 1);
  const low = sorted[Math.floor(position)];
  const high = sorted[Math.ceil(position)];
  return low === undefined || high === undefined ? null : low + (high - low) * (position % 1);
}

const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};
const byMonth = { kind: 'time', unit: 'month' } as const;
const ask = (groupBy: DataRequest['groupBy'], compare: DataRequest['compare'] = 'none'): DataRequest => ({
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy,
  compare,
});
const layerIn = (timeZone: string) =>
  parseCapabilities({ ...json, dateFieldsTimeReference: { timeZoneIANA: timeZone } });
const layer = layerIn('UTC');
function planned(...args: Parameters<typeof planRequest>) {
  const plan = planRequest(...args);
  if (plan.kind !== 'queries') throw new Error(plan.reason);
  return plan;
}

const within = (rows: Row[], { from, to }: DayRange, zone = 'UTC') =>
  rows.filter((row) => {
    const day = localTime(row.repaired_on, zone).toPlainDate().toString();
    return from <= day && day <= to;
  });
const total = (values: (number | null)[]) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
const column = (answers: Answer[], name: string) => total(answers.map((answer) => Number(answer[name])));

test('by zone, with the group that has no zone', () => {
  const run = serverOf(days, 'UTC');
  const { queries } = planned(PARTS, ask({ kind: 'dimension', dimension: 'zone', limit: 4 }), layer, scope);
  const answers = queries.flatMap(run);
  expect(answers).toHaveLength(7);
  for (const { zone_code, n, s } of answers) {
    const rows = days.filter((row) => row.zone_code === zone_code);
    expect([zone_code, n, s]).toEqual([zone_code, rows.length, total(rows.map(({ parts }) => parts))]);
  }
  expect([column(answers, 'n'), column(answers, 's')]).toEqual([240, 291]);
});
test('days cut into slices, then grouped into months', () => {
  const run = serverOf(days, 'UTC');
  const { queries, period } = planned(WAIT_TIME, ask(byMonth), layer, scope);
  expect(queries).toHaveLength(4);
  const answers = queries.flatMap(run);
  for (const { key, ...range } of bucketsOf(period, 'month')) {
    const waits = within(days, range).flatMap(({ wait_min }) => wait_min ?? []);
    const month = answers.filter(({ repaired_on }) => String(repaired_on).startsWith(key));
    expect([key, column(month, 's'), column(month, 'c')]).toEqual([key, total(waits), waits.length]);
  }
  expect(column(answers, 'n')).toBe(240);
});
test.each(['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo'])(
  'moments of a layer in %s, cut into the months of the configured zone',
  (zone) => {
    const run = serverOf(moments, zone);
    const indicator: Indicator = {
      ...REPAIRS,
      date: { field: 'repaired_on', precision: 'instant', finest: 'day' },
    };
    const { queries, period } = planned(indicator, ask(byMonth), layerIn(zone), scope);
    const counts = queries.map((query) => run(query)[0]?.n);
    expect(counts).toEqual(
      bucketsOf(period, 'month').map((range) => within(moments, range, 'Europe/Berlin').length),
    );
  },
);
test('a rate of one zone, under a filter that contains OR and a quote', () => {
  const quoted = days.map((row) => (row.zone_code === 'Z06' ? { ...row, zone_code: "O'6" } : row));
  const indicator = { ...FAILURE_RATE, where: "outcome = 'failed' OR outcome = 'fixed'" };
  const entity = { level: 'zone', code: "O'6" };
  const { queries } = planned(indicator, ask({ kind: 'none' }), layer, { ...scope, entity });
  const here = quoted.filter((row) => row.zone_code === "O'6" && row.outcome !== 'replaced');
  const counts = queries.map((query) => serverOf(quoted, 'UTC')(query)[0]?.n);
  expect(counts).toEqual([here.filter((row) => row.outcome === 'failed').length, here.length]);
  expect(counts[0]).toBe(5);
});
test('a year under way, against the same days of the year before', () => {
  const run = serverOf(days, 'UTC');
  const request = { ...ask(byMonth, 'previous-year'), period: { kind: 'year', year: 2025 } } as const;
  const { queries } = planned(REPAIRS, request, layer, { ...scope, today: '2025-05-14' });
  const count = (series: string) =>
    column(
      queries.filter((query) => query.series === series).flatMap((query) => run(query)),
      'n',
    );
  expect(count('current')).toBe(0);
  expect(count('previous')).toBe(within(days, { from: '2024-01-01', to: '2024-05-14' }).length);
});
test('distinct values, by outcome', () => {
  const indicator: Indicator = { ...REPAIRS, measure: { kind: 'distinct', field: 'zone_code' } };
  const request = ask({ kind: 'dimension', dimension: 'outcome', limit: 4 });
  const answers = planned(indicator, request, layer, scope).queries.flatMap(serverOf(days, 'UTC'));
  for (const outcome of ['fixed', 'replaced', 'failed']) {
    const zones = days.filter((row) => row.outcome === outcome).map((row) => row.zone_code);
    const found = answers.filter((answer) => answer.outcome === outcome).map((answer) => answer.zone_code);
    expect(new Set(found)).toEqual(new Set(zones));
    expect(found).toHaveLength(new Set(zones).size);
  }
});
test('a percentile, computed by the layer or from its rows', () => {
  const run = serverOf(days, 'UTC');
  const [query] = planned(WAIT_P90, ask({ kind: 'none' }), layer, scope).queries.map(run);
  expect(query?.[0]).toEqual({ n: 240, p: expect.closeTo(19.775, 9), c: 220 });
  const plan = planned(WAIT_P90, ask({ kind: 'none' }), { ...layer, percentiles: false }, scope);
  const waits = plan.queries
    .flatMap(run)
    .flatMap(({ wait_min }) => (wait_min === null ? [] : Number(wait_min)));
  expect(percentile(waits)).toBeCloseTo(19.775, 9);
});
