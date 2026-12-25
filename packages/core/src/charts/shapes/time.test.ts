import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  type ChartOptions,
  contrastRatio,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  dataResultSchema,
  neutralOptions,
  type PageTheme,
  type SvgNode,
  svgNodeSchema,
  withinLimits,
} from '../../schema/index.ts';
import { SKINS, themeOf } from '../../theme/index.ts';
import { renderChart } from '../chart.ts';
import { describeChart } from '../describe.ts';
import { adviseCharts, chartProblems, inputOf, prepareCharts, shapeOf } from '../registry.ts';
import type { Icon } from '../shape.ts';
import {
  byMonth,
  contextOf,
  faults,
  groups,
  masked,
  nodesOf,
  pathPoints,
  read,
  resultOf,
  textsOf,
} from '../testing/index.ts';
import { spread } from './time.ts';

const KINDS = ['stacked-area', 'slope', 'timeline', 'waffle', 'pictograms'] as const;
beforeAll(() => prepareCharts(KINDS));

const FRAMES = [
  [60, 40],
  [90, 60],
  [180, 60],
] as const;
type More = Partial<ChartOptions> & { drawnIcon?: Icon; theme?: PageTheme };
const input = (result: DataResult, { drawnIcon, theme: _, ...options }: More = {}) =>
  inputOf(dataResultSchema.parse(result), {
    icon: drawnIcon ?? null,
    options: { ...neutralOptions(), ...options },
  });
const draw = (kind: ChartKind, result: DataResult, width = 90, height = 60, more: More = {}): SvgNode => {
  const context = contextOf(width, height);
  return renderChart(kind, input(result, more), { ...context, theme: more.theme ?? context.theme });
};
const said = (node: SvgNode) => textsOf(node).join(' ');
const problems = (kind: ChartKind, result: DataResult, more?: More) =>
  chartProblems(kind, input(result, more));
const describe = (kind: ChartKind, result: DataResult, more?: More) =>
  describeChart(kind, input(result, more));
const fills = (node: SvgNode, tag: SvgNode['tag'], color: string) =>
  nodesOf(node, tag).filter(({ attributes: a }) => a.fill === color);
const event = (key: string, label: string) => ({ kind: 'event', key, label }) as const;

const split = { kind: 'dimension', dimension: 'kind', name: 'Type' } as const;
type Cell = number | null | 'masked';
const cell = (key: string, value: Cell): DataPoint =>
  value === 'masked' ? { key, label: key, value: null, masked: true } : { key, label: key, value };
// One series for each row, over months.
const crossed = (rows: Cell[][], changes: Partial<DataResult> = {}): DataResult => {
  const totals = (rows[0] ?? []).map((_, i) =>
    rows.reduce((sum, row) => sum + (typeof row[i] === 'number' ? row[i] : 0), 0),
  );
  const base = byMonth(totals);
  return {
    ...base,
    split,
    series: rows.map((row, s) => ({
      key: `S${s}`,
      label: `Type ${s}`,
      points: row.map((value, i) => cell(base.points[i]?.key ?? '', value)),
    })),
    ...changes,
  };
};
const wave = (count: number, months: number) =>
  Array.from({ length: count }, (_, s) =>
    Array.from({ length: months }, (_, i) => 20 + 10 * s + ((i * 7 + s * 5) % 13)),
  );
const compared = (rows: [Cell, Cell][], changes: Partial<DataResult> = {}): DataResult =>
  resultOf({
    compare: 'previous-year',
    points: rows.map(([previous, value], i) => ({
      ...cell(`G${i}`, value),
      label: `Zone ${i}`,
      ...(previous === 'masked' ? { previousMasked: true as const } : {}),
      previous: value === 'masked' || previous === 'masked' ? null : previous,
    })),
    ...changes,
  });
const rate = (total: number, changes: Partial<DataResult> = {}) =>
  resultOf({
    ...{ unit: '%', decimals: 1, additivity: 'ratio', grouping: { kind: 'none' }, points: [], total },
    ...changes,
  });
const EVENTS = [event('2020-03', 'Ouverture d’un atelier'), event('2020-09', 'Nouvelle méthode')];
const YEAR = [12, 14, 13, 18, 22, 21, 25, 24, 30, 28, 33, 35];
const SAMPLES: [ChartKind, DataResult, More][] = [
  ['stacked-area', crossed(wave(4, 12)), {}],
  [
    'slope',
    compared([
      [45, 51],
      [47, 40],
      [30, 37],
      [22, 35],
    ]),
    {},
  ],
  ['timeline', byMonth(YEAR), { annotations: EVENTS }],
  ['waffle', resultOf({ points: groups(51, 45, 37, 29), total: 162 }), {}],
  ['pictograms', rate(33.3), {}],
];

