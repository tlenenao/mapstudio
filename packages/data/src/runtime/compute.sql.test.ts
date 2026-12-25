/**
 * Runs the planned queries on the synthetic rows in PostgreSQL, then compares the result with another statement,
 * written by hand, that computes the crossed table at once. The dates are stored in the time zone of the layer.
 */
import { type DataRequest, dataResultSchema, type Indicator, neutralRequest } from '@mapstudio/core';
import { beforeAll, expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../../../server/src/testing/database.ts';
import { parseCapabilities } from '../planner/capabilities.ts';
import { type DataScope, type PlannedQuery, planRequest } from '../planner/plan.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import type { LayerRow } from '../testing/layer.ts';
import { buildRequest, type RequestSpec, replayFetch } from '../testing/recording.ts';
import { RECORDINGS, requests } from '../testing/synthetic.ts';
import { compute, type Table } from './compute.ts';

const recorded = async (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return (await replayFetch(RECORDINGS)(buildRequest(spec, 'https://portal.example'))).json();
};
const layer = parseCapabilities(await recorded('layer'));
const pages = await Promise.all(['page-1', 'page-2', 'page-3'].map(recorded));
const repairs: LayerRow[] = pages.flatMap((page) =>
  page.features.map((feature: { attributes: LayerRow }) => feature.attributes),
);
const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'Europe/Berlin',
};
const zone = (limit: number) => ({ kind: 'dimension', dimension: 'zone', limit }) as const;
const outcome = (limit: number) => ({ kind: 'dimension', dimension: 'outcome', limit }) as const;
const time = (unit: 'month' | 'quarter') => ({ kind: 'time', unit }) as const;
const QUARTER = `to_char(repaired_on, 'YYYY"-Q"Q')`;
const MONTH = `to_char(repaired_on, 'YYYY-MM')`;
const ZONE = `coalesce(zone_code, '__none__')`;

type Case = {
  name: string;
  indicator: Indicator;
  request: Pick<DataRequest, 'groupBy' | 'splitBy'> & Partial<DataRequest>;
  row: string;
  column: string;
  value: string;
  from?: string;
};
const cases: Case[] = [
  {
    name: 'repairs by zone and outcome',
    indicator: REPAIRS,
    request: { groupBy: zone(7), splitBy: outcome(3) },
    ...{ row: ZONE, column: 'outcome', value: 'count(*)' },
  },
  {
    name: 'parts by month and outcome',
    indicator: PARTS,
    request: { groupBy: time('month'), splitBy: outcome(3) },
    ...{ row: MONTH, column: 'outcome', value: 'sum(parts)' },
  },
  {
    name: 'mean wait by zone and quarter, the smallest zones together',
    indicator: WAIT_TIME,
    request: { groupBy: zone(4), splitBy: time('quarter') },
    row: `case when zone_code in (
      select zone_code from layer group by zone_code order by count(*) desc, zone_code limit 3
    ) then zone_code else '__others__' end`,
    ...{ column: QUARTER, value: 'avg(wait_min)' },
  },
  {
    name: 'failure rate by quarter and zone, the smallest zones together',
    indicator: FAILURE_RATE,
    request: { groupBy: time('quarter'), splitBy: zone(3) },
    row: QUARTER,
    column: `case when zone_code in (
      select zone_code from layer group by zone_code order by count(*) desc, zone_code limit 2
    ) then zone_code else '__others__' end`,
    value: `100.0 * count(*) filter (where outcome = 'failed') / count(*)`,
  },
  {
    name: 'ninth decile of the wait by outcome and zone',
    indicator: WAIT_P90,
    request: { groupBy: outcome(3), splitBy: zone(7) },
    ...{ row: 'outcome', column: ZONE },
    value: 'percentile_cont(0.9) within group (order by wait_min)',
  },
];

