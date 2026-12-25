import { createHash } from 'node:crypto';
import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  contrastRatio,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  dataResultSchema,
  neutralOptions,
  svgNodeSchema,
  withinLimits,
} from '../schema/index.ts';
import { tint } from '../theme/colors.ts';
import { renderChart } from './chart.ts';
import { describeChart as describeInput } from './describe.ts';
import { namesOf } from './draw.ts';
import { inputOf, prepareCharts, chartProblems as problemsOf } from './registry.ts';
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
  ZONES,
} from './testing/index.ts';

// Those of phase 1.
const KINDS = ['bar', 'grouped-bar', 'stacked-bar-100', 'line', 'area', 'donut', 'histogram'] as const;
type Basic = (typeof KINDS)[number];
beforeAll(() => prepareCharts(KINDS));
const chartProblems = (kind: ChartKind, result: DataResult) => problemsOf(kind, inputOf(result));
const describeChart = (kind: ChartKind, result: DataResult) => describeInput(kind, inputOf(result));
const draw = (kind: ChartKind, result: DataResult, width = 90, height = 60) =>
  renderChart(kind, inputOf(result), contextOf(width, height));
const color = DEFAULT_THEME.series[0];
const barsOf = (drawing: ReturnType<typeof draw>) =>
  nodesOf(drawing, 'rect').filter(({ attributes }) => attributes.fill === color);
const others = (value: number | null): DataPoint => ({ key: '__others__', label: 'Autres', value });
const compared = (points: DataPoint[], previous: (number | null)[]) =>
  resultOf({
    compare: 'previous-period',
    points: points.map((point, i) => ({ ...point, previous: previous[i] ?? null })),
  });

test.each([
  [60, 40, 'width'],
  [180, 60, 'height'],
] as const)('bars at %d × %d mm share one zero, their %s in proportion', (width, height, side) => {
  const bars = barsOf(draw('bar', resultOf(), width, height)).map(({ attributes: a }) => a);
  expect(bars).toHaveLength(7);
  expect((bars[0]?.[side] ?? 0) / (bars[5]?.[side] ?? 1)).toBeCloseTo(51 / 29, 3);
  const zeros = bars.map((a) => (side === 'width' ? a.x : Math.round(((a.y ?? 0) + (a.height ?? 0)) * 100)));
  expect(new Set(zeros).size).toBe(1);
  expect(textsOf(draw('bar', resultOf(), width, height))).toContain('Non renseigné');
});
test('a hundredth of the whole at 100 %, on the whole width', () => {
  const drawing = draw('stacked-bar-100', resultOf({ points: groups(117, 51), total: 168 }));
  expect(textsOf(drawing)).toEqual(
    expect.arrayContaining(['69,6\u202f%', '30,4\u202f%', 'Zone 0', 'Zone 1']),
  );
  const [first, , second] = nodesOf(drawing, 'rect').map(({ attributes: a }) => a);
  expect(first).toMatchObject({ x: 0, width: 62.679 });
  expect((second?.x ?? 0) + (second?.width ?? 0)).toBeCloseTo(90, 2);
});
test.each<[string, ChartKind, DataResult, string[]]>([
  ['six groups', 'donut', resultOf({ points: groups(1, 2, 3, 4, 5, 6) }), ['too-many-slices']],
  ['five groups', 'donut', resultOf({ points: groups(1, 2, 3, 4, 5) }), []],
  [
    'nine parts, for eight colours',
    'stacked-bar-100',
    resultOf({ points: groups(1, 2, 3, 4, 5, 6, 7, 8, 9) }),
    ['too-many-slices'],
  ],
  ['an average', 'donut', resultOf({ additivity: 'ratio' }), ['not-additive']],
  ['a negative part', 'donut', resultOf({ points: groups(1, -2) }), ['negative-values']],
  ['no comparison asked', 'grouped-bar', resultOf(), ['no-comparison']],
  ['no comparison found', 'grouped-bar', compared(ZONES, []), ['no-comparison']],
  ['a line of zones', 'line', resultOf(), ['not-ordered']],
  ['an area of zones', 'area', resultOf(), ['not-ordered']],
  ['a histogram of zones', 'histogram', resultOf(), ['not-ordered']],
  ['a histogram of classes', 'histogram', classes('0', '10', '20'), []],
  ['classes sorted by count', 'histogram', classes('10', '0', '20'), []],
  ['a class without a key', 'histogram', classes('', '1'), ['not-ordered']],
  ['nothing', 'bar', resultOf({ points: [], total: null }), ['no-data']],
  ['only masked points', 'bar', resultOf({ points: [masked('A'), masked('B')] }), ['all-masked']],
  ['a masked total', 'bar', resultOf({ points: groups(0), total: null, totalMasked: true }), ['all-masked']],
  ['one value, without groups', 'bar', resultOf({ grouping: { kind: 'none' }, points: [] }), []],
])('problems: %s', (_, kind, result, problems) => {
  expect(chartProblems(kind, result)).toEqual(problems);
});
function classes(...keys: string[]) {
  return resultOf({ points: keys.map((key, i) => ({ key, label: `${key} min`, value: 10 + i })) });
}