// --- Pictograms
test.each([
  [33.3, '1 sur 3'],
  [66.7, '2 sur 3'],
  [25, '1 sur 4'],
  [50, '1 sur 2'],
  [100, '2 sur 2'],
])('%d %% is told by whole pictograms', (value, told) => {
  const drawing = draw('pictograms', rate(value), 90, 40);
  expect(said(drawing)).toContain(told);
  expect(said(drawing)).not.toContain('environ');
  const [count, all] = told.split(' sur ').map(Number);
  expect(nodesOf(drawing, 'circle')).toHaveLength(all as number);
  expect(fills(drawing, 'circle', DEFAULT_THEME.colors.background)).toHaveLength(
    (all as number) - (count as number),
  );
});
test('the share of one group, in a sum or as a rate', () => {
  const parts = resultOf({ points: groups(50, 30, 20), total: 100 });
  const drawing = draw('pictograms', parts, 90, 40, { highlight: 'G2' });
  expect(said(drawing)).toContain('1 sur 5');
  expect(said(drawing)).toContain('20,0\u202f%');
  expect(said(drawing)).toContain('Zone 2');
  const rates = resultOf({ unit: '%', additivity: 'ratio', points: groups(50, 75), total: 60 });
  expect(said(draw('pictograms', rates, 90, 40, { highlight: 'G1' }))).toContain('3 sur 4');
});
test.each<[string, DataResult, More, string[]]>([
  ['groups, none of them chosen', resultOf(), {}, ['not-a-share']],
  ['a choice that is not there', resultOf(), { highlight: 'gone' }, ['not-a-share']],
  ['a mean in minutes', rate(40, { unit: 'min' }), {}, ['not-a-share']],
  ['a rate above the whole', rate(140), {}, ['not-a-share']],
  ['a rate under zero', rate(-4), {}, ['not-a-share']],
  ['one sum, without its whole', rate(40, { additivity: 'sum', unit: '' }), {}, ['not-a-share']],
  ['negative parts', resultOf({ points: groups(4, -1) }), { highlight: 'G0' }, ['negative-values']],
  [
    'a masked group',
    resultOf({ points: [...groups(4, 5), masked('A'), masked('B')], total: 30 }),
    { highlight: 'A' },
    ['all-masked'],
  ],
  [
    'a group beside a single masked one, which the share would give away',
    resultOf({ points: [...groups(4, 5), masked('A')], total: 12 }),
    { highlight: 'G0' },
    ['all-masked'],
  ],
])('pictograms, problems: %s', (_, result, more, expected) => {
  expect(problems('pictograms', result, more)).toEqual(expected);
});
test('draws the chosen pictogram, coloured by its group', () => {
  const nodes: SvgNode[] = [{ tag: 'path', attributes: { d: 'M2,2L22,22' }, children: [] }];
  const drawing = draw('pictograms', rate(25), 90, 40, { drawnIcon: { id: 'x', size: 24, nodes } });
  expect(nodesOf(drawing, 'path')).toHaveLength(4);
  const strokes = nodesOf(drawing, 'g').flatMap(({ attributes: a }) => a.stroke ?? []);
  expect(strokes.filter((stroke) => stroke === strokes[0])).toHaveLength(1);
  expect(strokes).toHaveLength(4);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
});

test('the exact share comes from the values, not from parts rounded to make a hundred', () => {
  const share = (...values: number[]) => resultOf({ points: groups(...values), total: null });
  const first = { highlight: 'G0' };
  expect(textsOf(draw('pictograms', share(10, 10, 10), 90, 40, first))).toContain('33,3\u202f% · Zone 0');
  expect(describe('pictograms', share(10, 10, 10), first)).toContain('1 sur 3, exactement 33,3\u202f%.');
});
test.each([
  // The nearest of halves, thirds, quarters, fifths and tenths.
  ...([
    [50, '1 sur 2'],
    [33.4, '1 sur 3'],
    [74.6, '3 sur 4'],
    [40, '2 sur 5'],
    [70, '7 sur 10'],
  ] as const),
  ...([
    [47, 'environ 1 sur 2'],
    [85, 'environ 4 sur 5'],
    [43, 'environ 2 sur 5'],
    [14.3, 'environ 1 sur 10'],
    [71.4, 'environ 7 sur 10'],
  ] as const),
  // From half a point away.
  ...([
    [49.6, '1 sur 2'],
    [49.5, 'environ 1 sur 2'],
    [50.5, 'environ 1 sur 2'],
  ] as const),
  // As far from two of them: the smaller number of signs.
  ...([
    [45, 'environ 1 sur 2'],
    [22.5, 'environ 1 sur 4'],
    [35, 'environ 1 sur 3'],
  ] as const),
  ...([
    [5, 'environ 1 sur 10'],
    [95, 'environ 9 sur 10'],
    [100, '2 sur 2'],
  ] as const),
])('a share of %s is told as %s', (value, told) => {
  const input = rate(value, { decimals: 1 });
  expect(textsOf(draw('pictograms', input, 90, 40))[0]).toBe(told);
  const exact = value.toFixed(1).replace('.', ',');
  expect(describe('pictograms', input).toLowerCase()).toContain(` ${told}, exactement ${exact}\u202f%.`);
});
test('a share close to nothing or to the whole is not told, nor drawn, as nothing or as the whole', () => {
  const color = DEFAULT_THEME.series[0] as string;
  const nodes: SvgNode[] = [{ tag: 'path', attributes: { d: 'M2,2L22,22' }, children: [] }];
  for (const [value, told, whole] of [
    [0.001, 'moins de 1 sur 10', 0],
    [4.9, 'moins de 1 sur 10', 0],
    [95.1, 'plus de 9 sur 10', 9],
    [99.996, 'plus de 9 sur 10', 9],
  ] as const) {
    expect(problems('pictograms', rate(value))).toEqual([]);
    const drawing = draw('pictograms', rate(value), 90, 40);
    expect(textsOf(drawing)[0]).toBe(told);
    // The exact share does not say it either.
    expect(textsOf(drawing)[1]).not.toMatch(/^(0|0,0+|100|100,0+)\u202f%/);
    expect(describe('pictograms', rate(value)).toLowerCase()).toContain(told);
    expect(nodesOf(drawing, 'circle')).toHaveLength(10);
    expect(fills(drawing, 'circle', color)).toHaveLength(whole);
    // Half of one more.
    expect(fills(drawing, 'path', color)).toHaveLength(1);
    const icons = draw('pictograms', rate(value), 90, 40, { drawnIcon: { id: 'x', size: 24, nodes } });
    const lit = nodesOf(icons, 'g').filter(({ attributes: a }) => a.stroke === color);
    expect(lit.filter(({ attributes: a }) => !a['stroke-dasharray'])).toHaveLength(whole);
    expect(lit.filter(({ attributes: a }) => a['stroke-dasharray'])).toHaveLength(1);
  }
});
test('a share is not told when another group has no value', () => {
  const result = resultOf({ points: groups(50, null), total: 50 });
  expect(problems('pictograms', result, { highlight: 'G0' })).toEqual(['not-a-share']);
});

