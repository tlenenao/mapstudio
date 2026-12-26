import {
  type DataRequest,
  type DataResult,
  dataResultSchema,
  type Indicator,
  type LayerThreshold,
  MAX_ZONES,
  neutralRequest,
} from '@mapstudio/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DataError, DataScope } from '../planner/plan.ts';
import { createDataClient } from '../runtime/client.ts';
import { compute } from '../runtime/compute.ts';
import { FAILURE_RATE, WAIT_P90, WAIT_TIME } from '../testing/indicators.ts';
import type { LayerRow } from '../testing/layer.ts';
import { drawn, LOCATED, layerAnswer, repairsIn, SECTORS, ZONE_ROWS, ZONES } from '../testing/zonings.ts';
import { type Asked, judgePage } from './page.ts';

const never = new AbortController().signal;
const scope: DataScope = {
  period: { kind: 'year', year: 2024 },
  entity: null,
  today: '2026-01-15',
  timeZone: 'UTC',
};
const GUARDED: Indicator = { ...LOCATED, disclosureThreshold: 5 };
const like = ({ measure }: Indicator): Indicator => ({ ...GUARDED, measure });
const ask = (more: Partial<DataRequest> = {}): DataRequest => ({
  ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  ...neutralRequest(),
  ...more,
});
const ZONE = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
const MONTH = { kind: 'time', unit: 'month' } as const;

let queries: string[];
/** `change`: what the layer becomes after some of its answers. */
type Body = Record<string, unknown>;
type Way = {
  zones?: LayerRow[];
  /** What the server of the data makes of an answer. */
  answer?: (body: Body, params: Record<string, string>) => Body;
};
function serve(
  rows: LayerRow[],
  change: (rows: LayerRow[], asked: number) => LayerRow[] = (same) => same,
  { zones = ZONE_ROWS, answer = (body) => body }: Way = {},
) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const params = Object.fromEntries(new URLSearchParams(String(init.body)));
    const isQuery = url.endsWith('/query');
    if (url.startsWith(ZONES.source.layerUrl)) return Response.json(layerAnswer(zones, params, isQuery));
    if (isQuery) queries.push(params.where ?? '');
    return Response.json(answer(layerAnswer(change(rows, queries.length), params, isQuery), params));
  });
}
beforeEach(() => {
  queries = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const client = (thresholds: readonly LayerThreshold[] = []) =>
  createDataClient({
    thresholds: () => thresholds,
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    trustedUrls: [],
    now: () => 0,
    zonings: [ZONES, SECTORS],
  });
const run = async (indicator: Indicator, more: Partial<DataRequest> = {}, page = scope) => {
  const result = await client().run(indicator, ask(more), page, never);
  expect(dataResultSchema.safeParse(result).error).toBeUndefined();
  return result;
};
const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: DataError) => error.message,
  );
const shown = ({ points }: DataResult) => points.map(({ label, value }) => [label, value]);

// By name: Amber (Z06), Cobalt (Z05), Émeraude (Z02), Indigo (Z04), Ochre (Z03), Slate (Z01), Z07 without a name.
const ROWS = repairsIn([
  ['Z06', 20],
  ['Z05', 9],
  ['Z04', 2],
  ['Z03', 40],
  ['Z01', 8],
  [null, 1],
  ['X', 2],
]);

test('neighbours of the list are put together, with empty zones and the rows that are not in it', async () => {
  serve(ROWS);
  const result = await run(GUARDED, { groupBy: ZONE });
  expect(shown(result)).toEqual([
    ['Indigo et Ochre ensemble', 42],
    ['Amber', 20],
    ['Slate, Z07 et hors liste ensemble', 11],
    ['Cobalt', 9],
    // Some rows are out of the list: they may be of this zone.
    ['Émeraude', null],
  ]);
  expect(result.points.map(({ members }) => members)).toEqual([
    ['Z04', 'Z03'],
    undefined,
    ['Z01', 'Z07', '__none__'],
    undefined,
    undefined,
  ]);
  expect(result.total).toBe(82);
  // A free indicator says what it finds, where it finds it.
  expect(shown(await run(LOCATED, { groupBy: ZONE }))).toHaveLength(7);
});