describeWithDatabase('crossed requests against PostgreSQL', () => {
  const context = useDatabase(false);
  let pool: ReturnType<typeof context.open>['pool'];
  beforeAll(async () => {
    pool = context.open().pool;
    await pool.query(
      'create table layer (objectid int, zone_code text, zone_name text, outcome text, parts int, wait_min float8, repaired_on timestamp)',
    );
    await pool.query(
      `insert into layer select "OBJECTID", zone_code, zone_name, outcome, parts, wait_min,
        to_timestamp(repaired_on / 1000) at time zone 'UTC'
      from json_to_recordset($1) as r("OBJECTID" int, zone_code text, zone_name text, outcome text, parts int,
        wait_min float8, repaired_on bigint)`,
      [JSON.stringify(repairs)],
    );
  });

  async function answer({ params }: PlannedQuery): Promise<Table> {
    const statistics = JSON.parse(params.outStatistics ?? '[]').map(
      (one: {
        statisticType: string;
        onStatisticField: string;
        outStatisticFieldName: string;
        statisticParameters?: { value: number };
      }) => {
        const { statisticType, onStatisticField: field, outStatisticFieldName: name } = one;
        return statisticType === 'PERCENTILE_CONT'
          ? `percentile_cont(${one.statisticParameters?.value}) within group (order by ${field}) as ${name}`
          : `${statisticType}(${field}) as ${name}`;
      },
    );
    const groups = params.groupByFieldsForStatistics;
    // The layer gives its dates in milliseconds.
    const columns = (groups?.split(',') ?? []).map((field) =>
      field === 'repaired_on' ? `(extract(epoch from repaired_on) * 1000)::float8 as ${field}` : field,
    );
    const { rows } = await pool.query(
      `select ${[...columns, ...statistics].join(', ')} from layer where ${params.where}
      ${groups ? `group by ${groups}` : ''}`,
    );
    return rows;
  }
  async function resultOf(indicator: Indicator, changes: Partial<DataRequest>) {
    const request: DataRequest = {
      ...{ ...neutralRequest(), indicator: 'repairs@1', groupBy: zone(7), compare: 'none', ...changes },
    };
    const plan = planRequest(indicator, request, layer, scope);
    if (plan.kind !== 'queries') throw new Error(plan.reason);
    const tables = await Promise.all(plan.queries.map(answer));
    const input = {
      indicator,
      request,
      plan,
      tables,
      updatedAt: null,
      queriedAt: '2026-01-15T10:00:00.000Z',
    };
    return dataResultSchema.parse(compute(input));
  }

  test.each(cases)('$name', async ({ indicator, request, row, column, value }) => {
    const { series = [], points } = await resultOf(indicator, request);
    const { rows } = await pool.query(
      `select r, c, ${value} as value from (select *, ${row} as r, ${column} as c from layer) as cells
      group by r, c`,
    );
    const expected = new Map(rows.map((cell) => [`${cell.r} ${cell.c}`, cell.value]));
    const found = new Set<string>();
    for (const { key, points: cells } of series)
      for (const cell of cells) {
        const direct = expected.get(`${cell.key} ${key}`);
        found.add(`${cell.key} ${key}`);
        const empty = indicator.additivity === 'sum' ? 0 : null;
        expect([key, cell.key, cell.value]).toEqual([
          ...[key, cell.key, direct == null ? empty : expect.closeTo(Number(direct), 9)],
        ]);
      }
    // Every group of the database has its cell.
    expect([...expected.keys()].filter((cell) => !found.has(cell))).toEqual([]);

    const alone = await pool.query(
      `select r, ${value} as value from (select *, ${row} as r from layer) as groups group by r`,
    );
    expect(points.map((point) => [point.key, point.value]).sort()).toEqual(
      alone.rows.map((group) => [group.r, expect.closeTo(Number(group.value), 9)]).sort(),
    );
  });
  test('the spread of the wait, by zone', async () => {
    const { points } = await resultOf(WAIT_TIME, { spread: true });
    const { rows } = await pool.query(
      `select ${ZONE} as r, percentile_cont(array[0.05, 0.25, 0.5, 0.75, 0.95])
        within group (order by wait_min) as five from layer group by r`,
    );
    for (const { r, five } of rows) {
      const { low, q1, median, q3, high } = points.find(({ key }) => key === r)?.spread ?? {};
      expect([low, q1, median, q3, high]).toEqual(five.map((one: number) => expect.closeTo(one, 9)));
    }
  });
});