// --- Waffle
const cellsOf = (node: SvgNode) =>
  nodesOf(node, 'path')
    .filter(({ attributes: a }) => a.fill !== 'none')
    .map(({ attributes: a }) => a.d?.match(/M/g)?.length ?? 0);
test.each([
  [
    [33.3, 33.3, 33.4],
    [33, 33, 34],
    ['33,3', '33,3', '33,4'],
  ],
  [
    [99.8, 0.2],
    [99, 1],
    ['99,8', '0,2'],
  ],
  [
    [0.1, 0.1, 0.1, 0.1, 99.6],
    [1, 1, 1, 1, 96],
    ['0,1', '99,6'],
  ],
  [
    [70, 30, 0],
    [70, 30],
    ['70,0', '0,0'],
  ],
])('waffle of %j: %j cells', (values, cells, texts) => {
  const drawing = draw('waffle', resultOf({ points: groups(...values), total: 100 }));
  expect(cellsOf(drawing)).toEqual(cells);
  for (const text of texts) expect(textsOf(drawing)).toContain(`${text}\u202f%`);
});
test('a waffle fills its columns from the bottom left', () => {
  const [first] = nodesOf(draw('waffle', resultOf({ points: groups(12, 88), total: 100 })), 'path');
  const starts = [...(first?.attributes.d ?? '').matchAll(/M([\d.]+),([\d.]+)/g)].map(([, x, y]) => [
    Number(x),
    Number(y),
  ]) as [number, number][];
  expect(new Set(starts.slice(0, 10).map(([x]) => x)).size).toBe(1);
  expect(starts[1]?.[1]).toBeLessThan(starts[0]?.[1] as number);
  expect(starts[10]?.[0]).toBeGreaterThan(starts[0]?.[0] as number);
  expect(starts[10]?.[1]).toBe(starts[0]?.[1]);
});
test('masked parts of a waffle are one hatched part, without a figure', () => {
  const result = resultOf({ points: [...groups(50, 20), masked('A'), masked('B')], total: 100 });
  const drawing = draw('waffle', result);
  expect(cellsOf(drawing)).toEqual([50, 20]);
  expect(said(drawing)).toContain('Donnée protégée');
  expect(said(drawing)).not.toContain('30');
  expect(describe('waffle', result)).not.toContain('30');
});
test('the chosen part of a waffle is the right one after masked parts', () => {
  const others = { key: '__others__', label: 'Autres', value: 10 };
  const points = [masked('A'), masked('B'), ...groups(50, 20), others];
  const drawing = draw('waffle', resultOf({ points, total: 100 }), 90, 60, { highlight: '__others__' });
  const [lit] = fills(drawing, 'path', DEFAULT_THEME.colors.accent);
  expect(lit?.attributes.d?.match(/M/g)).toHaveLength(10);
});
test('a waffle with a part that is not available says of what it is the whole', () => {
  const [whole, partial] = [resultOf({ points: groups(50, 20) }), resultOf({ points: groups(50, 20, null) })];
  for (const [width, height] of FRAMES) {
    const drawing = draw('waffle', partial, width, height);
    expect(said(drawing)).toContain('Parts des valeurs connues');
    expect(faults(drawing, width, height)).toEqual([]);
  }
  expect(describe('waffle', partial)).toContain('Parts des valeurs connues.');
  expect(said(draw('waffle', whole)) + describe('waffle', whole)).not.toContain('connues');
});
test.each<[string, DataResult, string[]]>([
  ['six parts', resultOf({ points: groups(1, 2, 3, 4, 5, 6) }), ['too-many-slices']],
  ['a mean', resultOf({ additivity: 'ratio', points: groups(1, 2) }), ['not-additive']],
  ['periods', byMonth([1, 2]), ['not-a-share']],
  ['a negative part', resultOf({ points: groups(1, -2) }), ['negative-values']],
  ['one masked part', resultOf({ points: [...groups(1, 2), masked('A')] }), ['all-masked']],
])('waffle, problems: %s', (_, result, expected) => {
  expect(problems('waffle', result)).toEqual(expected);
});