test('no zero is guessed: a zone without a row may have those that are out of the list', async () => {
  const counts = [
    ['Z01', 10],
    ['Z02', 20],
    ['Z03', 30],
    ['Z04', 27],
  ] as const;
  const written = async (codeOf: (code: string) => string) => {
    serve(repairsIn(counts.map(([code, count]) => [codeOf(code), count])));
    const { points, total } = await run(GUARDED, { groupBy: ZONE });
    expect(total).toBe(87);
    return Object.fromEntries(points.map(({ key, value }) => [key, value]));
  };
  const none = { Z05: null, Z06: null, Z07: null };
  // Every code, then a single one.
  expect(await written((code) => code.replace('Z0', ''))).toEqual({
    ...{ Z01: null, Z02: null, Z03: null, Z04: null, ...none, __none__: 87 },
  });
  expect(await written((code) => (code === 'Z03' ? 'z03' : code))).toEqual({
    ...{ Z01: 10, Z02: 20, Z03: null, Z04: 27, ...none, __none__: 30 },
  });
  // Every row has its zone: a zero is one.
  expect(await written((code) => code)).toEqual({
    ...{ Z01: 10, Z02: 20, Z03: 30, Z04: 27, Z05: 0, Z06: 0, Z07: 0, __none__: 0 },
  });
});

test('no zero is guessed in the year before either', async () => {
  const before = repairsIn([['z03', 9]]).map((row) => ({ ...row, repaired_on: Date.UTC(2023, 5, 1) }));
  serve([...repairsIn([['Z01', 9]]), ...before].map((row, i) => ({ ...row, OBJECTID: i })));
  const { points } = await run(GUARDED, { groupBy: ZONE, compare: 'previous-year' });
  expect(points.find(({ key }) => key === 'Z03')).toMatchObject({ value: 0, previous: null });
});

test('the thresholds of the catalogue hold for whatever is asked, alone or not', async () => {
  serve(ROWS);
  const session = client([{ layer: LOCATED.source.layerUrl, threshold: 11 }]);
  const labels = shown(await session.run(LOCATED, ask({ groupBy: ZONE }), scope, never)).map(
    ([label]) => label,
  );
  serve(ROWS);
  const own = await client().run(
    { ...GUARDED, disclosureThreshold: 11 },
    ask({ groupBy: ZONE }),
    scope,
    never,
  );
  expect(labels).toEqual(shown(own).map(([label]) => label));
  expect(labels.length).toBeLessThan(7);
  queries = [];
  const page = { ...scope, entity: { level: 'zone', code: 'Z03' } };
  const wider = ask({ reference: LOCATED.references[0]?.id ?? '' });
  expect(await errorOf(session.reference(LOCATED, wider, page, never))).toBe('refused: protected-reference');
  expect(await errorOf(session.run(LOCATED, wider, page, never))).toBe('refused: protected-reference');
  expect(queries).toEqual([]);
});

test('a percentile is never refused for the number of groups, that depends on the rows', async () => {
  const others = async (counts: Parameters<typeof repairsIn>[0]) => {
    serve(repairsIn(counts));
    const result = await run(like(WAIT_P90), { groupBy: { ...ZONE, limit: 2 } });
    // With their sum, how many groups they hold could give a small value away.
    expect(result).not.toHaveProperty('foldedGroups');
    return result.points.map(({ key }) => key);
  };
  expect(
    await others([
      ['Z01', 9],
      ['Z02', 20],
      ['Z03', 12],
    ]),
  ).toEqual(['Z02', '__others__']);
  expect(await others([['Z01', 9]])).toHaveLength(2);
  serve(
    repairsIn([
      ['Z01', 9],
      ['Z02', 20],
      ['Z03', 12],
    ]),
  );
  const { points } = await run(like(WAIT_P90), { groupBy: { ...ZONE, limit: 2 } });
  // That of the rows of all the others, together.
  serve(
    repairsIn([
      ['Z01', 9],
      ['Z02', 20],
      ['Z03', 12],
    ]).filter((row) => row.zone_code !== 'Z02'),
  );
  expect(points[1]?.value).toBe((await run(like(WAIT_P90))).total);
});

