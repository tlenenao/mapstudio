import {
  type DataRequest,
  type DataResult,
  dataResultSchema,
  type Indicator,
  neutralRequest,
} from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { parseCapabilities } from '../planner/capabilities.ts';
import { planRequest } from '../planner/plan.ts';
import { compute, type Table } from '../runtime/compute.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import { LOCATED, layerAnswer, repairsIn, SECTORS, ZONES } from '../testing/zonings.ts';
import { basisOf, normalise } from './normalise.ts';
import type { EntityRow } from './reference.ts';

const residents = ZONES.denominators[0] as (typeof ZONES.denominators)[number];
const row = (code: string, value?: number | null): EntityRow => ({
  code,
  name: code,
  parent: null,
  denominators: value === undefined ? {} : { residents: value },
});
const point = (key: string, value: number | null, more = {}) => ({ key, label: key, value, ...more });
const byZone = { kind: 'dimension', dimension: 'zone', name: 'Zone' } as const;
const resultOf = (changes: Partial<DataResult> = {}): DataResult => ({
  indicator: 'repairs@1',
  name: 'Réparations',
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  period: null,
  grouping: byZone,
  compare: 'none',
  points: [],
  total: null,
  source: { label: 'x', updatedAt: null, queriedAt: '2026-01-15T10:00:00.000Z' },
  ...changes,
});
const valuesOf = (result: DataResult) => {
  expect(dataResultSchema.safeParse(result).error).toBeUndefined();
  return Object.fromEntries(result.points.map(({ key, value }) => [key, value]));
};