// --- Stacked areas
const areasOf = (node: SvgNode) =>
  nodesOf(node, 'path').filter(({ attributes: a }) => a.fill !== 'none' && a.d?.endsWith('Z'));
test('the top of the areas is in proportion to the total of each period', () => {
  const rows = wave(6, 24);
  const drawing = draw('stacked-area', crossed(rows), 180, 60);
  const areas = areasOf(drawing);
  expect(areas).toHaveLength(6);
  const floor = Math.max(...pathPoints(areas[0]?.attributes.d ?? '').map(([, y]) => y));
  // The reader gives each point of a line twice.
  const tops = pathPoints(areas[5]?.attributes.d ?? '')
    .filter((_, i) => i % 2 === 0)
    .slice(0, 24);
  const totals = rows[0]?.map((_, i) => rows.reduce((sum, row) => sum + (row[i] as number), 0)) ?? [];
  const scale = (floor - (tops[0]?.[1] as number)) / (totals[0] as number);
  for (const [i, total] of totals.entries())
    expect(Math.abs((floor - (tops[i]?.[1] as number)) / scale / total - 1)).toBeLessThan(0.005);
});
test('24 months and 6 series: every name is there, and no label covers another', () => {
  const drawing = draw('stacked-area', crossed(wave(6, 24)));
  expect(faults(drawing, 90, 60)).toEqual([]);
  for (let s = 0; s < 6; s++) expect(textsOf(drawing)).toContain(`Type ${s}`);
});
test('thin areas keep their names, joined by a line', () => {
  const thin = crossed([
    [90, 90],
    [1, 1],
    [1, 1],
    [1, 1],
  ]);
  const drawing = draw('stacked-area', thin);
  expect(faults(drawing, 90, 60)).toEqual([]);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Type 0', 'Type 1', 'Type 2', 'Type 3']));
});
test('a period without all its values cuts the areas, and one alone is still seen', () => {
  const drawing = draw(
    'stacked-area',
    crossed([
      [5, 6, null, 7, 8],
      [1, 2, 3, 4, 5],
    ]),
  );
  expect(said(drawing)).toContain('Non disponible');
  for (const area of areasOf(drawing)) expect(area.attributes.d?.match(/M/g)).toHaveLength(2);
  const alone = areasOf(
    draw(
      'stacked-area',
      crossed([
        [5, null],
        [1, 2],
      ]),
    ),
  );
  const xs = pathPoints(alone[0]?.attributes.d ?? '').map(([x]) => x);
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.5);
});
test('areas that stop before a last period that is not over are not provisional', () => {
  const rows = [
    [5, 6, null],
    [1, 2, 3],
  ];
  const drawing = draw('stacked-area', crossed(rows, { provisional: true }));
  expect(nodesOf(drawing, 'path').filter(({ attributes: a }) => a['stroke-dasharray'])).toEqual([]);
  expect(nodesOf(drawing, 'circle')).toEqual([]);
  expect(said(drawing)).not.toContain('provisoire');
  expect(describe('stacked-area', crossed(rows, { provisional: true }))).not.toContain('provisoire');
});
test.each<[string, DataResult, string[]]>([
  ['no series', byMonth([1, 2]), ['needs-series']],
  ['one series', crossed([[1, 2]]), ['needs-series']],
  ['every series protected', { ...crossed([[1, 2]]), series: [], seriesMasked: true }, ['all-masked']],
  ['no row at all', { ...crossed([[0, 0]]), series: [] }, ['no-data']],
  ['seven series', crossed(wave(7, 3)), ['too-many-slices']],
  ['zones', resultOf(), ['not-ordered']],
  ['rates', crossed(wave(2, 3), { additivity: 'ratio' }), ['not-additive']],
  [
    'a masked cell',
    crossed([
      [1, 'masked'],
      [3, 4],
    ]),
    ['masked-values'],
  ],
  [
    'a negative cell',
    crossed([
      [1, -1],
      [3, 4],
    ]),
    ['negative-values'],
  ],
  ['one period', crossed([[1], [3]]), ['not-enough-points']],
  [
    'no whole period',
    crossed([
      [1, null],
      [null, 4],
    ]),
    ['no-data'],
  ],
])('stacked areas, problems: %s', (_, result, expected) => {
  expect(problems('stacked-area', result)).toEqual(expected);
});