test('« Autres » for each inhabitant: only once the page has nothing out of the list', async () => {
  const others = async (outside: number) => {
    serve(
      repairsIn([
        ['Z01', 9],
        ['Z02', 20],
        ['Z03', 12],
        ...(outside ? [[null, outside] as [null, number]] : []),
      ]),
    );
    const { points } = await run(GUARDED, { groupBy: { ...ZONE, limit: 2 }, normaliseBy: 'residents' });
    return points.find(({ key }) => key === '__others__')?.value;
  };
  const rest = ZONE_ROWS.filter(({ code }) => code !== 'Z02').map(({ residents }) => residents);
  const residents = rest.reduce<number>((sum, one) => sum + Number(one), 0);
  expect(await others(0)).toBeCloseTo((21 * 1000) / residents);
  // Two rows, that are put together with a zone, or enough of them: they are divided by nobody.
  expect(await others(2)).toBeNull();
  expect(await others(9)).toBeNull();
});

test('a label never comes from the rows', async () => {
  serve(ROWS.map((row) => ({ ...row, zone_name: 'the only one who came' })));
  expect(JSON.stringify(await run(GUARDED, { groupBy: ZONE }))).not.toContain('the only one');
});

test('codes are read without the spaces around them', async () => {
  serve(ROWS.map((row): LayerRow => ({ ...row, zone_code: row.zone_code ? `${row.zone_code} ` : null })));
  expect(shown(await run(GUARDED, { groupBy: ZONE }))[1]).toEqual(['Amber', 20]);
});

test('too few rows in all: no number, no group, and the word for it', async () => {
  serve(repairsIn([['Z01', 4]]));
  for (const groupBy of [{ kind: 'none' }, ZONE, MONTH] as const)
    for (const indicator of [GUARDED, like(FAILURE_RATE), like(WAIT_P90)])
      expect(await run(indicator, { groupBy, compare: 'previous-year' })).toMatchObject({
        ...{ points: [], total: null, totalMasked: true, previousTotal: null },
      });
  // Nothing says whether there are 4 of them, or 60 with a single failure.
  const page = async (rows: LayerRow[]) => {
    serve(rows);
    return run(like(FAILURE_RATE));
  };
  const rare = repairsIn([['Z01', 60]]).map((row, i) => ({ ...row, outcome: i ? 'fixed' : 'failed' }));
  expect(await page(rare)).toEqual(await page(repairsIn([['Z01', 4]])));
});

test('months are put together, and those of the year before by their rank', async () => {
  const month = (year: number, at: number, count: number) =>
    repairsIn([['Z01', count]]).map((row) => ({ ...row, repaired_on: Date.UTC(year, at, 10) }));
  serve(
    [...month(2024, 0, 9), ...month(2024, 1, 2), ...month(2024, 2, 9), ...month(2023, 5, 9)].map(
      (row, i) => ({
        ...row,
        OBJECTID: i,
      }),
    ),
  );
  const { points } = await run(GUARDED, { groupBy: MONTH, compare: 'previous-year' });
  expect(points.slice(0, 3)).toEqual([
    { key: '2024-01', label: 'janvier 2024', value: 9, previous: 0 },
    {
      ...{ key: '2024-02', label: 'février 2024 et mars 2024 ensemble', members: ['2024-02', '2024-03'] },
      ...{ value: 11, previous: 0 },
    },
    { key: '2024-04', label: 'avril 2024', value: 0, previous: 0 },
  ]);
  expect(points.find(({ key }) => key === '2024-06')).toMatchObject({ value: 0, previous: 9 });
});