describe('normalise', () => {
  test('51 repairs for 2,040 residents are 25.0 for a thousand', () => {
    const alone = resultOf({ grouping: { kind: 'none' }, total: 51 });
    expect(normalise(alone, [row('Z04', 2040), row('Z05', 7)], residents, 'Z04')).toEqual({
      ...alone,
      total: 25,
      unit: 'pour 1 000 habitants',
      decimals: 1,
      additivity: 'ratio',
    });
  });
  test('each entity by its own denominator, and the total by their sum', () => {
    const result = resultOf({ points: [point('A', 30), point('B', 10)], total: 40 });
    const found = normalise(result, [row('A', 1000), row('B', 500), row('C', 500)], residents, null);
    expect(valuesOf(found)).toEqual({ A: 30, B: 20 });
    expect(found.total).toBe(20);
  });
  test.each([['0', 0], ['missing'], ['null', null], ['negative', -5], ['tiny', 1e-310]] as [
    string,
    number?,
  ][])('a denominator that divides nothing gives no value: %s', (_, value) => {
    const result = resultOf({ points: [point('A', 30), point('B', 0)], total: 30 });
    const found = normalise(result, [row('A', value), row('B', value)], residents, null);
    expect(valuesOf(found)).toEqual({ A: null, B: value === 1e-310 ? 0 : null });
    expect(found.total).toBe(null);
  });
  test('a zone without a code has residents too: they count in the whole, not in the others', () => {
    const result = resultOf({ points: [point('A', 30), point('__others__', 10)], total: 40 });
    const rows = [row('A', 1000), row('B', 400), row('', 100)];
    const found = normalise(result, rows, residents, null);
    expect(valuesOf(found)).toEqual({ A: 30, __others__: 25 });
    expect(found.total).toBeCloseTo(40_000 / 1500);
    expect(found.uncodedZones).toBe(1);
    // The rows without a code, on their own.
    const apart = resultOf({ points: [...result.points, point('__none__', 5)], total: 45 });
    const more = normalise(apart, rows, residents, null, ['A', 'B', '__none__']);
    expect(valuesOf(more)).toEqual({ A: 30, __others__: 25, __none__: null });
    expect(more.total).toBe(30);
    expect(normalise(result, rows.slice(0, 2), residents, null)).not.toHaveProperty('uncodedZones');
  });
  test('a code is compared as a text', () => {
    const result = resultOf({ points: [point('1', 30), point('__proto__', 1)] });
    expect(normalise(result, [row('01', 1000)], residents, null).points.map(({ value }) => value)).toEqual([
      null,
      null,
    ]);
  });
  test('the others: the denominators of all the entities that are not shown', () => {
    const result = resultOf({ points: [point('A', 30), point('__others__', 12)], total: 42 });
    const rows = [row('A', 1000), row('B', 500), row('C', 0), row('D', 1000)];
    expect(valuesOf(normalise(result, rows, residents, null))).toEqual({ A: 30, __others__: 8 });
    const missing = normalise(result, [...rows, row('E', null)], residents, null);
    expect(valuesOf(missing)).toEqual({ A: 30, __others__: null });
    expect(missing.total).toBe(null);
  });
  test('rows without a zone: no value for the others that hold them, but the total has one', () => {
    const result = resultOf({ points: [point('A', 30), point('__others__', 12)], total: 42 });
    const rows = [row('A', 1000), row('B', 500)];
    const none = normalise(result, rows, residents, null, ['A', 'B', '__none__']);
    expect(valuesOf(none)).toEqual({ A: 30, __others__: null });
    expect(none.total).toBe(28);
    const shown = resultOf({ points: [point('__none__', 3), point('__others__', 5)] });
    const found = normalise(shown, rows, residents, null, ['A', 'B', '__none__']);
    expect(found.points.map(({ value }) => value)).toEqual([null, (5 * 1000) / 1500]);
  });
  test('a code that the table does not have, shown or not: no total', () => {
    const rows = [row('A', 1000), row('B', 500)];
    const compared = { compare: 'previous-year', total: 42, previousTotal: 42 } as const;
    const folded = resultOf({ ...compared, points: [point('A', 30), point('__others__', 12)] });
    const shown = resultOf({ ...compared, points: [point('A', 30), point('X', 12)] });
    for (const [result, last] of [
      [folded, '__others__'],
      [shown, 'X'],
    ] as const) {
      const found = normalise(result, rows, residents, null, ['A', 'B', 'X']);
      expect(valuesOf(found)).toEqual({ A: 30, [last]: null });
      expect(found).toMatchObject({ total: null, previousTotal: null });
    }
  });
  test('a masked value stays masked, whatever its denominator, and leaves no trace of it', () => {
    const masked = point('A', null, { masked: true, previous: null });
    const before = point('B', 20, { previous: null, previousMasked: true });
    const result = resultOf({
      compare: 'previous-year',
      points: [before, masked],
      totalMasked: true,
      previousTotal: null,
      previousTotalMasked: true,
    });
    for (const value of [1, 1000, 0, null]) {
      const found = normalise(result, [row('A', value), row('B', 1000)], residents, null);
      expect(found.points).toEqual([before, masked]);
      expect(found).toMatchObject({ total: null, totalMasked: true, previousTotalMasked: true });
    }
  });
  test('a comparison has the same denominator on both sides', () => {
    const result = resultOf({
      compare: 'previous-year',
      points: [point('A', 30, { previous: 15 }), point('B', 30, { previous: null })],
      total: 60,
      previousTotal: 30,
    });
    const found = normalise(result, [row('A', 2000), row('B', 1000)], residents, null);
    expect(found.points).toMatchObject([
      { value: 15, previous: 7.5 },
      { value: 30, previous: null },
    ]);
    expect(found).toMatchObject({ total: 20, previousTotal: 10 });
  });
  test('periods and crossed cells, without a spread that would be in another unit', () => {
    const months = resultOf({
      grouping: { kind: 'time', unit: 'month' },
      points: [point('2024-01', 4, { spread: { low: 1, q1: 1, median: 1, q3: 1, high: 1 } })],
    });
    expect(normalise(months, [row('A', 2000)], residents, 'A').points).toEqual([point('2024-01', 2)]);
    const crossed = resultOf({
      points: [point('A', 30), point('B', 10)],
      split: { kind: 'time', unit: 'year' },
      series: [{ key: '2024', label: '2024', points: [point('A', 10), point('B', null, { masked: true })] }],
    });
    const found = normalise(crossed, [row('A', 2000), row('B', 1000)], residents, null);
    expect(found.series).toEqual([
      { key: '2024', label: '2024', points: [point('A', 5), point('B', null, { masked: true })] },
    ]);
  });
});