// --- Slopes
test('one line for each group, its name and its two values', () => {
  const drawing = draw(
    'slope',
    compared([
      [45, 51],
      [47, 40],
      [30, 37],
    ]),
  );
  for (const text of ['45', '47', '30', '51 Zone 0', '40 Zone 1', '37 Zone 2'])
    expect(textsOf(drawing)).toContain(text);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Année précédente', 'Période affichée']));
});
test('two periods as series, or two periods of each series', () => {
  const years = resultOf({
    points: groups(30, 50),
    split: { kind: 'time', unit: 'year' },
    series: [
      { key: '2024', label: '2024', points: groups(20, 26) },
      { key: '2023', label: '2023', points: groups(10, 24) },
    ],
  });
  expect(textsOf(draw('slope', years))).toEqual(
    expect.arrayContaining(['2023', '2024', '10', '20 Zone 0', '24', '26 Zone 1']),
  );
  const months = crossed([
    [4, 9],
    [6, 2],
  ]);
  expect(textsOf(draw('slope', months))).toEqual(
    expect.arrayContaining(['janvier 2020', 'février 2020', '4', '9 Type 0', '6', '2 Type 1']),
  );
});
test('a value missing on one side leaves a point alone, and says so', () => {
  const result = compared([
    [45, 51],
    [null, 40],
    [30, null],
  ]);
  const drawing = draw('slope', result);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['40 Zone 1', 'Zone 2 30']));
  expect(said(drawing)).toContain('Non disponible : Zone 1, Zone 2');
  expect(nodesOf(drawing, 'circle')).toHaveLength(4);
  expect(describe('slope', result)).toContain('Zone 1 : non disponible, puis 40.');
});
test('a masked side is said, and leaves nothing to measure', () => {
  const result = compared([
    [45, 51],
    ['masked', 40],
    [30, 'masked'],
    [20, 25],
  ]);
  const drawing = draw('slope', result);
  expect(said(drawing)).toContain('Donnée protégée : Zone 1, Zone 2');
  // Zone 2 is masked now, so what it was is not given either.
  expect(nodesOf(drawing, 'circle')).toHaveLength(5);
  expect(describe('slope', result)).toContain('Zone 1 : donnée protégée, puis 40.');
});
test('the place of a protected group among the others changes nothing in the drawing', () => {
  for (const size of [4, 7]) {
    const { points, ...rest } = compared(
      Array.from({ length: size }, (_, i): [Cell, Cell] => [40 - 4 * i, i === 1 ? 'masked' : 50 - 5 * i]),
    );
    const [hidden, others] = [points[1] as DataPoint, points.filter((_, i) => i !== 1)];
    const at = (place: number): DataResult => ({ ...rest, points: others.toSpliced(place, 0, hidden) });
    for (let place = 0; place < size; place++) {
      expect(draw('slope', at(place)), `${place}`).toEqual(draw('slope', at(size - 1)));
      expect(describe('slope', at(place))).toBe(describe('slope', at(size - 1)));
    }
    if (size === 4)
      expect(new Set(fills(draw('slope', at(0)), 'circle', DEFAULT_THEME.series[2] as string)).size).toBe(2);
  }
});
test('protected groups of a slope are named by label, not by size', () => {
  const result = compared([
    [45, 51],
    ['masked', 40],
    [30, 'masked'],
  ]);
  const reversed = { ...result, points: result.points.toReversed() };
  expect(said(draw('slope', reversed))).toContain('Donnée protégée : Zone 1, Zone 2');
  expect(describe('slope', reversed)).toMatch(/Zone 0 : .*Zone 1 : .*Zone 2 : /);
});
test('a slope says when its axis does not start at zero', () => {
  const from = (low: number) =>
    said(
      draw(
        'slope',
        compared([
          [low, 51],
          [47, 40],
        ]),
      ),
    );
  expect(from(20)).toContain('Axe ne partant pas de zéro');
  expect(from(0)).not.toContain('Axe ne partant pas de zéro');
});
test('a slope counts the groups it does not name', () => {
  const close = compared(Array.from({ length: 12 }, (_, i): [number, number] => [10 * i, 50]));
  const drawing = draw('slope', close);
  expect(faults(drawing, 90, 60)).toEqual([]);
  const named = textsOf(drawing).filter((text) => text.includes('Zone')).length;
  expect(textsOf(drawing)).toContain(`${12 - named} groupes non nommés`);
  expect(said(draw('slope', compared([[45, 51]])))).not.toContain('non nommé');
});
test('names that touch are moved the least, and those too far away are left out, except the chosen one', () => {
  const close = compared(Array.from({ length: 12 }, (_, i): [number, number] => [10 * i, 50]));
  const drawing = draw('slope', close, 90, 60, { highlight: 'G11' });
  expect(faults(drawing, 90, 60)).toEqual([]);
  const names = textsOf(drawing).filter((text) => text.includes('Zone'));
  expect(names).toContain('50 Zone 11');
  expect(names.length).toBeLessThan(6);
  for (let i = 0; i < 12; i++) expect(describe('slope', close)).toContain(`Zone ${i} : `);
});
test.each<[string, DataResult, string[]]>([
  ['no comparison asked', resultOf(), ['not-two-periods']],
  [
    'no comparison found',
    compared([
      [null, 4],
      [null, 5],
    ]),
    ['no-comparison'],
  ],
  [
    'masked comparisons',
    compared([
      ['masked', 4],
      ['masked', 5],
    ]),
    ['masked-values'],
  ],
  ['three periods', crossed(wave(3, 3)), ['not-two-periods']],
  ['every series protected', { ...crossed(wave(3, 2)), series: [], seriesMasked: true }, ['all-masked']],
  ['no row at all', { ...crossed([[0, 0]]), series: [] }, ['no-data']],
  ['thirteen groups', compared(Array.from({ length: 13 }, () => [1, 2])), ['too-many-points']],
  ['one group', compared([[1, 2]]), []],
])('slopes, problems: %s', (_, result, expected) => {
  expect(problems('slope', result)).toEqual(expected);
});

