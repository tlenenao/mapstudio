import { type DataRequest, dataResultSchema, type Indicator, neutralRequest } from '@mapstudio/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseCapabilities } from '../planner/capabilities.ts';
import { type DataError, planRequest } from '../planner/plan.ts';
import { PARTS, REPAIRS, WAIT_P90 } from '../testing/indicators.ts';
import { answerQuery, type LayerRow } from '../testing/layer.ts';
import {
  LOCATED,
  layerAnswer,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '../testing/zonings.ts';
import { createDataClient } from './client.ts';
import { compute, OTHERS, type Table } from './compute.ts';

const scope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'UTC',
} as const;
const byZone = (limit: number, more: Partial<DataRequest> = {}): DataRequest => ({
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'dimension', dimension: 'zone', limit },
  compare: 'none',
  ...more,
});
const rows = repairsIn([
  ['Z01', 30],
  ['Z02', 20],
  ['Z03', 10],
  ['Z04', 51],
  ['Z06', 9],
]);
const layer = parseCapabilities(layerAnswer(rows, {}, false));
function resultOf(indicator: Indicator, request: DataRequest, keys?: string[], given?: readonly Table[]) {
  const plan = planRequest(indicator, request, layer, scope);
  if (plan.kind === 'refused') throw new Error(plan.reason);
  const tables =
    given ??
    plan.queries.map(({ params }): Table => {
      const answer = answerQuery(rows, params, { maxRecordCount: 1000 });
      return 'features' in answer ? answer.features.map(({ attributes }) => attributes) : [];
    });
  const input = { indicator, request, plan, tables, updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' };
  const result = compute({ ...input, ...(keys ? { keys } : {}) });
  expect(dataResultSchema.safeParse(result).error?.issues).toBe(undefined);
  return result;
}
const shownIn = ({ points }: ReturnType<typeof resultOf>) =>
  Object.fromEntries(points.map(({ key, value, masked }) => [key, masked ? '?' : value]));
const partsIn = (...zones: string[]) =>
  rows
    .filter(({ zone_code }) => zones.includes(String(zone_code)))
    .reduce((sum, { parts }) => sum + Number(parts), 0);

describe('the keys of another indicator', () => {
  test('exactly these ones, and the others together', () => {
    const main = resultOf(REPAIRS, byZone(3));
    expect(shownIn(main)).toEqual({ Z04: 51, Z01: 30, [OTHERS]: 39 });
    const keys = main.points.map(({ key }) => key);
    expect(shownIn(resultOf(PARTS, byZone(3), keys))).toEqual({
      Z04: partsIn('Z04'),
      Z01: partsIn('Z01'),
      [OTHERS]: partsIn('Z02', 'Z03', 'Z06'),
    });
    // Its own largest ones would be others.
    expect(shownIn(resultOf(PARTS, byZone(3), ['Z06', 'Z03', OTHERS]))).toEqual({
      Z06: partsIn('Z06'),
      Z03: partsIn('Z03'),
      [OTHERS]: partsIn('Z01', 'Z02', 'Z04'),
    });
  });
  test('a group that it does not have, and groups that the other did not have', () => {
    expect(shownIn(resultOf(REPAIRS, byZone(9), ['Z04', 'Z09', OTHERS]))).toEqual({
      Z04: 51,
      Z09: 0,
      [OTHERS]: 69,
    });
    expect(shownIn(resultOf(REPAIRS, byZone(9), ['Z04', 'Z01']))).toEqual({ Z04: 51, Z01: 30, [OTHERS]: 39 });
    // Nothing is left: no line for nothing.
    const all = ['Z01', 'Z02', 'Z03', 'Z04', 'Z06'];
    expect(Object.keys(shownIn(resultOf(REPAIRS, byZone(9), all)))).toEqual(all);
  });
  test('percentiles cannot be put together', () => {
    const run = () => resultOf(WAIT_P90, byZone(9), ['Z01', OTHERS]);
    expect(run).toThrow('others-not-computable');
    expect(resultOf(WAIT_P90, byZone(9), ['Z01', 'Z02', 'Z03', 'Z04', 'Z06']).points).toHaveLength(5);
  });
  test('they change nothing to periods', () => {
    const request = byZone(9, { groupBy: { kind: 'time', unit: 'quarter' } });
    expect(resultOf(PARTS, request, ['2024-Q1'])).toEqual(resultOf(PARTS, request));
  });
});

describe('through the client', () => {
  let asked: string[] = [];
  const serve = (data: LayerRow[]) => {
    asked = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const params = Object.fromEntries(new URLSearchParams(String(init.body)));
      const isQuery = url.endsWith('/query');
      const tables: Record<string, LayerRow[]> = {
        [ZONES.source.layerUrl]: ZONE_ROWS,
        [SECTORS.source.layerUrl]: SECTOR_ROWS,
      };
      const table = tables[url.replace('/query', '')];
      if (isQuery && !table) asked.push(`${params.where} ${params.groupByFieldsForStatistics ?? ''}`);
      return Response.json(layerAnswer(table ?? data, params, isQuery));
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const client = () =>
    createDataClient({
      thresholds: [],
      tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
      trustedUrls: [],
      now: () => 0,
      zonings: [ZONES, SECTORS],
    });
  const never = new AbortController().signal;

  test('`run` keeps the keys that it is given', async () => {
    serve(rows);
    const found = await client().run(PARTS, byZone(3), scope, never, ['Z06', OTHERS]);
    expect(found.points.map(({ key }) => key)).toEqual(['Z06', OTHERS]);
  });
  test('the same thing, asked twice at once, is read only once', async () => {
    serve(rows);
    const session = client();
    const zone = { level: 'zone', code: 'Z02' };
    const request = byZone(9, { groupBy: { kind: 'none' } });
    const found = await Promise.all([
      session.run(LOCATED, request, { ...scope, entity: zone }, never),
      // The same thing, said otherwise.
      session.run(LOCATED, { ...request, entity: zone }, scope, never),
    ]);
    expect(found.map(({ total }) => total)).toEqual([20, 20]);
    expect(asked).toHaveLength(1);
  });
  test('asked again later, they are read again', async () => {
    serve(rows);
    const session = client();
    await session.run(REPAIRS, byZone(3), scope, never);
    await session.run(REPAIRS, byZone(3), scope, never);
    expect(asked).toHaveLength(2);
  });
  test('one that leaves does not stop the other', async () => {
    serve(rows);
    const session = client();
    const leaving = new AbortController();
    const first = session.run(REPAIRS, byZone(3), scope, leaving.signal).catch(({ code }: DataError) => code);
    const second = session.run(REPAIRS, byZone(3), scope, never);
    leaving.abort();
    expect(await first).toBe('aborted');
    expect((await second).total).toBe(120);
  });
  test('an entity that its zoning no longer has gives no figure, not even zero', async () => {
    serve(rows);
    const about = (level: string, code: string) =>
      client()
        .run(LOCATED, byZone(9, { groupBy: { kind: 'none' } }), { ...scope, entity: { level, code } }, never)
        .then(
          ({ total }) => total,
          ({ code, reason }: DataError) => `${code} ${reason}`,
        );
    expect(await about('zone', 'Z02')).toBe(20);
    // It exists, and nothing was repaired there.
    expect(await about('zone', 'Z05')).toBe(0);
    expect(await about('zone', 'Z99')).toBe('refused unknown-entity');
    expect(await about('sector', 'S9')).toBe('refused unknown-entity');
    const without = createDataClient({
      thresholds: [],
      tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
      ...{ trustedUrls: [], now: () => 0, zonings: [SECTORS] },
    });
    // Its whole zoning is gone.
    const gone = without.run(LOCATED, byZone(9), { ...scope, entity: { level: 'zone', code: 'Z02' } }, never);
    await expect(gone).rejects.toMatchObject({ reason: 'unknown-entity' });
  });
  test('a zoning that does not answer: the entity is not said to be gone', async () => {
    serve(rows);
    const answer = fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      url.startsWith(ZONES.source.layerUrl) ? Response.json({ error: { code: 403 } }) : answer(url, init),
    );
    const asked = client().run(
      LOCATED,
      byZone(9),
      { ...scope, entity: { level: 'zone', code: 'Z02' } },
      never,
    );
    await expect(asked).rejects.toMatchObject({ code: 'denied', reason: 'entities-denied' });
  });
});
