import type { ComputedDocument, DataResult, Definition, EditionResults } from '@mapstudio/core';
import { newDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { compare, lockedCiting } from './changes.ts';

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
type Kind = 'chart' | 'kpi' | 'table' | 'text' | 'map';
const holding = (blocks: Record<string, Kind>, role = 'body'): Definition => {
  const definition = newDefinition('page-1');
  const text = [{ runs: [{ text: 'Un texte' }] }];
  const made = Object.entries(blocks).map(([id, type]) => ({ id, type, role, text, title: `Bloc ${id}` }));
  definition.pages[0]?.blocks.push(...(made as never[]));
  return definition;
};
type Blocks = ComputedDocument['pages'][number]['blocks'];
/** What each block says on the page, line by line. */
const showing = (words: Record<string, string[]>, kind = 'drawing') =>
  ({
    pages: [
      {
        blocks: Object.entries(words).map(([id, lines]) => ({
          id,
          content:
            kind === 'text'
              ? { kind, paragraphs: lines.map((text) => ({ lines: [{ runs: [{ text }] }] })) }
              : {
                  ...{ kind, caption: [] },
                  drawing: { tag: 'svg', children: lines.map((text) => ({ tag: 'text', children: [text] })) },
                },
        })) as Blocks,
      },
    ],
  }) as ComputedDocument;
const NONE = new Set<string>();
const changesBetween = (before: EditionResults, after: EditionResults) => {
  const definition = holding(Object.fromEntries(after.map(({ block }) => [block, 'chart' as const])));
  return compare({
    definition,
    before,
    after,
    broken: NONE,
    pages: { before: showing({}), after: showing({}) },
  }).changes;
};
const plain = ({ name, from, to }: { name: string; from: string; to: string }) =>
  `${name} : ${from} → ${to}`.replace(/[\u00a0\u202f]/g, ' ');
const said = (before: EditionResults, after: EditionResults) => changesBetween(before, after).map(plain);
/** Of one block: its data, then its words. */
const seen = (
  kind: Kind,
  [before, after]: [EditionResults, EditionResults],
  [old, now]: [string[], string[]] = [[], []],
  broken = NONE,
) => {
  const as = kind === 'text' ? 'text' : 'drawing';
  const pages = { before: showing({ a: old }, as), after: showing({ a: now }, as) };
  const { changes, others, missed } = compare({
    ...{ definition: holding({ a: kind }), before, after },
    ...{ broken, pages },
  });
  return { changes: changes.map(plain), others, missed };
};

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
test('another indicator in the same block is not a change of figure: it is told', () => {
  const replaced = seen('kpi', [only(), only({ indicator: 'bikes@1', name: 'Vélos', total: 3 })]);
  expect(replaced).toMatchObject({ changes: [], others: [] });
  expect(replaced.missed).toEqual([
    'Vélos : cet indicateur remplace « Réparations », les chiffres ne sont pas comparés.',
  ]);
  // A new version still tells the same thing.
  expect(said(only(), only({ indicator: 'repairs@2', total: 3 }))).toHaveLength(1);
});

const page = (text: string, mode: 'auto' | 'locked') => {
  const definition = newDefinition('page-1');
  definition.pages[0]?.blocks.push({
    ...{ id: 't', mode, alt: null, group: null, type: 'text', role: 'body' },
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

test('every column and the reference are compared, as the first figure is', () => {
  const [bikes] = only({ indicator: 'bikes@1', name: 'Vélos', total: 1310 });
  const [fewer] = only({ indicator: 'bikes@1', name: 'Vélos', total: 400 });
  const beside = (one: typeof bikes) =>
    only().map((main) => ({ ...main, others: [one?.result as DataResult], reference: one?.result }));
  for (const kind of ['chart', 'table'] as const)
    expect(seen(kind, [beside(bikes), beside(fewer)])).toEqual({
      ...{ changes: ['Vélos : 1 310 → 400'], others: [], missed: [] },
    });
  // The oldest editions kept the first one alone. A table has its words, a chart has none.
  expect(seen('chart', [only(), beside(fewer)]).missed).toEqual([
    'Réparations : une partie des données n’a pas pu être comparée.',
  ]);
  expect(
    seen(
      'table',
      [only(), beside(fewer)],
      [
        ['Zone A', '1 310'],
        ['Zone A', '400'],
      ],
    ),
  ).toEqual({
    ...{ changes: ['Réparations : 1 310 → 400'], others: [], missed: [] },
  });
});
test('what is worked out from the figures is compared as it is written', () => {
  const same: [EditionResults, EditionResults] = [only(), only()];
  expect(
    seen('kpi', same, [
      ['1 240', '+31\u00a0% sur un an'],
      ['1 240', '−12,7\u00a0% sur un an'],
    ]).changes,
  ).toEqual(['Réparations : +31 % → −12,7 %']);
  const text = seen('text', [[], []], [['En 2024, +31\u00a0% ici'], ['En 2024, −12,7\u00a0% ici']]);
  expect(text.changes).toEqual(['Un texte : +31 % → −12,7 %']);
  // Another number of lines: nothing to put side by side.
  expect(seen('kpi', same, [['1 240'], ['1 240', 'Provisoire']]).others).toEqual([
    'Réparations : d’autres valeurs affichées changent, à comparer sur les deux pages.',
  ]);
  // Its rows in another order: side by side, two names would be a change of figure.
  expect(
    seen('table', same, [
      ['Zone A', '3', 'Zone B', '2'],
      ['Zone B', '3', 'Zone A', '2'],
    ]),
  ).toMatchObject({
    ...{ changes: [], others: [expect.stringContaining('à comparer sur les deux pages')] },
  });
  // Already said by its data.
  expect(seen('kpi', [only(), only({ total: 1310 })], [['1\u202f240'], ['1\u202f310']]).changes).toEqual([
    'Réparations : 1 240 → 1 310',
  ]);
});
test('the same change of another block hides none', () => {
  const one = (total: number) => only({ name: 'Ateliers', indicator: 'shops@1', total });
  const { changes } = compare({
    ...{ definition: holding({ a: 'chart', t: 'text' }), before: one(3), after: one(5), broken: NONE },
    pages: {
      before: showing({ t: ['Vélos en panne : 3'] }, 'text'),
      after: showing({ t: ['Vélos en panne : 5'] }, 'text'),
    },
  });
  expect(changes.map(({ block, from, to }) => [block, from, to])).toEqual([
    ['a', '3', '5'],
    ['t', '3', '5'],
  ]);
});
test('the values of the year before are compared too', () => {
  const since = (previousTotal: number) => only({ compare: 'previous-year', previousTotal });
  expect(said(since(1000), since(1500))).toEqual(['Réparations, valeur de comparaison : 1 000 → 1 500']);
});
test('what a curve or a chart shows otherwise is told, never left out', () => {
  const other = ['Réparations : d’autres valeurs affichées changent, à comparer sur les deux pages.'];
  const month = (key: string) =>
    only({
      ...{ grouping: { kind: 'time', unit: 'month' }, total: null },
      points: [{ key, label: key, value: 4 }],
    });
  expect(seen('chart', [month('2025-11'), month('2025-12')])).toMatchObject({ changes: [], others: other });
  const grouped = zones([['A', 15, ['A', 'B']]]);
  expect(seen('chart', [grouped, zones([['A', 12]])])).toMatchObject({ changes: [], others: other });
  expect(seen('chart', [only(), zones([['A', 12]], 1240)])).toMatchObject({ changes: [], others: other });
});
test('what could not be read is said', () => {
  const broken = new Set(['a']);
  const partly = ['Réparations : une partie des données n’a pas pu être comparée.'];
  expect(seen('table', [only(), only()], [['1'], ['2']], broken)).toEqual({
    ...{ changes: [], others: [], missed: partly },
  });
  expect(seen('table', [only(), []], [['1'], ['']], broken).missed).toEqual([
    'Bloc a : les données ne sont pas arrivées, rien n’est comparé.',
  ]);
  expect(seen('kpi', [[], only()]).missed).toEqual([
    'Réparations : ce bloc n’est pas dans l’édition précédente.',
  ]);
  expect(seen('map', [[], []]).missed).toEqual(['Les cartes ne sont pas comparées.']);
  const { missed } = compare({
    ...{ definition: holding({ a: 'kpi' }), before: only(), after: only(), broken: NONE },
    pages: { before: null, after: showing({}) },
  });
  expect(missed).toEqual([
    'Les pages de l’édition précédente n’ont pas pu être lues : seuls les principaux chiffres sont comparés.',
  ]);
  // The date of the data always moves.
  expect(
    compare({
      ...{ definition: holding({ a: 'text' }, 'sources'), before: [], after: [], broken: NONE },
      pages: { before: showing({ a: ['Au 1er mai'] }), after: showing({ a: ['Au 2 mai'] }) },
    }),
  ).toEqual({ changes: [], others: [], missed: [] });
});