// --- Timeline
test('events of the same month have each their mark and their text, in the order they were entered', () => {
  const annotations = [
    event('2020-09', 'Dernier'),
    event('2020-03', 'Entré avant'),
    event('2020-03', 'Entré après'),
  ];
  const drawing = draw('timeline', byMonth(YEAR), 90, 60, { annotations });
  expect(faults(drawing, 90, 60)).toEqual([]);
  // In a mark, and again before its text.
  for (const number of ['1', '2', '3'])
    expect(textsOf(drawing).filter((text) => text === number)).toHaveLength(2);
  const alt = describe('timeline', byMonth(YEAR), { annotations });
  expect(alt).toMatch(/1, mars 2020, Entré avant.*2, mars 2020, Entré après.*3, septembre 2020, Dernier/);
});
test('an event outside the period is left out, and said', () => {
  const annotations = [...EVENTS, event('2031-01', 'Trop tard')];
  expect(said(draw('timeline', byMonth(YEAR), 90, 60, { annotations }))).not.toContain('Trop tard');
  expect(describe('timeline', byMonth(YEAR), { annotations })).toContain(
    'Hors de la période, non affiché : janvier 2031, Trop tard.',
  );
});
test('an event on a masked or missing month tells nothing of its value', () => {
  const at = (value: number | null, hidden: boolean) => {
    const result = byMonth(YEAR);
    const points = result.points.map((point, i) =>
      i !== 2 ? point : { ...point, value, ...(hidden ? { masked: true as const } : {}) },
    );
    return { ...result, points };
  };
  const drawing = draw('timeline', at(null, true), 90, 60, { annotations: EVENTS });
  expect(faults(drawing, 90, 60)).toEqual([]);
  expect(said(drawing)).toContain('Donnée protégée');
  expect(describe('timeline', at(null, true), { annotations: EVENTS })).toContain('1 valeur protégée');
  expect(said(draw('timeline', at(null, false), 90, 60, { annotations: EVENTS }))).toContain(
    'Non disponible',
  );
});
test('a curve is cut at a period that is missing or masked', () => {
  for (const hidden of [{}, { masked: true as const }]) {
    const result = byMonth(YEAR);
    const points = result.points.map((point, i) => (i === 5 ? { ...point, value: null, ...hidden } : point));
    const drawing = draw('timeline', { ...result, points }, 90, 60, { annotations: EVENTS });
    const curves = nodesOf(drawing, 'path').filter(
      ({ attributes: a }) => a.stroke === DEFAULT_THEME.series[0],
    );
    expect(curves).toHaveLength(1);
    expect(curves[0]?.attributes.d?.match(/M/g)).toHaveLength(2);
  }
});
test('the stem of an event ends on its own period, even at the right edge', () => {
  const months = byMonth(Array.from({ length: 36 }, (_, i) => 10 + i));
  const annotations = [event('2022-11', 'Avant'), event('2022-12', 'Fin')];
  const drawing = draw('timeline', months, 60, 40, { annotations });
  expect(faults(drawing, 60, 40)).toEqual([]);
  const paths = nodesOf(drawing, 'path').map(({ attributes: a }) => a);
  const curve = pathPoints(paths.find(({ stroke }) => stroke === DEFAULT_THEME.series[0])?.d ?? '');
  const stems = paths.find(({ d, stroke }) => stroke === DEFAULT_THEME.colors.muted && d)?.d ?? '';
  const ends = stems
    .split('M')
    .slice(1)
    .map((stem) => pathPoints(`M${stem}`).at(-1));
  // The reader gives each point of a line twice.
  expect(ends).toEqual([curve.at(-3), curve.at(-1)]);
});
test('an event of another grain has no period, which is not the same as being outside', () => {
  const annotations = [...EVENTS, event('2020-Q2', 'Trimestre'), event('2020', 'Année')];
  const alt = describe('timeline', byMonth(YEAR), { annotations });
  expect(alt).toContain('Sans période correspondante, non affiché : 2e trim. 2020, Trimestre.');
  expect(alt).toContain('Sans période correspondante, non affiché : 2020, Année.');
  expect(alt).not.toContain('Hors de la période');
});
test.each<[string, DataResult, More, string[]]>([
  ['no event', byMonth(YEAR), {}, ['not-enough-points']],
  ['events elsewhere', byMonth(YEAR), { annotations: [event('1999-01', 'x')] }, ['not-enough-points']],
  ['one month', byMonth([4]), { annotations: [event('2020-01', 'x')] }, ['not-enough-points']],
  ['zones', resultOf(), { annotations: [event('Z04', 'x')] }, ['not-ordered']],
])('timeline, problems: %s', (_, result, more, expected) => {
  expect(problems('timeline', result, more)).toEqual(expected);
});

