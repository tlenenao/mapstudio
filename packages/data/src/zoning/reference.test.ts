import {
  type DataRequest,
  dataResultSchema,
  type Entity,
  type Indicator,
  neutralRequest,
} from '@mapstudio/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DataError, DataScope } from '../planner/plan.ts';
import { createDataClient, referenceKey } from '../runtime/client.ts';
import { FAILURE_RATE, PARTS, REPAIRS, WAIT_TIME } from '../testing/indicators.ts';
import type { LayerRow } from '../testing/layer.ts';
import { replayFetch } from '../testing/recording.ts';
import { RECORDINGS } from '../testing/synthetic.ts';
import {
  LOCATED,
  layerAnswer,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '../testing/zonings.ts';
import { broader, type EntityRow } from './reference.ts';

const never = new AbortController().signal;
const Z = (code: string): Entity => ({ level: 'zone', code });
const scope = (entity: Entity | null): DataScope => ({
  period: { kind: 'year', year: 2024 },
  entity,
  today: '2026-01-15',
  timeZone: 'UTC',
});
const request: DataRequest = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'none' },
  compare: 'none',
  reference: 'sector',
};
const WIDE = 'https://portal.example/server/rest/services/Synthetic/Wide/MapServer/0';
let wheres: string[];
/** The repairs, the two tables of entities, and another layer of repairs. */
function serve(repairs: LayerRow[], wide: LayerRow[] = []) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const params = Object.fromEntries(new URLSearchParams(String(init.body)));
    const layers = {
      [ZONES.source.layerUrl]: ZONE_ROWS,
      [SECTORS.source.layerUrl]: SECTOR_ROWS,
      [WIDE]: wide,
    };
    const rows = layers[url.replace('/query', '')] ?? repairs;
    if (params.where && (rows === repairs || rows === wide)) wheres.push(params.where);
    return Response.json(layerAnswer(rows, params, url.endsWith('/query')));
  });
}
beforeEach(() => {
  wheres = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const client = () =>
  createDataClient({
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    trustedUrls: [],
    now: () => 0,
    zonings: [ZONES, SECTORS],
  });
const refer = async (indicator: Indicator, more: Partial<DataRequest>, entity: Entity | null) => {
  const result = await client().reference(indicator, { ...request, ...more }, scope(entity), never);
  if (result) expect(dataResultSchema.safeParse(result).error).toBeUndefined();
  return result;
};
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => error.message,
  );

const REGIONS = { ...SECTORS, id: 'region' };
const NESTED = [ZONES, { ...SECTORS, parent: { zoning: 'region', field: 'x' } }, REGIONS];
const row = (code: string, parent: string | null): EntityRow => ({
  code,
  name: code,
  parent,
  denominators: {},
});
const ROWS = new Map([
  ['zone', [row('1', 'S1'), row('01', 'S2'), row('X', null), row('Y', 'gone')]],
  ['sector', [row('S1', 'R1'), row('S2', null)]],
]);
test.each<[Entity, string | null, Entity | null]>([
  [Z('1'), 'sector', { level: 'sector', code: 'S1' }],
  [Z('1'), 'region', { level: 'region', code: 'R1' }],
  // Codes are texts.
  [Z('01'), 'sector', { level: 'sector', code: 'S2' }],
  [Z('01'), 'region', null],
  [Z('X'), 'sector', null],
  [Z('Y'), 'region', null],
  [Z('unknown'), 'sector', null],
  // Everything is not an entity.
  [Z('1'), null, null],
  [Z('1'), 'zone', null],
  [Z('1'), 'gone', null],
  [{ level: 'sector', code: 'S1' }, 'zone', null],
  [{ level: 'region', code: 'R1' }, 'region', null],
])('above %j, at the level %s: %j', (entity, level, expected) => {
  expect(broader(entity, level, NESTED, ROWS)).toEqual(expected);
});
test('zonings in a circle end', () => {
  const circle = [ZONES, { ...SECTORS, parent: { zoning: 'zone', field: 'x' } }];
  expect(broader(Z('1'), 'gone', circle, ROWS)).toBe(null);
});

describe('the reference', () => {
  const COUNTS = [
    ['Z01', 30],
    ['Z02', 20],
    ['Z03', 10],
    ['Z04', 51],
    ['Z06', 9],
    [null, 5],
  ] as const;
  const repairs = repairsIn(COUNTS);
  const inSector = (code: string | null) =>
    repairs.filter((one) => code === null || one.sector_code === code);
  const sum = (rows: LayerRow[], field: string) => rows.reduce((all, one) => all + Number(one[field]), 0);

  test('by hand, for three indicators: the sector, then everything', async () => {
    serve(repairs);
    const located = ({ measure, additivity, unit }: Indicator) => ({ ...LOCATED, measure, additivity, unit });
    for (const [id, code] of [
      ['sector', 'S1'],
      ['all', null],
    ] as const) {
      const rows = inSector(code);
      const failed = rows.filter(({ outcome }) => outcome === 'failed').length;
      const totalOf = async (one: Indicator) =>
        (await refer(located(one), { reference: id }, Z('Z02')))?.total;
      expect(await totalOf(REPAIRS)).toBe(rows.length);
      expect(await totalOf(PARTS)).toBe(sum(rows, 'parts'));
      expect(await totalOf(FAILURE_RATE)).toBe((failed / rows.length) * 100);
      expect(await totalOf(WAIT_TIME)).toBe(sum(rows, 'wait_min') / rows.length);
    }
  });
  test('it is the sum of the zones of the sector, under the name of the reference', async () => {
    serve(repairs);
    const asked = {
      groupBy: { kind: 'dimension', dimension: 'zone', limit: 5 },
      splitBy: { kind: 'dimension', dimension: 'outcome', limit: 2 },
    } as const;
    expect(await refer(LOCATED, asked, Z('Z02'))).toMatchObject({
      name: 'Son secteur',
      total: 60,
      grouping: { kind: 'none' },
      points: [],
    });
    expect(wheres).toEqual([expect.stringMatching(/^\(sector_code = 'S1'\) AND \(repaired_on >= /)]);
  });
  test('everything: no condition on an entity', async () => {
    serve(repairs);
    expect((await refer(LOCATED, { reference: 'all' }, Z('Z02')))?.total).toBe(125);
    expect(wheres).toHaveLength(1);
    expect(wheres[0]).not.toMatch(/zone_code|sector_code/);
  });
  test('none: no reference asked, no entity, or nothing wider', async () => {
    serve(repairs);
    expect(await refer(LOCATED, { reference: null }, Z('Z02'))).toBe(null);
    expect(await refer(LOCATED, {}, null)).toBe(null);
    // The request says so, whatever the page.
    expect(await refer(LOCATED, { entity: null }, Z('Z02'))).toBe(null);
    expect(await refer(LOCATED, { entity: null, reference: 'all' }, Z('Z02'))).toBe(null);
    expect(await refer(LOCATED, {}, { level: 'sector', code: 'S1' })).toBe(null);
    expect(await refer(LOCATED, {}, Z('unknown'))).toBe(null);
    expect(wheres).toEqual([]);
    expect((await refer(LOCATED, { entity: Z('Z04') }, Z('Z02')))?.total).toBe(60);
  });
  test('one that the indicator does not declare is refused', async () => {
    serve(repairs);
    expect(await errorOf(refer(LOCATED, { reference: 'gone' }, Z('Z02')))).toBe('refused');
  });
  test('a layer of its own must have the same fields', async () => {
    const own = (id: string): Indicator => ({
      ...LOCATED,
      references: [{ id, label: 'Ailleurs', level: null, source: { layerUrl: WIDE, label: 'Autre couche' } }],
    });
    serve(repairs, repairsIn([['Z01', 200]]));
    expect(await refer(own('w'), { reference: 'w' }, Z('Z02'))).toMatchObject({
      total: 200,
      source: { label: 'Autre couche' },
    });
    serve(repairs, [{ OBJECTID: 1, zone_code: 'Z01' }]);
    expect(await errorOf(refer(own('w'), { reference: 'w' }, Z('Z02')))).toBe('refused: unknown-field');
  });
  test('a code written by hand is escaped, in both conditions', async () => {
    const trap = "' OR 1=1 --";
    serve(repairs);
    const guarded = { ...LOCATED, disclosureThreshold: 5 };
    expect((await refer(guarded, { reference: 'all' }, Z(trap)))?.total).toBe(125);
    expect(wheres.at(-1)).toContain("(zone_code IS NULL OR zone_code <> ''' OR 1=1 --')");
    expect(await refer(guarded, {}, Z(trap))).toBe(null);
  });
  test('the code of the sector, read in the table, is escaped too', async () => {
    const own = ZONE_ROWS.map((zone) => ({ ...zone, sector_code: "S'1" }));
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const params = Object.fromEntries(new URLSearchParams(String(init.body)));
      const isTable = url.startsWith(ZONES.source.layerUrl);
      if (params.where && !isTable) wheres.push(params.where);
      return Response.json(layerAnswer(isTable ? own : repairs, params, url.endsWith('/query')));
    });
    expect((await refer(LOCATED, {}, Z('Z02')))?.total).toBe(0);
    expect(wheres[0]).toContain("(sector_code = 'S''1')");
  });
  test('normalised: by the residents of the zones of the sector, or of all the zones', async () => {
    serve(repairs);
    const asked = { normaliseBy: 'residents' } as const;
    const found = await refer(LOCATED, asked, Z('Z02'));
    expect(found).toMatchObject({ total: (60 * 1000) / 4500, unit: 'pour 1 000 habitants' });
    const groupBy = { kind: 'dimension', dimension: 'zone', limit: 5 } as const;
    expect(await refer(LOCATED, { ...asked, groupBy }, Z('Z02'))).toEqual(found);
    expect((await refer(LOCATED, { ...asked, reference: 'all' }, Z('Z02')))?.total).toBe(10);
    expect(await errorOf(refer(LOCATED, { normaliseBy: 'gone' }, Z('Z02')))).toBe(
      'refused: not-normalisable',
    );
  });
  test('normalised: no value when the data have a zone that the table does not have in the sector', async () => {
    const strange = repairsIn([['Z01', 9]]).map((one) => ({ ...one, zone_code: 'X' }));
    serve([...repairs, ...strange].map((one, i) => ({ ...one, OBJECTID: i })));
    const groupBy = { kind: 'dimension', dimension: 'zone', limit: 5 } as const;
    for (const more of [{}, { groupBy }])
      for (const reference of ['sector', 'all'])
        expect(
          await refer(LOCATED, { ...more, reference, normaliseBy: 'residents' }, Z('Z02')),
        ).toMatchObject({ total: null });
    expect((await refer(LOCATED, {}, Z('Z02')))?.total).toBe(69);
  });
  test('the key of the cache has nothing that the reference ignores', () => {
    const key = (more: Partial<DataRequest>) =>
      JSON.stringify(referenceKey(LOCATED, { ...request, ...more }, scope(Z('Z02')), 'f'));
    const first = key({});
    const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 2 } as const;
    for (const same of [{ splitBy }, { with: ['parts@1'] }, { spread: true }]) expect(key(same)).toBe(first);
    const others: Partial<DataRequest>[] = [
      { reference: 'all' },
      { normaliseBy: 'residents' },
      { compare: 'previous-year' },
      { groupBy: { kind: 'time', unit: 'month' } },
      { entity: null },
    ];
    expect(new Set([first, ...others.map(key)]).size).toBe(6);
  });
  test('on the recordings', async () => {
    vi.stubGlobal('fetch', replayFetch(RECORDINGS));
    const page = { ...scope(Z('Z04')), timeZone: 'Europe/Berlin' };
    const { references } = LOCATED;
    const found = await client().reference(
      { ...REPAIRS, references },
      { ...request, reference: 'all' },
      page,
      never,
    );
    expect(found?.total).toBe(240);
  });
});

