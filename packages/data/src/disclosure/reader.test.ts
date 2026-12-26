/**
 * A reader who knows the rule, the threshold and the public lists, in front of whole pages: judged and computed by the
 * real code, for every small table. For each page that some table gives, it keeps the least and the most rows that each
 * zone may have in each case. A small count that has one value only is a person found.
 */
import {
  type DataRequest,
  type DataResult,
  type Entity,
  type Indicator,
  type LayerThreshold,
  MIN_PROTECTED_SPREAD_ROWS,
  neutralRequest,
} from '@mapstudio/core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { DataScope } from '../planner/plan.ts';
import { createDataClient } from '../runtime/client.ts';
import type { LayerRow } from '../testing/layer.ts';
import { LOCATED, layerAnswer, ZONE_ROWS, ZONES } from '../testing/zonings.ts';
import { countKey, sharedGroups } from './groups.ts';
import { judgePage } from './page.ts';

vi.mock('./groups.ts', { spy: true });
const { sharedGroups: real } = await vi.importActual<typeof import('./groups.ts')>('./groups.ts');

const T = 3;
const FAILED = "outcome = 'failed'";
const COUNT: Indicator = { ...LOCATED, references: [], disclosureThreshold: T };
const OUTCOMES = ['fixed', 'failed'].map((code) => ({ code, label: code }));
const dimensions = COUNT.dimensions.map((one) => (one.id === 'outcome' ? { ...one, values: OUTCOMES } : one));
const of = (measure: Indicator['measure']): Indicator => ({ ...COUNT, dimensions, measure });
const FAILURES = of({ kind: 'count', where: FAILED });
const RATE = of({
  ...{ kind: 'rate', per: 100 },
  numerator: { kind: 'count', where: FAILED },
  denominator: { kind: 'count' },
});
// The values are known to the reader: each repair waits one minute. Some have none.
const WAITS = of({ kind: 'sum', field: 'wait_min' });
const MEAN = of({ kind: 'mean', field: 'wait_min' });
const ALL = of({ kind: 'count' });

const YEAR = { kind: 'year', year: 2024 } as const;
const scope: DataScope = { period: YEAR, entity: null, today: '2026-01-15', timeZone: 'UTC' };
const NOTHING = { kind: 'none' } as const;
const ZONE = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
const OUTCOME = { ...ZONE, dimension: 'outcome' } as const;
const QUARTER = { kind: 'time', unit: 'quarter' } as const;
const ask = (indicator: Indicator, groupBy: DataRequest['groupBy'], more: Partial<DataRequest> = {}) => ({
  indicator,
  request: { indicator: 'x@1', groupBy, compare: 'none', ...neutralRequest(), ...more } as DataRequest,
});
type Page = { asked: ReturnType<typeof ask>[]; entity?: Entity; published?: LayerThreshold[] };

/** One repair of each kind, that a table has 0 to many times. */
type Kind = Record<string, string | number | null>;
const at = (zone: string | null, more: Kind = {}): Kind => ({
  ...{ zone_code: zone, zone_name: zone, sector_code: 'S1', outcome: 'fixed', wait_min: 1 },
  ...{ repaired_on: Date.UTC(2024, 5, 1), ...more },
});
const zones = ['Z01', 'Z02', 'Z03'];
/** Rows that have no zone, or one that the public list does not have. */
const [NOWHERE, UNLISTED] = [null, 'X'];