// --- All of them
test('the last period, when it is not over, is hollow and its segment dashed', () => {
  for (const [kind, result, more] of SAMPLES.slice(0, 3)) {
    const dashes = (node: SvgNode) =>
      nodesOf(node, 'path').filter(({ attributes: a }) => a['stroke-dasharray']).length;
    expect(dashes(draw(kind, result, 90, 60, more)), kind).toBe(0);
    const drawing = draw(kind, { ...result, provisional: true }, 90, 60, more);
    expect(dashes(drawing), kind).toBeGreaterThan(0);
    expect(fills(drawing, 'circle', DEFAULT_THEME.colors.background).length, kind).toBeGreaterThan(0);
    expect(said(drawing), kind).toMatch(/provisoire/);
    expect(describe(kind, { ...result, provisional: true }, more), kind).toMatch(/provisoire/);
  }
});
test('beyond four series, one is highlighted and the others are readable greys', () => {
  const five = resultOf({ points: groups(9, 30, 8, 7, 6), total: 60 });
  const themes = [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme)];
  for (const theme of themes) {
    const { accent, background } = theme.colors;
    const colorsOf = (kind: ChartKind, result: DataResult, more: More = {}) =>
      [...cellsOrAreas(draw(kind, result, 90, 60, { ...more, theme }))].map((color) => color ?? '');
    for (const colors of [
      colorsOf('waffle', five),
      colorsOf('waffle', five, { highlight: 'G3' }),
      colorsOf('stacked-area', crossed(wave(6, 12))),
    ]) {
      expect(colors.filter((color) => color === accent)).toHaveLength(1);
      for (const color of colors) expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(3);
    }
    expect(colorsOf('waffle', five).indexOf(accent)).toBe(1);
    expect(colorsOf('waffle', five, { highlight: 'G3' }).indexOf(accent)).toBe(3);
    expect(new Set(colorsOf('stacked-area', crossed(wave(4, 12))))).toEqual(
      new Set(theme.series.slice(0, 4)),
    );
  }
});
const cellsOrAreas = (node: SvgNode) =>
  nodesOf(node, 'path').flatMap(({ attributes: a }) => (a.fill === 'none' ? [] : [a.fill]));
test('places are apart, in order, inside their limits and as near as they can be', () => {
  expect(spread([1, 5, 9], 2, 0, 10)).toEqual([1, 5, 9]);
  expect(spread([5, 5], 2, 0, 10)).toEqual([4, 6]);
  expect(spread([9, 1, 9.5], 2, 0, 10)).toEqual([8, 1, 10]);
  expect(spread([0, 0, 0], 2, 0, 10)).toEqual([0, 2, 4]);
  // No room: from the first limit, beyond the last.
  expect(spread([1, 1, 1], 5, 0, 8)).toEqual([0, 5, 10]);
});
test('each form answers its question, with its name', () => {
  const advised = SAMPLES.map(([kind, result, more]) => {
    const shape = shapeOf(kind);
    expect(adviseCharts(shape?.question ?? 'where', input(result, more)), kind).toContain(kind);
    return [kind, shape?.name, shape?.question, shape?.score(input(result, more))];
  });
  expect(advised).toEqual([
    ['stacked-area', 'Graphique en aires empilées', 'over-time', 0.6],
    ['slope', 'Graphique en pentes', 'over-time', 0.9],
    ['timeline', 'Frise', 'over-time', 0.95],
    ['waffle', 'Gaufre', 'what-share', 0.75],
    ['pictograms', 'Pictogrammes', 'what-share', 0.85],
  ]);
});
test('the descriptions say the values', () => {
  expect(SAMPLES.map(([kind, result, more]) => describe(kind, result, more))).toMatchInlineSnapshot(`
    [
      "Graphique en aires empilées. Réparations par mois, année 2024. De janvier 2020 à décembre 2020. Ensemble : 157, puis 166. Type 0 : 20, puis 32. Type 1 : 35, puis 34. Type 2 : 50, puis 49. Type 3 : 52, puis 51.",
      "Graphique en pentes. Réparations par zone, année 2024. Année précédente, puis période affichée. Zone 0 : 45, puis 51. Zone 1 : 47, puis 40. Zone 2 : 30, puis 37. Zone 3 : 22, puis 35.",
      "Frise. Réparations par mois, année 2024. Janvier 2020 : 12. Décembre 2020 : 35. Repères : 1, mars 2020, Ouverture d’un atelier ; 2, septembre 2020, Nouvelle méthode.",
      "Gaufre. Réparations par zone, année 2024. Zone 0, 31,5 %. Zone 1, 27,8 %. Zone 2, 22,8 %. Zone 3, 17,9 %.",
      "Pictogrammes. Réparations, année 2024. 1 sur 3, exactement 33,3 %.",
    ]
  `);
});
test.each(SAMPLES)('%s: a real drawing without fault at each size', (kind, result, more) => {
  for (const [width, height] of FRAMES) {
    const drawing = draw(kind, result, width, height, more);
    expect(faults(drawing, width, height), `${width}`).toEqual([]);
    expect(['path', 'circle'].flatMap((tag) => nodesOf(drawing, tag as 'path')).length).toBeGreaterThan(0);
    expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  }
});