test('nothing to draw is said, never an empty drawing', () => {
  const empty = resultOf({ points: [], total: null });
  for (const kind of KINDS) {
    expect(textsOf(draw(kind, empty)).join(' ')).toBe('Aucune donnée pour cette période');
    expect(textsOf(draw(kind, { ...empty, period: null })).join(' ')).toBe('Aucune donnée');
    const hidden = textsOf(draw(kind, resultOf({ total: null, totalMasked: true }))).join(' ');
    expect(hidden).toBe('Donnée protégée');
  }
  expect(textsOf(draw('donut', resultOf({ points: groups(0, 0), total: 0 })))).toEqual(['Total : 0']);
});
test('a missing point cuts the line in two', () => {
  const d = (values: (number | null)[]) =>
    nodesOf(draw('line', byMonth(values)), 'path').find(({ attributes: a }) => a['stroke-width'] === 0.5)
      ?.attributes.d;
  expect(d([1, 2, 3, 4])?.match(/M/g)).toHaveLength(1);
  expect(d([1, 2, null, 4, 5])?.match(/M/g)).toHaveLength(2);
});
test('a point without neighbours is a dot, not nothing', () => {
  const values = [...Array.from({ length: 20 }, (_, i) => i * 5), null, 50, null, 3];
  const dots = nodesOf(draw('line', byMonth(values)), 'path').find(
    ({ attributes: a }) => a['stroke-width'] === 1.5,
  );
  expect(dots?.attributes.d?.match(/h0/g)).toHaveLength(2);
});
test('a line may leave zero out, and then says so', () => {
  const note = 'Axe ne partant pas de zéro';
  const close = byMonth([100, 104, 102, 108]);
  expect(textsOf(draw('line', close))).toContain(note);
  expect(textsOf(draw('line', byMonth([10, 104, 102, 108])))).not.toContain(note);
  for (const kind of ['area', 'bar', 'histogram'] as const)
    expect(textsOf(draw(kind, close))).not.toContain(note);
  // No room for the note: the axis starts from zero.
  const narrow = draw('line', close, 25, 40);
  expect(textsOf(narrow)).not.toContain(note);
  expect(nodesOf(narrow, 'path').some(({ attributes: a }) => a['stroke-width'] === 0.25)).toBe(true);
});
test('zero, a missing value and a masked one do not look alike', () => {
  const points = [...groups(20, 0, null), masked('G8'), masked('G9')];
  const drawing = draw('bar', resultOf({ points }));
  const texts = textsOf(drawing);
  expect(texts).toEqual(
    expect.arrayContaining(['20', '0', 'Donnée protégée', 'Non disponible', 'Zone 2', 'Zone G8']),
  );
  expect(barsOf(drawing)).toHaveLength(2);
});
test('a comparison is an outline, distinct without any colour', () => {
  const drawing = draw('grouped-bar', compared(groups(20, 30), [10, 40]));
  expect(textsOf(drawing)).toEqual(
    expect.arrayContaining(['Période affichée', 'Période précédente', '10', '40']),
  );
  const outlines = nodesOf(drawing, 'rect').filter(({ attributes: a }) => a.stroke === color);
  expect(outlines).toHaveLength(3);
  expect(outlines.every(({ attributes: a }) => a.fill === DEFAULT_THEME.colors.background)).toBe(true);
});
test('parts are numbered, in the drawing and beside their name', () => {
  for (const kind of ['donut', 'stacked-bar-100'] as const) {
    const texts = textsOf(draw(kind, resultOf({ points: groups(25, 25, 25, 25), total: 100 })));
    for (const number of ['1', '2', '3', '4'])
      expect(texts.filter((text) => text === number)).toHaveLength(2);
    expect(texts.filter((text) => text === '25,0\u202f%')).toHaveLength(4);
  }
});
test('shares are written on the bar when they all fit, once', () => {
  const texts = (...values: number[]) =>
    textsOf(draw('stacked-bar-100', resultOf({ points: groups(...values), total: null })));
  expect(texts(50, 50).slice(0, 4)).toEqual(['1', '50,0\u202f%', '2', '50,0\u202f%']);
  expect(texts(50, 50).filter((text) => text.includes('%'))).toHaveLength(2);
  expect(texts(99, 1).filter((text) => text.includes('%'))).toHaveLength(2);
});
test('"Donnée protégée" is never cut', () => {
  const result = resultOf({ points: [...groups(50, 20), masked('G8'), masked('G9')], total: 100 });
  for (const kind of ['donut', 'stacked-bar-100', 'bar'] as const)
    for (const width of [30, 40, 50, 60]) {
      const texts = textsOf(draw(kind, result, width, 42)).join(' ');
      expect(texts).toMatch(/Donnée protégée|Cadre trop petit/);
    }
  expect(textsOf(draw('donut', result, 60, 42))).toContain('Donnée protégée');
});
test('values that do not fit beside their bars give way to an axis', () => {
  const drawing = draw('grouped-bar', compared(ZONES, [40, 40, 36, 38, 39, 35, 8]), 60, 42);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Non renseigné', '0', '20', '40', '60']));
  expect(textsOf(drawing)).not.toContain('51');
  expect(faults(drawing, 60, 42)).toEqual([]);
});
test('a short line carries its values, a dense one has an axis', () => {
  const years = resultOf({
    grouping: { kind: 'time', unit: 'year' },
    points: [182, 201, 176, 224, 240].map((value, i) => ({ key: `${2020 + i}`, label: '', value })),
  });
  expect(textsOf(draw('line', years, 180, 65))).toEqual(expect.arrayContaining(['182', '176', '240']));
  expect(textsOf(draw('line', byMonth([26, 22, 14, 13, 14, 22, 19, 32, 18, 21, 20, 19, 9])))).toContain('0');
});
test('with values on the line, the dates follow the zero line', () => {
  const drawing = draw('line', byMonth([26, 22, 14, null, 14, 22, 19, 32, 18, 21, 20, 19]), 180, 65);
  expect(textsOf(drawing)).toContain('26');
  const paths = nodesOf(drawing, 'path').map(({ attributes }) => String(attributes.d));
  const zero = Number(paths.map((d) => /^M0,([\d.]+)H180$/.exec(d)?.[1]).find(Boolean));
  const date = nodesOf(drawing, 'text').find((node) => textsOf(node).includes('mars'));
  expect(Number(date?.attributes.y) - zero).toBeLessThan(6);
  const lowest = Math.max(...paths.flatMap((d) => pathPoints(d).map(([, y]) => y)));
  expect(lowest).toBeCloseTo(zero, 2);
});
test('a protected slice does not overlap the slices beside it', () => {
  const points = [...groups(50, 20), masked('G8'), masked('G9')];
  const drawing = draw('donut', resultOf({ points, total: 100 }), 90, 55);
  const paths = nodesOf(drawing, 'path').map(({ attributes }) => attributes);
  const reach = (fill: boolean) =>
    Math.max(
      ...paths
        .filter((path) => String(path.d).startsWith('M') && (path.fill === 'none') !== fill)
        .slice(0, 1)
        .flatMap((path) => pathPoints(String(path.d)).map(([x, y]) => Math.hypot(x, y))),
    );
  expect(reach(false)).toBeCloseTo(reach(true), 2);
});
test('classes are drawn in the order of their keys, however the groups arrive', () => {
  const drawing = draw('histogram', classes('10', '0', '20'));
  expect(textsOf(drawing).filter((text) => text.endsWith('min'))).toEqual(['0 min', '10 min', '20 min']);
  expect(barsOf(drawing).map(({ attributes: a }) => a.x)).toEqual([0, 30, 60]);
  expect(textsOf(drawing).slice(0, 3)).toEqual(['11', '10', '12']);
});
const named = (...labels: string[]) =>
  resultOf({ points: labels.map((label, i) => ({ key: `K${i}`, label, value: 50 - 5 * i })), total: null });