/** The first small count that a page gives, or null. */
async function leakOf(
  { asked, entity, published = [] }: Page,
  kinds: readonly Kind[],
  most: number,
  threshold = T,
) {
  let rows: LayerRow[] = [];
  const columns = ['OBJECTID', ...Object.keys(kinds[0] ?? {})];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const params = Object.fromEntries(new URLSearchParams(String(init.body)));
    // Only the zones of the kinds: the empty ones would change nothing.
    const table = url.startsWith(ZONES.source.layerUrl)
      ? ZONE_ROWS.filter(({ code }) => zones.includes(String(code)))
      : rows;
    const body = layerAnswer(table, params, url.endsWith('/query'), table === rows ? { columns } : {});
    return Response.json(body);
  });
  const client = createDataClient({
    thresholds: () => published,
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    trustedUrls: [],
    now: () => 0,
    zonings: [ZONES],
  });
  const page = { ...scope, entity: entity ?? null };
  const never = new AbortController().signal;
  const judged = judgePage(
    asked.map((one) => [one]),
    page,
    published,
  ).flatMap((one) => {
    if ('reason' in one) throw new Error(one.reason);
    return one.asked;
  });

  // What a reader may look for: any choice of zones, of an outcome, of a year, of a quarter.
  const places = [...new Set(kinds.map(({ zone_code: zone }) => zone))];
  const choices = Array.from({ length: 2 ** places.length - 1 }, (_, i) =>
    places.filter((_, bit) => (i + 1) & (1 << bit)),
  );
  const isOf = [
    choices.map((some) => (kind: Kind) => some.includes(kind.zone_code ?? null)),
    ...['outcome', 'wait_min', 'repaired_on'].map((field) =>
      [...new Set(kinds.map((kind) => kind[field]))].map((value) => (kind: Kind) => kind[field] === value),
    ),
  ];
  let tests: ((kind: Kind) => boolean)[] = [() => true];
  for (const some of isOf)
    tests = tests.flatMap((test) => [test, ...some.map((own) => (kind: Kind) => test(kind) && own(kind))]);
  const targets = [
    ...new Map(
      tests.map((test) => {
        const own = kinds.flatMap((kind, i) => (test(kind) ? [i] : []));
        return [own.join(), own];
      }),
    ).values(),
  ].filter((own) => own.length > 0);

  type View = { least: number[]; most: number[]; isOpen: boolean; counts: number[] };
  const views = new Map<string, View>();
  let tables = 0;
  const visit = async (counts: number[], left: number): Promise<void> => {
    if (counts.length < kinds.length) {
      for (let count = 0; count <= left; count++) await visit([...counts, count], left - count);
      return;
    }
    tables++;
    rows = counts
      .flatMap((count, i) => Array.from({ length: count }, () => kinds[i] as LayerRow))
      .map((row, i) => ({ ...row, OBJECTID: i + 1 }));
    const shown = await Promise.all(
      judged.map(({ indicator, request, frame }) =>
        client.run(indicator, request, page, never, undefined, frame),
      ),
    );
    // Any word of a result counts: labels, order, groups. The empty table shows as much as a full one.
    const key = JSON.stringify(shown);
    const sums = targets.map((own) => own.reduce((sum, i) => sum + (counts[i] ?? 0), 0));
    // A larger table may give the same page, unless it says how many rows there are.
    const isOpen = shown.every((one) => one.totalMasked) || (left === 0 && !saysAll(shown));
    const view = views.get(key);
    if (!view) return void views.set(key, { least: [...sums], most: [...sums], isOpen, counts });
    view.isOpen ||= isOpen;
    sums.forEach((sum, i) => {
      view.least[i] = Math.min(view.least[i] ?? sum, sum);
      view.most[i] = Math.max(view.most[i] ?? sum, sum);
    });
  };
  const saysAll = (shown: readonly DataResult[]) =>
    judged.some(
      ({ indicator, frame }, i) =>
        indicator.measure.kind === 'count' &&
        !indicator.measure.where &&
        (frame?.compare === 'none' || shown[i]?.compare !== 'none'),
    );
  await visit([], most);
  for (const [key, view] of views) {
    if (view.isOpen) continue;
    const found = view.least.findIndex(
      (least, i) => least === view.most[i] && least > 0 && least < threshold,
    );
    if (found >= 0) return { rows: view.least[found], counts: view.counts, page: key };
  }
  // Something was judged, and something was put together.
  expect([...views.values()].some(({ isOpen }) => !isOpen)).toBe(true);
  expect([...views.keys()].some((key) => key.includes(' ensemble"'))).toBe(true);
  expect(tables).toBeGreaterThan(100);
  return null;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(sharedGroups).mockReset();
});

const both = (zone: string | null) => [at(zone), at(zone, { outcome: 'failed' })];
const before = (zone: string | null) => [at(zone), at(zone, { repaired_on: Date.UTC(2023, 5, 1) })];
const none = (zone: string | null) => [at(zone), at(zone, { wait_min: null })];
const inQuarters = [0, 3, 6, 9].map((month) => at('Z01', { repaired_on: Date.UTC(2024, month, 1) }));
const COMPARED = { compare: 'previous-year' } as const;
const PAGES: [string, Page, Kind[], number][] = [
  [
    'zones, with rows outside of the list',
    { asked: [ask(ALL, ZONE), ask(ALL, NOTHING)] },
    [...zones.map((zone) => at(zone)), at(NOWHERE), at(UNLISTED)],
    9,
  ],
  [
    'a rate, its failures, and their total',
    { asked: [ask(RATE, ZONE), ask(FAILURES, NOTHING), ask(ALL, NOTHING)] },
    [...both('Z01'), ...both('Z02'), at(NOWHERE)],
    9,
  ],
  [
    'zones sorted by failures alone, the largest and the others',
    { asked: [ask(FAILURES, { ...ZONE, limit: 2 }), ask(ALL, NOTHING)] },
    [...both('Z01'), ...both('Z02'), at('Z03', { outcome: 'failed' })],
    8,
  ],
  [
    'two years, side by side',
    { asked: [ask(ALL, ZONE, COMPARED), ask(ALL, NOTHING, COMPARED)] },
    [...before('Z01'), ...before('Z02'), at(NOWHERE)],
    9,
  ],
  [
    'values that may be missing',
    { asked: [ask(WAITS, ZONE), ask(MEAN, ZONE), ask(ALL, ZONE)] },
    [...none('Z01'), ...none('Z02'), at(NOWHERE)],
    9,
  ],
  [
    'outcomes, whose failures are a condition too',
    { asked: [ask(ALL, OUTCOME), ask(FAILURES, NOTHING)] },
    [...both('Z01'), at('Z01', { outcome: 'lost' }), at('Z01', { outcome: null })],
    10,
  ],
  [
    'indicators without a threshold, on a layer that another one protects',
    {
      asked: [RATE, ALL].map((one, i) => ask({ ...one, disclosureThreshold: null }, i ? NOTHING : ZONE)),
      published: [{ layer: COUNT.source.layerUrl, threshold: T }],
    },
    [...both('Z01'), ...both('Z02'), at(UNLISTED)],
    9,
  ],
  ['quarters', { asked: [ask(ALL, QUARTER), ask(ALL, NOTHING)] }, inQuarters, 11],
  [
    'inside one zone',
    { asked: [ask(RATE, QUARTER), ask(ALL, NOTHING)], entity: { level: 'zone', code: 'Z01' } },
    [
      ...[0, 3].flatMap((month) =>
        both('Z01').map((kind) => ({ ...kind, repaired_on: Date.UTC(2024, month, 1) })),
      ),
      at('Z02'),
    ],
    9,
  ],
];