describe('under a threshold', () => {
  const guarded = (measure: Indicator['measure'] = LOCATED.measure): Indicator => ({
    ...LOCATED,
    measure,
    disclosureThreshold: 5,
  });
  test('a small sector is masked', async () => {
    serve(
      repairsIn([
        ['Z01', 1],
        ['Z02', 3],
      ]),
    );
    expect(await refer(guarded(), {}, Z('Z02'))).toMatchObject({ total: null, totalMasked: true });
  });
  test('100 in the sector minus 97 in the zone would give the 3 of the others: it is masked', async () => {
    serve(
      repairsIn([
        ['Z01', 3],
        ['Z02', 97],
        ['Z04', 50],
      ]),
    );
    const own = await client().run(guarded(), request, scope(Z('Z02')), never);
    expect(own.total).toBe(97);
    expect(await refer(guarded(), {}, Z('Z02'))).toMatchObject({ total: null, totalMasked: true });
    expect((await refer(guarded(), { reference: 'all' }, Z('Z02')))?.total).toBe(150);
    const normalised = await refer(guarded(), { normaliseBy: 'residents' }, Z('Z02'));
    expect(normalised).toMatchObject({ total: null, totalMasked: true });
    // Without a rule, nothing more is asked.
    wheres = [];
    expect((await refer(LOCATED, {}, Z('Z02')))?.total).toBe(100);
    expect(wheres).toHaveLength(1);
  });
  test('nobody else in the sector, or enough of them: it is shown', async () => {
    serve(
      repairsIn([
        ['Z02', 97],
        ['Z04', 3],
        ['Z05', 9],
      ]),
    );
    expect((await refer(guarded(), {}, Z('Z02')))?.total).toBe(97);
    expect((await refer(guarded(), {}, Z('Z04')))?.total).toBe(12);
  });
  test('rows without a zone are among the others', async () => {
    serve(
      repairsIn([
        ['Z02', 97],
        [null, 3],
      ]),
    );
    expect((await refer(guarded(), { reference: 'all' }, Z('Z02')))?.totalMasked).toBe(true);
  });
  test('1 in the zone, masked, and 5 elsewhere: 6 in the sector could only be 1 and 5', async () => {
    const counts = (own: number, rest: number) =>
      repairsIn([
        ['Z01', own],
        ['Z02', rest],
      ]);
    for (const [own, rest, total] of [
      [1, 5, null],
      [3, 5, null],
      [4, 5, 9],
      [1, 8, 9],
      [6, 5, 11],
    ] as const) {
      serve(counts(own, rest));
      expect((await refer(guarded(), {}, Z('Z01')))?.total, `${own} + ${rest}`).toBe(total);
      const before = counts(own, rest).map((one) => ({ ...one, repaired_on: Date.UTC(2023, 1, 1) }));
      serve([...before, ...counts(50, 50)].map((one, i) => ({ ...one, OBJECTID: i })));
      const compared = await refer(guarded(), { compare: 'previous-year' }, Z('Z01'));
      expect(compared, `${own} + ${rest}, before`).toMatchObject({ total: 100, previousTotal: total });
    }
  });
  test('the total that the groups of the block mask is not given by the reference', async () => {
    const inMonths = (code: string, months: number[]) =>
      months.flatMap((count, month) =>
        repairsIn([[code, count]]).map((one) => ({ ...one, repaired_on: Date.UTC(2024, month, 1) })),
      );
    const number = (rows: LayerRow[]) => rows.map((one, i) => ({ ...one, OBJECTID: i }));
    const groupBy = { kind: 'time', unit: 'month' } as const;
    serve(number(inMonths('Z01', [4, 4])));
    const block = await client().run(guarded(), { ...request, groupBy }, scope(Z('Z01')), never);
    expect(block.totalMasked).toBe(true);
    expect(await refer(guarded(), { groupBy }, Z('Z01'))).toMatchObject({ total: null, totalMasked: true });
    // Without groups, the block shows 8.
    expect((await refer(guarded(), {}, Z('Z01')))?.total).toBe(8);
    serve(number([...inMonths('Z01', [4, 4]), ...inMonths('Z02', [30])]));
    expect((await refer(guarded(), { groupBy }, Z('Z01')))?.total).toBe(38);
  });
  test('crossed, or with another indicator: the same total as the block, so the same reference', async () => {
    const inMonths = (code: string, months: number[]) =>
      months.flatMap((count, month) =>
        repairsIn([[code, count]]).map((one, i) => ({
          ...one,
          outcome: i % 2 ? 'failed' : 'fixed',
          repaired_on: Date.UTC(2024, month, 1),
        })),
      );
    const groupBy = { kind: 'time', unit: 'month' } as const;
    const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 5 } as const;
    // Alone in its sector: 4 and 4 are masked with their total, 5 and 6 are not, though the crossed cells are.
    for (const [months, total] of [
      [[4, 4], null],
      [[5, 6], 11],
    ] as const) {
      serve(inMonths('Z01', [...months]).map((one, i) => ({ ...one, OBJECTID: i })));
      for (const more of [{ splitBy }, { with: ['parts@1'] }]) {
        const asked = { ...request, groupBy, ...more };
        const block = await client().run(guarded(), asked, scope(Z('Z01')), never);
        expect(block.total).toBe(total);
        expect((await refer(guarded(), { groupBy, ...more }, Z('Z01')))?.total).toBe(total);
      }
    }
  });
  test('few cases left: two groups of 1, a rate, a sum', async () => {
    const rowsOf = (code: string, failed: number, fixed: number, month = 0) =>
      repairsIn([[code, failed + fixed]]).map((one, i) => ({
        ...one,
        outcome: i < failed ? 'failed' : 'fixed',
        repaired_on: Date.UTC(2024, month, 1),
      }));
    const show = async (measure: Indicator['measure'], rows: LayerRow[], more: Partial<DataRequest> = {}) => {
      serve(rows.map((one, i) => ({ ...one, OBJECTID: i })));
      return (await refer({ ...guarded(measure), disclosureThreshold: 3 }, more, Z('Z01')))?.total;
    };
    const months = [...rowsOf('Z01', 0, 1), ...rowsOf('Z01', 0, 1, 1)];
    const groupBy = { kind: 'time', unit: 'month' } as const;
    // 6 could not be 2 and 2, and 2 elsewhere.
    expect(await show(REPAIRS.measure, [...months, ...rowsOf('Z02', 0, 4)], { groupBy })).toBe(null);
    expect(await show(REPAIRS.measure, [...months, ...rowsOf('Z02', 0, 5)], { groupBy })).toBe(7);
    // 5 out of 10 could only be 2 out of 4, and 3 out of 6.
    expect(await show(FAILURE_RATE.measure, [...rowsOf('Z01', 2, 2), ...rowsOf('Z02', 3, 3)])).toBe(null);
    expect(await show(FAILURE_RATE.measure, [...rowsOf('Z01', 2, 2), ...rowsOf('Z02', 3, 13)])).toBe(25);
    expect(await show(PARTS.measure, [...rowsOf('Z01', 0, 2), ...rowsOf('Z02', 0, 60)])).toBe(null);
    expect(await show(PARTS.measure, [...rowsOf('Z01', 0, 3), ...rowsOf('Z02', 0, 3)])).toBe(6);
  });
  test('the comparison is judged on its own', async () => {
    const before = repairsIn([
      ['Z01', 2],
      ['Z02', 50],
    ]).map((one) => ({
      ...one,
      repaired_on: Date.UTC(2023, 1, 1),
    }));
    serve(
      [
        ...before,
        ...repairsIn([
          ['Z01', 20],
          ['Z02', 97],
        ]),
      ].map((one, i) => ({ ...one, OBJECTID: i })),
    );
    expect(await refer(guarded(), { compare: 'previous-year' }, Z('Z02'))).toMatchObject({
      total: 117,
      previousTotal: null,
      previousTotalMasked: true,
    });
  });
  test('a rate is judged on both its terms: 2 failures out of 10 elsewhere', async () => {
    serve(
      repairsIn([
        ['Z01', 10],
        ['Z02', 100],
      ]),
    );
    expect(await refer(guarded(FAILURE_RATE.measure), {}, Z('Z02'))).toMatchObject({ totalMasked: true });
  });
});