const PLACES = ['nord', 'sud', 'est'].map((place) => `Atelier de réparation du quartier ${place}`);
test('two names are never cut into the same one', () => {
  const quarters = resultOf({
    grouping: { kind: 'time', unit: 'quarter' },
    points: ['2023-Q4', '2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4'].map((key) => ({
      key,
      label: '',
      value: 9,
    })),
  });
  expect(textsOf(draw('donut', quarters, 60, 42))).toEqual(expect.arrayContaining(['T4 2023', 'T4 2024']));
  // On two lines when there is room.
  for (const kind of ['donut', 'stacked-bar-100', 'bar'] as const)
    expect(textsOf(draw(kind, named(...PLACES), 90, 60)).join(' '), kind).toContain('quartier sud');
  // Otherwise cut in the middle: the last word is what tells them apart.
  const names = [...PLACES, 'Halle', 'Dépôt', 'Selle', 'Pneus', 'Roues'];
  const cut = ['nord', 'sud', 'est'].map((place) => expect.stringMatching(`^Ate.*… ${place}$`));
  expect(textsOf(draw('donut', named(...PLACES), 60, 42))).toEqual(expect.arrayContaining(cut));
  for (const kind of ['stacked-bar-100', 'bar'] as const)
    expect(textsOf(draw(kind, named(...names), 60, 42)), kind).toEqual(
      expect.arrayContaining([...cut, 'Halle']),
    );
  // The same name twice in the data is not the fault of the drawing.
  expect(textsOf(draw('bar', named('Halle', 'Halle')))).toContain('Halle');
});
test('names that clash once cut keep their last word, or are refused', () => {
  // One unit of width per letter.
  const cut = (width: number, ...names: string[]) =>
    namesOf(names, width, 1, { measure: (text) => text.length, cutMiddle: true });
  // Only those that clash.
  expect(cut(12, 'Atelier du nord', 'Atelier du nez', 'Dépôt des roues')).toEqual([
    ['Atelie… nord'],
    ['Atelier… nez'],
    ['Dépôt des r…'],
  ]);
  // Three letters before the last word, not fewer.
  expect(cut(9, 'Atelier nord', 'Atelier sud')).toEqual([['Ate… nord'], ['Atel… sud']]);
  expect(cut(8, 'Atelier nord', 'Atelier sud')).toBeNull();
  // The same last word, or a single word.
  expect(cut(12, 'Atelier du quai nord', 'Atelier du parc nord')).toBeNull();
  expect(cut(8, 'Intercommunal', 'Intercommunautaire')).toBeNull();
});
test('a word is cut with an ellipsis, not split over two lines', () => {
  const texts = textsOf(draw('donut', named('Anticonstitutionnellement', 'Halle'), 60, 42));
  expect(texts.some((text) => /^Anti.*…$/.test(text))).toBe(true);
});
test('the unit is written after a word that suits all of them', () => {
  expect(textsOf(draw('bar', resultOf({ unit: 'pour 1 000 habitants' })))).toContain(
    'Unité : pour 1 000 habitants',
  );
});
test('few bars use the whole width, without becoming slabs', () => {
  const drawing = draw('bar', resultOf({ points: groups(51, 30, 12) }), 180, 65);
  const bars = barsOf(drawing).map(({ attributes: a }) => a);
  expect(bars.map(({ width }) => width)).toEqual([20, 20, 20]);
  expect(bars.map(({ x }) => x)).toEqual([20, 80, 140]);
  expect(nodesOf(drawing, 'path').some(({ attributes }) => /^M0,[\d.]+H180$/.test(attributes.d ?? ''))).toBe(
    true,
  );
});
test('a zero has no surface among many bars either', () => {
  const values = Array.from({ length: 60 }, (_, i) => (i % 3 ? 10 + i : 0));
  const months = byMonth(values);
  const points = months.points.map((point) => ({ ...point, previous: point.value }));
  const drawing = draw('grouped-bar', { ...months, compare: 'previous-year', points }, 180, 60);
  const paths = nodesOf(drawing, 'path').map(({ attributes }) => attributes);
  const series = paths.filter((a) => a.d?.includes('v') && (a.fill === color || a.stroke === color));
  expect(series).toHaveLength(2);
  for (const { d = '' } of series) expect(d.match(/M/g)).toHaveLength(40);
  // A tiny value of the comparison is a thin bar, not an outline larger than it.
  const tiny = points.map((point, i) => ({ ...point, previous: i === 1 ? 0.2 : point.value }));
  const thin = nodesOf(
    draw('grouped-bar', { ...months, compare: 'previous-year', points: tiny }, 180, 60),
    'path',
  );
  expect(thin.find(({ attributes: a }) => a.fill === color)?.attributes.d?.match(/M/g)).toHaveLength(41);
});
test('a thin slice is not hidden by the lines beside it', () => {
  const drawing = draw('donut', resultOf({ points: groups(500, 300, 2, 198), total: 1000 }), 90, 55);
  const [ring] = nodesOf(drawing, 'g');
  const lines = (ring?.children ?? []).flatMap((node) =>
    typeof node !== 'string' && node.attributes.stroke === DEFAULT_THEME.colors.background
      ? [node.attributes['stroke-width'] as number]
      : [],
  );
  // Length of the arc of the thin one, in the middle of the ring.
  const arc = 0.002 * 2 * Math.PI * 18.7 * 0.79;
  expect(lines).toHaveLength(4);
  expect(lines.filter((width) => width === 0.4)).toHaveLength(2);
  for (const width of lines) expect(width === 0.4 || width < arc / 2).toBe(true);
});
test('a part that is not zero is never written as zero', () => {
  for (const kind of ['donut', 'stacked-bar-100'] as const) {
    const texts = textsOf(draw(kind, resultOf({ points: groups(60000, 40000, 1, 0), total: null })));
    expect(texts).toEqual(
      expect.arrayContaining(['60,0\u202f%', '40,0\u202f%', '<\u00a00,1\u202f%', '0,0\u202f%']),
    );
  }
});
test('a stacked bar is in the middle of a tall frame', () => {
  const drawing = draw('stacked-bar-100', resultOf({ points: groups(117, 51), total: 168 }), 90, 90);
  const { texts, points } = read(drawing);
  const top = Math.min(...points.map(([, y]) => y));
  const bottom = 90 - Math.max(...texts.map((text) => text.bottom));
  expect(top).toBeGreaterThan(15);
  expect(Math.abs(top - bottom)).toBeLessThan(2);
});
test('what carries information stands out from the background', () => {
  const { background, text } = DEFAULT_THEME.colors;
  const points = [...groups(20, 0, null), masked('G8'), masked('G9')];
  const results: [ChartKind, DataResult][] = [
    ['bar', resultOf({ points })],
    ['line', byMonth([1, null, 5])],
    ['donut', resultOf({ points: groups(1, 2, 3, 4, 5) })],
  ];
  for (const [kind, result] of results) {
    const nodes = ['path', 'rect', 'text'].flatMap((tag) => nodesOf(draw(kind, result), tag as 'path'));
    for (const { attributes: a, tag } of nodes) {
      const ink = [a.fill, a.stroke].filter((c) => c && c !== 'none' && c !== background);
      for (const c of ink)
        if (c !== DEFAULT_THEME.colors.line)
          expect(contrastRatio(c as string, background)).toBeGreaterThanOrEqual(tag === 'text' ? 4.5 : 3);
    }
  }
  expect(contrastRatio(text, tint(color as string, background))).toBeGreaterThan(7);
  expect(tint('#000000', '#ffffff')).toBe('#bfbfbf');
});

