import type { DataResult, EditionResults } from '@mapstudio/core';
import { newDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { changesBetween, lockedCiting } from './changes.ts';

const result = (changes: Partial<DataResult> = {}): DataResult => ({
  ...{ indicator: 'repairs@1', name: 'Réparations', unit: '', decimals: 0 },
  ...{ additivity: 'sum', direction: 'neutral', period: null, grouping: { kind: 'none' } },
  ...{ compare: 'none', points: [], total: 1240 },
  source: { label: 'Suivi', updatedAt: null, queriedAt: '2026-01-15T09:00:00.000Z' },
  ...changes,
});
const only = (changes: Partial<DataResult> = {}, block = 'a'): EditionResults => [
  { block, result: result(changes) },
];
const zones = (points: [string, number | null, string[]?][], total: number | null = null) =>
  only({
    total,
    grouping: { kind: 'dimension', dimension: 'zone', name: 'Zone' },
    points: points.map(([key, value, members]) => ({
      ...{ key, label: `Zone ${key}`, value },
      ...(members && { members }),
    })),
  });
/** With plain spaces. */
const said = (before: EditionResults, after: EditionResults) =>
  changesBetween(before, after).map(({ name, from, to }) =>
    `${name} : ${from} → ${to}`.replace(/[\u00a0\u202f]/g, ' '),
  );

test('a figure that changed is said once, with its name', () => {
  const [before, after] = [only(), only({ total: 1310 })];
  expect(changesBetween(before, after)).toMatchObject([{ block: 'a' }]);
  expect(said(before, after)).toEqual(['Réparations : 1 240 → 1 310']);
  // A table beside it says the same.
  expect(said([...before, ...only({}, 'b')], [...after, ...only({ total: 1310 }, 'b')])).toHaveLength(1);
});
test('nothing is said of what a reader could not see change', () => {
  expect(said(only(), only())).toEqual([]);
  expect(said(only({ total: 12.31, decimals: 1 }), only({ total: 12.34, decimals: 1 }))).toEqual([]);
});
test('a hidden value has no figure, on one side or the other', () => {
  const hidden = only({ total: null, totalMasked: true });
  expect(said(hidden, only({ total: 12 }))).toEqual(['Réparations : non diffusé → 12']);
  expect(said(only({ total: 12 }), hidden)).toEqual(['Réparations : 12 → non diffusé']);
  // Nor by its groups, which were all hidden with it.
  expect(said(hidden, zones([['A', 5]], 12))).toEqual(['Réparations : non diffusé → 12']);
  expect(said(hidden, hidden)).toEqual([]);
});
test('no data is not a hidden value', () => {
  expect(said(only({ total: null }), only({ total: 3 }))).toEqual(['Réparations : pas de donnée → 3']);
});
test('each group that changed, came or went', () => {
  const before = zones([
    ['A', 5],
    ['B', 6],
    ['C', 7],
  ]);
  const after = zones([
    ['A', 5],
    ['B', 8],
    ['D', 9],
  ]);
  expect(said(before, after)).toEqual([
    'Réparations, Zone B : 6 → 8',
    'Réparations, Zone D : non affiché → 9',
    'Réparations, Zone C : 7 → non affiché',
  ]);
});
test('groups that share one value are only compared with the same ones', () => {
  // By difference, the value of one of them would be said.
  const together = zones([['A', 15, ['A', 'B']]]);
  expect(said(together, zones([['A', 12]]))).toEqual([]);
  expect(
    said(
      together,
      zones([
        ['A', 12],
        ['B', 3],
      ]),
    ),
  ).toEqual([]);
  expect(said(together, zones([['A', 18, ['A', 'B']]]))).toEqual(['Réparations, Zone A : 15 → 18']);
});
test('of a curve that moved on, only the months that both hold', () => {
  const curve = (points: [string, number][]) =>
    only({
      ...{ grouping: { kind: 'time', unit: 'month' }, total: null },
      points: points.map(([key, value]) => ({ key, label: key, value })),
    });
  const before = curve([
    ['2025-11', 4],
    ['2025-12', 5],
  ]);
  const after = curve([
    ['2025-12', 6],
    ['2026-01', 9],
  ]);
  expect(said(before, after)).toEqual(['Réparations, décembre 2025 : 5 → 6']);
});
test('the series of a chart, group by group', () => {
  const split = (value: number) =>
    only({
      ...{ total: null, grouping: { kind: 'dimension', dimension: 'zone', name: 'Zone' } },
      points: [{ key: 'A', label: 'Zone A', value: 10 }],
      split: { kind: 'dimension', dimension: 'kind', name: 'Type' },
      series: [{ key: 'x', label: 'Vélos', points: [{ key: 'A', label: 'Zone A', value }] }],
    });
  expect(said(split(1), split(2))).toEqual(['Réparations, Vélos, Zone A : 1 → 2']);
});
test('another indicator in the same block is not a change of figure', () => {
  expect(said(only(), only({ indicator: 'bikes@1', name: 'Vélos', total: 3 }))).toEqual([]);
  // A new version still tells the same thing.
  expect(said(only(), only({ indicator: 'repairs@2', total: 3 }))).toHaveLength(1);
});

const page = (text: string, mode: 'auto' | 'locked') => {
  const definition = newDefinition('page-1');
  definition.pages[0]?.blocks.push({
    ...{ id: 't', mode, alt: null, type: 'text', role: 'body' },
    placement: { mode: 'grid', slot: 'main', order: 0, span: { cols: 4, rows: 1 } },
    text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
  });
  return definition;
};
test('a locked text that cites a figure of before', () => {
  const changes = changesBetween(only(), only({ total: 1310 }));
  const cites = (text: string, mode: 'auto' | 'locked' = 'locked') =>
    lockedCiting(page(text, mode), changes).length === 1;
  for (const text of [
    '1 240 réparations',
    '1\u202f240 réparations',
    '1240 réparations',
    'En 2024, 1\u00a0240.',
  ])
    expect(cites(text), text).toBe(true);
  for (const text of ['11 240 réparations', '1 240,5 kg', '1 310 réparations', '1 2401'])
    expect(cites(text), text).toBe(false);
  // Written again at each refresh.
  expect(cites('1 240 réparations', 'auto')).toBe(false);
});
test('a hidden value is looked for in no text', () => {
  const changes = changesBetween(only({ total: null, totalMasked: true }), only({ total: 12 }));
  expect(lockedCiting(page('non diffusé, null, 0', 'locked'), changes)).toEqual([]);
});