// The generator of Park and Miller: the same cases at each run.
function random(seed: number) {
  let state = (seed * 48271) % 2147483647;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
  return { next, pick: <T>(list: readonly T[]) => list[next(list.length)] as T };
}
const LABELS = [
  ...['', ' ', 'A', 'Zone nord', '<b>&"', '\u202eenvers', 'a\u0000b\nc\ud800', '👩‍👩‍👧‍👦'.repeat(20)],
  ...['Très long libellé d’une zone imaginaire '.repeat(8), 'x'.repeat(9000), 'שלום עולם'],
];
function hostile(kind: ChartKind, seed: number): [DataResult, More] {
  const { next, pick } = random(seed);
  const time = kind === 'timeline' || kind === 'stacked-area' || next(3) === 0;
  const [size, scale] = [pick([1, 2, 2, 3, 5, 12, 40]), pick([1, 1, 1, 1e-9, 1e12, 1.7e305])];
  const [named, holes] = [next(2) === 0, pick([0, 0, 0, 5])];
  const least = pick([0, 0, 0, -300]);
  const key = (i: number) =>
    time ? `${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}` : `G${i}`;
  const make = (i: number): DataPoint => {
    const label = named ? `Zone ${i}` : pick(LABELS);
    const state = holes ? next(holes) : 2;
    if (state === 0 && next(2)) return { key: key(i), label, value: null, masked: true };
    if (state === 1) return { key: key(i), label, value: null };
    const value = () => (next(1000) + least) * scale + 0;
    const previous = next(9) ? { previous: value() } : { previous: null, previousMasked: true as const };
    return { key: key(i), label, value: value(), ...previous };
  };
  const row = () => Array.from({ length: size }, (_, i) => make(i));
  const points = row();
  const sum = points.reduce((total, { value }) => total + (value ?? 0), 0);
  const byYear = next(2) === 0 && !time;
  const series = Array.from({ length: byYear ? 2 : pick([2, 3, 6, 12]) }, (_, s) => ({
    ...{ key: byYear ? `${2024 - s}` : `S${s}`, label: named ? `Type ${s}` : pick(LABELS), points: row() },
  }));
  const result = resultOf({
    grouping: time
      ? { kind: 'time', unit: 'month' }
      : { kind: 'dimension', dimension: 'zone', name: pick(LABELS) },
    ...{ points, compare: pick(['none', 'previous-year']), decimals: next(4) },
    unit: pick(['', '%', 'min', 'kilomètres parcourus par jour ouvré']),
    additivity: pick(['sum', 'sum', 'ratio']),
    total: Number.isFinite(sum) ? sum : null,
    ...(next(2) ? { provisional: true } : {}),
    ...(next(3) ? { series, split: byYear ? { kind: 'time', unit: 'year' } : split } : {}),
  });
  const texts = ['Ouverture', 'Changement de méthode de comptage des réparations', 'x'.repeat(80), '\u0000'];
  const annotations = Array.from({ length: next(9) }, () => event(key(next(size + 1)), pick(texts)));
  return [
    result,
    { annotations, highlight: kind === 'pictograms' ? key(0) : pick([null, key(0), 'S1', '__proto__']) },
  ];
}
test.each(KINDS)(
  '%s: no fault in any hostile input',
  (kind) => {
    let drawn = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const [result, more] = hostile(kind, seed);
      const [width, height] = [...FRAMES, [12, 8], [40, 150]][seed % 5] as [number, number];
      const drawing = draw(kind, result, width, height, more);
      expect(faults(drawing, width, height), `seed ${seed}`).toEqual([]);
      expect(svgNodeSchema.safeParse(drawing).success, `seed ${seed}`).toBe(true);
      const alt = describe(kind, result, more);
      expect(alt.length, `seed ${seed}`).toBeLessThanOrEqual(2000);
      expect(withinLimits([drawing, alt])).toBe(true);
      expect(draw(kind, result, width, height, more)).toEqual(drawing);
      if (nodesOf(drawing, 'path').length + nodesOf(drawing, 'circle').length > 0) drawn++;
    }
    expect(drawn).toBeGreaterThan(15);
  },
  60_000,
);
test('the largest drawings fit thirty times in a document', () => {
  const months = Array.from({ length: 1000 }, (_, i) => (i % 7 === 3 ? null : 100 + ((i * 37) % 900)));
  const annotations = Array.from({ length: 8 }, (_, i) => event(`${2020 + 9 * i}-01`, `Repère ${i}`));
  for (const drawing of [
    draw('stacked-area', crossed(Array(6).fill(months)), 420, 200),
    draw('timeline', byMonth(months), 420, 200, { annotations }),
    draw('slope', compared(Array.from({ length: 12 }, (_, i) => [i, 2 * i])), 420, 200),
    draw('waffle', resultOf({ points: groups(1, 2, 3, 4, 5) }), 420, 200),
  ]) {
    expect(faults(drawing, 420, 200)).toEqual([]);
    expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
    expect(read(drawing).values * 30).toBeLessThan(50_000);
  }
});