test('the place of a masked group tells nothing', () => {
  const [a, b, c] = [masked('A'), masked('B'), masked('C')];
  const [x, y] = groups(50, 20) as [DataPoint, DataPoint];
  const orders = [
    [x, a, y, b, c, others(7)],
    [x, y, c, b, a, others(7)],
    [b, x, y, others(7), a, c],
  ];
  for (const kind of ['bar', 'grouped-bar', 'donut', 'stacked-bar-100'] as const) {
    const results = orders.map((points) => ({
      ...resultOf({ points, total: 100 }),
      compare: 'previous-year' as const,
    }));
    const withPrevious = results.map((result) => ({
      ...result,
      points: result.points.map((point) => (point.masked ? point : { ...point, previous: 9 })),
    }));
    expect(new Set(withPrevious.map((result) => JSON.stringify(draw(kind, result)))).size).toBe(1);
    expect(new Set(withPrevious.map((result) => describeChart(kind, result))).size).toBe(1);
  }
  // Classes stay in the order of their keys, masked ones included.
  const byClass = [10, 0, 20].map(
    (key): DataPoint =>
      key === 10 ? { ...masked('10') } : { key: `${key}`, label: `${key}`, value: key + 1 },
  );
  expect(
    chartProblems('histogram', resultOf({ points: [byClass[1], byClass[2], byClass[0]] as DataPoint[] })),
  ).toEqual([]);
});
test('masked parts are one part without a figure; a single one would be the rest', () => {
  for (const kind of ['donut', 'stacked-bar-100'] as const) {
    const two = resultOf({ points: [...groups(50, 20), masked('G8'), masked('G9')], total: 100 });
    const texts = textsOf(draw(kind, two));
    expect(texts).toEqual(expect.arrayContaining(['50,0\u202f%', '20,0\u202f%', 'Donnée protégée']));
    expect(texts).not.toContain('30,0\u202f%');
    for (const unsafe of [
      { ...two, points: [...groups(50, 20), masked('G8')] },
      { ...two, total: null },
      { ...two, total: 70 },
    ]) {
      expect(chartProblems(kind, unsafe)).toEqual(['all-masked']);
      expect(textsOf(draw(kind, unsafe)).join(' ')).toBe('Donnée protégée');
    }
  }
});