test('today does not count: the same page, read twice in a day, is the same', async () => {
  const today = Date.UTC(2024, 5, 15);
  const rows = repairsIn([['Z01', 20]]).map((row, i) => ({
    ...row,
    repaired_on: i < 8 ? today : today - 86_400_000,
  }));
  serve(rows);
  const page = { ...scope, today: '2024-06-15' };
  expect(await run(GUARDED, {}, page)).toMatchObject({ total: 12, period: { to: '2024-06-14' } });
  expect(await run(LOCATED, {}, page)).toMatchObject({ total: 20, period: { to: '2024-06-15' } });
});

test('percentiles of groups are those of their rows, not of the answers of the layer', async () => {
  serve(ROWS);
  const { points } = await run(like(WAIT_TIME), { groupBy: ZONE, spread: true });
  for (const { spread, value } of points) expect(spread === undefined).toBe(value === null);
  expect((await run(like(WAIT_P90), { groupBy: ZONE })).points[0]?.members).toBeDefined();
});

test('a map has all its zones, each in one group', async () => {
  serve(ROWS);
  const { points } = await run(GUARDED, { groupBy: { ...ZONE, limit: MAX_ZONES + 1 } });
  const all = points.flatMap(({ key, members = [key] }) => members);
  expect(all.sort()).toEqual([...ZONE_ROWS.map(({ code }) => code), '__none__'].sort());
});

test('a page that is refused sends no query', async () => {
  serve(ROWS);
  const more = { groupBy: ZONE, splitBy: MONTH } as const;
  expect(await errorOf(run(GUARDED, more))).toBe('refused: protected-split');
  const spread = { ...more, spread: true };
  expect(await errorOf(run({ ...GUARDED, disclosureThreshold: 3 }, spread))).toBe('refused: protected-split');
  expect(queries).toEqual([]);
});

test('every block has the groups of the page, and a request that is not in its frame is an error', async () => {
  // 30 repairs in each zone, but a single failure in the second one.
  const rows = [
    ...repairsIn([['Z06', 30]]).map((row, i) => ({ ...row, outcome: i < 9 ? 'failed' : 'fixed' })),
    ...repairsIn([['Z05', 30]]).map((row, i) => ({ ...row, outcome: i < 1 ? 'failed' : 'fixed' })),
  ].map((row, i) => ({ ...row, OBJECTID: i }));
  serve(rows);
  const asked = [
    { indicator: GUARDED, request: ask({ groupBy: ZONE }) },
    { indicator: like(FAILURE_RATE), request: ask() },
  ] satisfies Asked[];
  const [zones] = judgePage(
    asked.map((one) => [one]),
    scope,
    [],
  ).flatMap((one) => ('asked' in one ? one.asked : []));
  if (!zones?.frame) throw new Error('no frame');
  const session = client();
  const alone = await session.run(GUARDED, zones.request, scope, never);
  expect(shown(alone).slice(0, 2)).toEqual([
    ['Cobalt', 30],
    ['Amber', 30],
  ]);
  const within = await session.run(zones.indicator, zones.request, scope, never, undefined, zones.frame);
  expect(shown(within)[0]).toEqual(['Amber et Cobalt ensemble', 60]);

  const other = { ...GUARDED, where: "outcome = 'fixed'" };
  const outside = session.run(other, zones.request, scope, never, undefined, zones.frame);
  expect(await errorOf(outside)).toBe('unexpected');
  // Those of other groups, by a main indicator that was read before.
  const stale = session.run(zones.indicator, zones.request, scope, never, ['Z05'], zones.frame);
  expect(await errorOf(stale)).toBe('changed');
});

test('a layer that changes between two answers gives an error, not a number', async () => {
  // From the first answer on, then from the second one: between what a block reads and what makes its groups.
  for (const at of [1, 2]) {
    queries = [];
    serve(ROWS, (rows, asked) => (asked >= at ? rows.slice(1) : rows));
    const found = await errorOf(run(like(FAILURE_RATE), { groupBy: ZONE }));
    expect(found).toBe(at === 1 ? 'no error' : 'changed');
  }
});