describe('no table gives a small count away', () => {
  test.each(PAGES)('%s', { timeout: 120_000 }, async (_, page, kinds, most) => {
    expect(await leakOf(page, kinds, most)).toBeNull();
  });
  // The reader knows the values: each repair waits one minute. No group that has a spread is under seven.
  test('a spread, whose groups have seven rows or none', { timeout: 120_000 }, async () => {
    const pageWith = (spread: boolean) => ({
      asked: [ask(MEAN, ZONE, { spread }), ask(ALL, ZONE), ask(ALL, NOTHING)],
    });
    const kinds = [at('Z01'), at('Z02'), at('Z03'), at(NOWHERE)];
    expect(await leakOf(pageWith(true), kinds, 17, MIN_PROTECTED_SPREAD_ROWS)).toBeNull();
    // The same page without it keeps its own threshold.
    expect(await leakOf(pageWith(false), kinds, 8, MIN_PROTECTED_SPREAD_ROWS)).not.toBeNull();
  });
});

describe('the reader finds a leak when the rule is broken', () => {
  type Rule = typeof sharedGroups;
  /** Cut as soon as there are enough rows, without a look at those that are left. */
  const withoutEnd: Rule = (conditions, tables, members, threshold) => {
    const found = real(conditions, tables, members, 1) ?? [];
    const parts: (typeof found)[] = [[]];
    const isSafe = (some: typeof found) =>
      conditions.every((one) => {
        const sum = some.reduce((all, { counts }) => all + (counts[countKey('current', one)] ?? 0), 0);
        return sum === 0 || sum >= threshold;
      });
    for (const one of found) {
      if ((parts.at(-1)?.length ?? 0) > 0 && isSafe(parts.at(-1) ?? [])) parts.push([]);
      parts.at(-1)?.push(one);
    }
    return parts.map((part) => ({
      ...{ key: part[0]?.key ?? '', label: part.map(({ label }) => label).join(' et ') },
      members: part.flatMap(({ members }) => members),
      counts: Object.fromEntries(
        Object.keys(part[0]?.counts ?? {}).map((key) => [
          key,
          part.reduce((sum, { counts }) => sum + (counts[key] ?? 0), 0),
        ]),
      ),
    }));
  };
  /** Groups that are judged on all the rows, and not on those of each condition. */
  const withoutConditions: Rule = (conditions, tables, members, threshold) => {
    const all = real(
      [''],
      tables.filter(({ of }) => of.length === 0),
      members,
      threshold,
    );
    const every = real(conditions, tables, members, 1) ?? [];
    return (
      all?.map((group) => ({
        ...group,
        counts: Object.fromEntries(
          Object.keys(every[0]?.counts ?? {}).map((key) => [
            key,
            every
              .filter((one) => group.members.includes(one.key))
              .reduce((sum, { counts }) => sum + (counts[key] ?? 0), 0),
          ]),
        ),
      })) ?? null
    );
  };
  /** The page as it is, even when it has too few rows. */
  const withTotal: Rule = (conditions, tables, members, threshold) =>
    real(conditions, tables, members, threshold) ?? real(conditions, tables, members, 1);

  test.each<[string, Rule, number]>([
    ['the end of the list is not looked at', withoutEnd, 0],
    ['conditions are forgotten', withoutConditions, 1],
    ['a small total is shown', withTotal, 0],
  ])('%s', { timeout: 120_000 }, async (_, broken, at) => {
    const [, page, kinds, most] = PAGES[at] as (typeof PAGES)[number];
    vi.mocked(sharedGroups).mockImplementation(broken);
    expect(await leakOf(page, kinds, most)).not.toBeNull();
  });
});