// Park-Miller, exact in a double.
function random(seed: number) {
  let state = seed;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
  return { next, pick: <T>(list: readonly T[]) => list[next(list.length)] as T };
}
const LABELS = [
  '',
  ' ',
  'A',
  'Zone nord',
  'Très long libellé d’une zone imaginaire '.repeat(8),
  'x'.repeat(9000),
  'مرحبا بالعالم',
  'שלום עולם',
  '👩‍👩‍👧‍👦'.repeat(20),
  '🚲 vélos',
  '\u202eenvers',
  'a\u0000b\nc\ud800',
  '<b>&"',
];
const SERIES: ((next: (limit: number) => number) => number)[] = [
  (next) => next(1000),
  (next) => next(1000) - 500,
  (next) => -next(50),
  () => 0,
  () => 42,
  (next) => 1000 + next(9) / 3,
  (next) => next(7) / 1e9,
  (next) => (next(3) - 1) * 1.7e308,
  (next) => 10 ** (next(600) - 320),
  (next) => next(1e6) * 1e12,
];
function randomResult(seed: number): DataResult {
  const { next, pick } = random(seed);
  const [size, series, holes] = [pick([1, 1, 2, 3, 5, 8, 12, 24, 100]), pick(SERIES), pick([0, 0, 3, 8])];
  const grouping = pick<DataResult['grouping']>([
    { kind: 'time', unit: 'month' },
    { kind: 'time', unit: 'quarter' },
    { kind: 'time', unit: 'year' },
    { kind: 'dimension', dimension: 'zone', name: pick(LABELS) },
  ]);
  const compare = pick(['none', 'previous-period', 'previous-year'] as const);
  const named = next(2) === 0;
  const points = Array.from({ length: size }, (_, i): DataPoint => {
    const year = 1990 + i;
    const keys = {
      month: `${1990 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      quarter: `${1990 + Math.floor(i / 4)}-Q${(i % 4) + 1}`,
      year: `${year}`,
    };
    const key = grouping.kind === 'time' ? keys[grouping.unit] : `${i}`;
    const label = named ? `Zone ${i}` : pick(LABELS);
    const state = holes ? next(holes) : 2;
    if (state === 0) return { key, label, value: null, masked: true };
    if (state === 1) return { key, label, value: null };
    return { key, label, value: series(next) + 0, previous: next(5) ? series(next) + 0 : null };
  });
  const totalMasked = next(12) === 0;
  const sum = points.reduce((total, { value }) => total + (value ?? 0), 0);
  return dataResultSchema.parse({
    ...resultOf(),
    grouping,
    compare,
    points,
    unit: pick(['', '%', 'min', 'kilomètres parcourus par jour ouvré', '\u0000']),
    decimals: next(4),
    additivity: pick(['sum', 'sum', 'ratio']),
    total: totalMasked || !Number.isFinite(sum) ? null : sum + next(50),
    ...(totalMasked ? { totalMasked: true } : {}),
  });
}
const FRAMES = [
  [12, 8],
  [30, 20],
  [60, 40],
  [90, 60],
  [180, 60],
  [180, 120],
  [40, 150],
] as const;
test.each(KINDS)(
  '%s: no fault in any random result',
  (kind) => {
    let drawn = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const result = randomResult(seed);
      const [width, height] = FRAMES[seed % FRAMES.length] as (typeof FRAMES)[number];
      const drawing = draw(kind, result, width, height);
      expect(faults(drawing, width, height), `seed ${seed}`).toEqual([]);
      expect(svgNodeSchema.safeParse(drawing).success, `seed ${seed}`).toBe(true);
      expect(withinLimits([drawing, describeChart(kind, result)]), `seed ${seed}`).toBe(true);
      expect(draw(kind, result, width, height)).toEqual(drawing);
      if (nodesOf(drawing, 'path').length + nodesOf(drawing, 'rect').length > 0) drawn++;
    }
    // Most are real drawings, not sentences.
    expect(drawn).toBeGreaterThan(kind === 'donut' || kind === 'stacked-bar-100' ? 40 : 100);
  },
  60_000,
);

test('thirty of the largest drawings fit in a document', () => {
  const values = Array.from({ length: 1000 }, (_, i) => (i % 7 === 3 ? null : 100 + ((i * 37) % 900)));
  const months = byMonth(values);
  const points = months.points.map((point, i) => ({ ...point, previous: i % 5 === 0 ? null : 300 }));
  const parts = (count: number) =>
    resultOf({ points: groups(...Array.from({ length: count }, (_, i) => 90 - i)) });
  const largest: Record<Basic, DataResult[]> = {
    bar: [months, parts(40), byMonth(values.slice(0, 40))],
    'grouped-bar': [
      { ...months, compare: 'previous-year', points },
      compared(groups(...values.slice(0, 20)), values.slice(4, 24)),
    ],
    histogram: [months, byMonth(values.slice(0, 40))],
    line: [months, byMonth(values.map((value, i) => (i % 2 ? value : null)))],
    area: [months, byMonth(values.map((value, i) => (i % 2 ? value : null)))],
    donut: [parts(5)],
    'stacked-bar-100': [parts(8)],
  };
  const counts = KINDS.map((kind) => {
    const all = largest[kind].map((result) => {
      const drawing = draw(kind, result, 420, 200);
      expect(faults(drawing, 420, 200)).toEqual([]);
      expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
      return read(drawing).values;
    });
    return [kind, Math.max(...all)] as const;
  });
  for (const [kind, count] of counts) expect(count * 30, kind).toBeLessThan(50_000);
});

test('the forms of phase 1 are the same as in phase 1, to the byte', () => {
  const cases = [
    resultOf(),
    resultOf({ points: groups(117, 51), total: 168 }),
    resultOf({ points: [...groups(50, 20), masked('G8'), masked('G9')], total: 100 }),
    resultOf({ points: groups(0, 0), total: 0 }),
    resultOf({ points: groups(3, -2, null), unit: 'min', total: 1 }),
    resultOf({ points: groups(1e301, 2), total: 1e301 }),
    resultOf({ points: [], total: null, period: null }),
    resultOf({ points: [], total: null, totalMasked: true }),
    resultOf({ grouping: { kind: 'none' }, points: [] }),
    resultOf({ additivity: 'ratio', unit: '%', decimals: 1 }),
    compared(groups(10, 20, 30), [12, null, 28]),
    byMonth([3, 5, 4, null, 9, 7, 11, 12, 10, 14, 13, 16]),
    ...Array.from({ length: 200 }, (_, seed) => randomResult(seed + 1)),
  ];
  const digests = KINDS.map((kind) => {
    const hash = createHash('sha256');
    for (const result of cases)
      for (const [width, height] of FRAMES) hash.update(JSON.stringify(draw(kind, result, width, height)));
    for (const result of cases) hash.update(describeChart(kind, result) + chartProblems(kind, result));
    return `${kind} ${hash.digest('hex').slice(0, 16)}`;
  });
  expect(digests).toMatchInlineSnapshot(`
    [
      "bar 6cb20733484ba3ec",
      "grouped-bar 7a8deba261358826",
      "stacked-bar-100 9dfc894934c72ea5",
      "line d17e8fb85da78983",
      "area 714282c285a0bba8",
      "donut b4722b831ad2c7c4",
      "histogram ecda351dd6e82987",
    ]
  `);
}, 60_000);

test('bars fill a high frame only where they are asked to', () => {
  const heights = (isRoomy?: boolean) =>
    nodesOf(
      renderChart('bar', inputOf(resultOf({ points: groups(9, 8, 7, 6, 5, 4, 3, 2, 1), total: 45 })), {
        ...contextOf(50, 200),
        ...(isRoomy && { isRoomy }),
      }),
      'rect',
    )
      .filter(({ attributes }) => attributes.fill === color)
      .map(({ attributes: { y, height } }) => Number(y) + Number(height));
  expect(Math.max(...heights())).toBeLessThan(120);
  expect(Math.max(...heights(true))).toBeGreaterThan(180);
});

test('a low frame keeps the axis of a high one: a curve far from zero is not flat', () => {
  const result = byMonth([800, 930, 830, 1100, 1000, 1080]);
  for (const height of [90, 34, 28]) {
    const drawing = draw('line', result, 60, height);
    expect(textsOf(drawing), `${height} mm`).toContain('Axe ne partant pas de zéro');
    expect(textsOf(drawing), `${height} mm`).not.toContain('0');
    expect(faults(drawing, 60, height)).toEqual([]);
  }
});

test('several groups that share a value are one mark, with their label', () => {
  const shared = { key: 'G1', label: 'B et C ensemble', value: 12, members: ['G1', 'G2'] };
  const result = resultOf({ points: [...groups(30), shared], total: 42 });
  expect(textsOf(draw('bar', result)).join(' ')).toContain('B et C ensemble');
  expect(describeChart('bar', result)).toContain('Minimum : B et C ensemble');
  // What was put forward is in a group: the group is.
  const options = { ...neutralOptions(), highlight: 'G2' };
  expect(inputOf(result, { options }).options.highlight).toBe('G1');
  // Months: the label of the group, not that of its first one.
  const months = byMonth([30, 12]);
  const [first] = months.points as [DataPoint];
  const two = {
    key: '2020-02',
    label: 'février et mars 2020 ensemble',
    value: 12,
    members: ['2020-02', '2020-03'],
  };
  expect(describeChart('line', { ...months, points: [first, two] })).toContain(
    'février et mars 2020 ensemble',
  );
});