test('an indicator with a threshold is never computed without the groups of its page', () => {
  const plan = { queries: [], period: { from: '', to: '' }, previous: null, layerTimeZone: 'UTC' } as never;
  const input = { request: ask(), plan, tables: [], updatedAt: null, queriedAt: '' };
  expect(() => compute({ indicator: GUARDED, ...input })).toThrow('unexpected');
});

const same = (rows: LayerRow[]) => rows;
test('null, empty and blank codes are one group, in the counts of the page and in its figures', async () => {
  // Two of each: fewer than the threshold apart, enough together.
  const uncoded = [null, '', ' '].flatMap((zone_code) =>
    repairsIn([[null, 2]]).map((row): LayerRow => ({ ...row, zone_code })),
  );
  const rows: LayerRow[] = [
    ...repairsIn([
      ['Z03', 40],
      ['Z01', 9],
    ]),
    ...uncoded,
  ].map((row, i) => ({ ...row, OBJECTID: i }));
  for (const indicator of [GUARDED, like(WAIT_TIME), like(WAIT_P90)]) {
    serve(rows.map((row) => ({ ...row, zone_code: row.zone_code?.toString().trim() || null })));
    const expected = await run(indicator, { groupBy: ZONE });
    expect(expected.points.filter(({ key }) => key === '__none__')).toHaveLength(1);
    serve(rows);
    expect(await run(indicator, { groupBy: ZONE })).toEqual(expected);
  }
  serve(rows);
  const { points, total } = await run(GUARDED, { groupBy: ZONE });
  expect(points.find(({ key }) => key === '__none__')?.value).toBe(6);
  expect(points.reduce((sum, { value }) => sum + (value ?? 0), 0)).toBe(total);
});

test('a zone or a value without a code is no group: its rows are out of the list', async () => {
  const zones = [...ZONE_ROWS, { OBJECTID: 8, code: ' ', name: 'Ghost', sector_code: 'S1', residents: 70 }];
  serve(ROWS, same, { zones });
  const found = await run(GUARDED, { groupBy: ZONE });
  serve(ROWS);
  expect(found).toEqual(await run(GUARDED, { groupBy: ZONE }));
  expect(JSON.stringify(found)).not.toContain('Ghost');

  const values = [
    { code: 'fixed', label: 'Réparé' },
    { code: ' ', label: 'Ghost' },
  ];
  const outcome = { id: 'outcome', name: 'Issue', field: 'outcome', zoning: null, values };
  const by = { groupBy: { kind: 'dimension', dimension: 'outcome', limit: 10 } } as const;
  serve(ROWS.map((row, i) => ({ ...row, outcome: i < 9 ? ' ' : 'fixed' })));
  expect(shown(await run({ ...GUARDED, dimensions: [outcome] }, by))).toEqual([
    ['Réparé', 73],
    ['Non renseigné ou hors liste', 9],
  ]);
});

test('the number of zones without a code is that of the public table, whatever the rows are', async () => {
  const zones = [...ZONE_ROWS, { OBJECTID: 8, code: null, name: 'Ghost', sector_code: 'S1', residents: 70 }];
  const uncoded = async (rows: LayerRow[]) => {
    serve(rows, same, { zones });
    return (await run(GUARDED, { groupBy: ZONE, normaliseBy: 'residents' })).uncodedZones;
  };
  // Too few rows to show anything, rows without a code or none of them: always the same.
  const none = repairsIn([['Z01', 4]]);
  for (const rows of [ROWS, none, repairsIn([[null, 30]]), repairsIn([['Z01', 30]])])
    expect(await uncoded(rows)).toBe(1);
});