const alone: DataRequest = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'none' },
  compare: 'none',
  normaliseBy: 'residents',
};
const by = (dimension: string) => ({ kind: 'dimension', dimension, limit: 5 }) as const;
describe('what can be normalised', () => {
  const [zone, sector] = [
    { level: 'zone', code: 'Z01' },
    { level: 'sector', code: 'S1' },
  ];
  const both = [ZONES, { ...SECTORS, denominators: ZONES.denominators }];
  const basis = (request: Partial<DataRequest>, entity: typeof zone | null, some: Indicator = LOCATED) => {
    const found = basisOf(some, { ...alone, ...request }, entity, both);
    return found && `${found.zoning.id} ${found.each}`;
  };
  test('groups that are entities, or one entity', () => {
    expect(basis({ groupBy: by('zone') }, null)).toBe('zone true');
    expect(basis({ groupBy: by('zone') }, sector)).toBe('zone true');
    expect(basis({ groupBy: by('zone') }, zone)).toBe('zone true');
    expect(basis({}, zone, PARTS)).toBe('zone false');
    expect(basis({ groupBy: { kind: 'time', unit: 'month' }, splitBy: by('outcome') }, sector)).toBe(
      'sector false',
    );
    expect(basis({ groupBy: by('outcome') }, sector)).toBe('sector false');
  });
  test('nothing else', () => {
    expect(basis({}, null)).toBe(null);
    expect(basis({ groupBy: by('outcome') }, null)).toBe(null);
    expect(basis({ normaliseBy: 'gone' }, zone)).toBe(null);
    expect(basis({}, { level: 'gone', code: 'x' })).toBe(null);
    // A part of a sector would be divided by all its residents.
    expect(basis({ groupBy: by('sector') }, zone)).toBe(null);
    // And a zone by those of the sector.
    expect(basis({ groupBy: { kind: 'time', unit: 'month' }, splitBy: by('zone') }, sector)).toBe(null);
    for (const some of [FAILURE_RATE, WAIT_TIME, WAIT_P90]) expect(basis({}, zone, some)).toBe(null);
  });
});

test('a normalised result never pins down a small count that the result alone leaves open', () => {
  const threshold = 3;
  const indicator = { ...REPAIRS, disclosureThreshold: threshold };
  const scope = {
    period: { kind: 'year', year: 2024 },
    entity: null,
    today: '2026-01-15',
    timeZone: 'UTC',
  } as const;
  const codes = ['A', 'B', 'C', null];
  const layer = parseCapabilities(layerAnswer(repairsIn([['Z01', 1]]), {}, false));
  const rows = [row('A', 1000), row('B', 700), row('C', 300)];
  let small = 0;
  for (const limit of [2, 3, 4]) {
    // By what is shown: for each group, the counts that it may have.
    const [plain, both] = [new Map<string, Set<number>[]>(), new Map<string, Set<number>[]>()];
    const seen: { counts: number[]; views: [string, string] }[] = [];
    const request: DataRequest = { ...alone, groupBy: { kind: 'dimension', dimension: 'zone', limit } };
    const plan = planRequest(indicator, request, layer, scope);
    if (plan.kind === 'refused') throw new Error(plan.reason);
    for (let i = 0; i < 6 ** 4; i++) {
      const counts = codes.map((_, k) => Math.floor(i / 6 ** k) % 6);
      const table: Table = counts.flatMap((n, k) =>
        n > 0 ? [{ zone_code: codes[k] ?? null, zone_name: codes[k] ?? null, n }] : [],
      );
      const input = { indicator, request, plan, tables: [table], updatedAt: null, queriedAt: '' };
      const result = compute(input);
      const known = table.map(({ zone_code }) => String(zone_code ?? '__none__'));
      const normalised = normalise(result, rows, residents, null, known);
      expect(normalised.points.map(({ masked }) => masked)).toEqual(
        result.points.map(({ masked }) => masked),
      );
      const views: [string, string] = [JSON.stringify(result), JSON.stringify([result, normalised])];
      for (const [rank, possible] of [plain, both].entries()) {
        const sets = possible.get(views[rank] as string) ?? codes.map(() => new Set<number>());
        counts.forEach((count, k) => {
          sets[k]?.add(count);
        });
        possible.set(views[rank] as string, sets);
      }
      seen.push({ counts, views });
    }
    for (const { counts, views } of seen)
      counts.forEach((count, k) => {
        if (count === 0 || count >= threshold || plain.get(views[0])?.[k]?.size === 1) return;
        small++;
        expect(both.get(views[1])?.[k]?.size, `${limit}: ${counts}`).toBeGreaterThan(1);
      });
  }
  expect(small).toBeGreaterThan(1000);
});