test('a server that fails on its percentiles, or counts the empty values, gives the same groups', async () => {
  const fails: Way['answer'] = (body, { outStatistics }) =>
    outStatistics?.includes('PERCENTILE') ? { error: { code: 500, message: 'Error' } } : body;
  const counts: Way['answer'] = (body, { outStatistics }) => {
    if (outStatistics)
      for (const { attributes } of body.features as { attributes: LayerRow }[])
        if ('c' in attributes) attributes.c = attributes.n ?? null;
    if (body.advancedQueryCapabilities)
      Object.assign(body.advancedQueryCapabilities, { supportsPercentileStatistics: false });
    return body;
  };
  const rows = ROWS.map((row, i): LayerRow => ({ ...row, wait_min: i % 4 ? (row.wait_min ?? 0) : null }));
  for (const answer of [fails, counts])
    for (const indicator of [like(WAIT_TIME), like(WAIT_P90), like(FAILURE_RATE)])
      for (const more of [{}, { groupBy: ZONE }, { groupBy: MONTH }, { groupBy: ZONE, spread: true }]) {
        if ('spread' in more && indicator.measure.kind !== 'mean') continue;
        serve(rows);
        const { points, total } = await run(indicator, more);
        serve(rows, same, { answer });
        const found = await run(indicator, more);
        expect(found.points.map(({ key, label, members }) => ({ key, label, members }))).toEqual(
          points.map(({ key, label, members }) => ({ key, label, members })),
        );
        found.points.forEach(({ value }, i) => {
          const expected = points[i]?.value ?? null;
          if (expected === null) expect(value).toBeNull();
          else expect(value).toBeCloseTo(expected);
        });
        expect(found.total).toBeCloseTo(total ?? Number.NaN);
      }
  // Too few rows: not even the way back to the rows says how many.
  serve(repairsIn([['Z01', 4]]), same, { answer: fails });
  expect(await run(like(WAIT_P90), { groupBy: ZONE })).toMatchObject({ points: [], totalMasked: true });
});

test('groups put together have the names that the layer gives to the codes', async () => {
  const codedValues = [
    { code: 'Z07', name: 'Violet' },
    { code: 'Z01', name: 'Not that of the public list' },
  ];
  const answer: Way['answer'] = (body) => ({
    ...body,
    ...(body.fields !== undefined && {
      fields: (body.fields as Body[]).map((field) =>
        field.name === 'zone_code' ? { ...field, domain: { type: 'codedValue', codedValues } } : field,
      ),
    }),
  });
  serve(ROWS, same, { answer });
  const labels = shown(await run(GUARDED, { groupBy: ZONE })).map(([label]) => label);
  expect(labels).toContain('Slate, Violet et hors liste ensemble');
});

test('contours and extents are those of the public table: a threshold asks nothing more, and hides nothing', async () => {
  const zoning = { ...ZONES, hasShapes: true };
  const entity = { level: 'zone', code: 'Z01' };
  const read = async (threshold: number | null) => {
    serve(ROWS, same, { zones: drawn(ZONE_ROWS) });
    const session = client(threshold === null ? [] : [{ layer: LOCATED.source.layerUrl, threshold }]);
    return [
      await session.extent(zoning, entity, 3857, never),
      await session.shapes(zoning, null, 'EPSG:2154' as never, never),
    ];
  };
  expect(await read(11)).toEqual(await read(null));
  expect(queries).toEqual([]);
});

test('a threshold raised after publication holds at the next opening, and never goes down', async () => {
  const labels = async (...published: number[]) => {
    serve(ROWS);
    const thresholds = published.map((threshold) => ({ layer: LOCATED.source.layerUrl, threshold }));
    return shown(await client(thresholds).run(GUARDED, ask({ groupBy: ZONE }), scope, never));
  };
  expect(await labels(5)).toEqual(await labels());
  const raised = await labels(21);
  expect(raised.length).toBeLessThan((await labels(5)).length);
  for (const [, value] of raised) expect(value === null || value === 0 || Number(value) >= 21).toBe(true);
  expect(await labels(5, 21)).toEqual(raised);
  expect(await labels(21, 5)).toEqual(raised);
});
