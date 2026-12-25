import {
  type ChartInput,
  type ChartKind,
  type ChartProblem,
  chartKindSchema,
  chartProblems,
  chartRefusal,
  type DataPoint,
  type DataResult,
  describeChart,
  describeTable,
  loadTable,
  neutralOptions,
  prepareCharts,
  renderChart,
  renderTable,
  type SvgNode,
  svgToString,
} from '@mapstudio/core';
import { beforeAll, expect, test } from 'vitest';
import { byMonth, contextOf, resultOf } from '../../../core/src/charts/testing/index.ts';
import { chartInputOf, type Loaded } from './bindings.ts';
import { togetherOf } from './together.ts';

const context = contextOf(170, 120);
const kinds = chartKindSchema.options;
beforeAll(() => Promise.all([prepareCharts(kinds), loadTable()]));

const point = (key: string, value: number, label = key): DataPoint => ({ key, label, value });
const pointsOf = (keys: string[], values: number[]) =>
  keys.map((key, i) => point(key, values[i % values.length] as number));
const crossed = (base: DataResult, more: Partial<DataResult> = {}): DataResult => ({
  ...base,
  split: { kind: 'dimension', dimension: 'outcome', name: 'Issue' },
  series: ['Femmes', 'Hommes'].map((label, i) => ({
    ...{ key: label, label },
    points: base.points.map((one) => ({ ...one, value: Math.floor(((one.value ?? 0) + i) / 2) })),
  })),
  ...more,
});
const VALUES = [51, 45, 37, 33];
const NAMES = ['Amber', 'Cobalt', 'Indigo', 'Slate'];
const spread = { low: 1, q1: 2, median: 30, q3: 60, high: 90 };
/** The data of the main indicator: each form draws at least one of them. */
const plain = resultOf({ points: pointsOf(NAMES, VALUES), total: 166 });
const months = byMonth(VALUES, { total: 166 });
const mains: DataResult[] = [
  plain,
  crossed(plain),
  months,
  crossed(months),
  { ...plain, points: plain.points.map((one) => ({ ...one, spread })) },
  crossed(resultOf({ points: pointsOf(['0-4', '5-9', '10-14', '15-19'], VALUES), total: 166 })),
  {
    ...{ ...plain, compare: 'previous-year', previousTotal: 90 },
    points: plain.points.map((one) => ({ ...one, previous: (one.value ?? 0) - 20 })),
  },
  { ...plain, ...{ unit: '%', additivity: 'ratio', total: 42 } },
  // Slopes: two periods.
  { ...crossed(plain), split: { kind: 'time', unit: 'year' } },
];
const besideOf = (main: DataResult): Loaded => {
  const other = (name: string, factor: number): DataResult => {
    const { split: _, series: __, ...base } = main;
    return { ...base, name, points: main.points.map((one, i) => ({ ...one, value: factor + 7 * i })) };
  };
  const reference = { ...resultOf({ points: [], total: 40 }), name: 'Son secteur' };
  return { result: main, others: [other('Délai', 71), other('Pièces', 83)], reference };
};
const optionsOf = (kind: ChartKind) => ({
  ...neutralOptions(),
  // The share of one group.
  highlight: kind === 'pictograms' ? 'Amber' : null,
  // Its only marks are those events.
  annotations: kind === 'timeline' ? [{ kind: 'event' as const, key: '2020-02', label: 'Fête' }] : [],
});
const shownBy = (kind: ChartKind, input: ChartInput) =>
  svgToString(renderChart(kind, input, context)) + describeChart(kind, input, context);

type Use = 'others' | 'reference' | 'neither' | ChartProblem;
// A new form comes here too: it says what it does with them.
const USES: Record<ChartKind, Use> = {
  bar: 'neither',
  'grouped-bar': 'neither',
  'stacked-bar-100': 'neither',
  line: 'neither',
  area: 'neither',
  donut: 'neither',
  histogram: 'neither',
  lollipop: 'neither',
  dumbbell: 'others',
  ranking: 'neither',
  'reference-bar': 'reference',
  bullet: 'reference',
  'stacked-area': 'neither',
  slope: 'neither',
  timeline: 'neither',
  waffle: 'neither',
  pictograms: 'neither',
  'box-plot': 'neither',
  pyramid: 'neither',
  scatter: 'others',
  bubble: 'others',
  heatmap: 'neither',
  // Until a screen gives the outlines of the zones.
  'schematic-map': 'needs-zones',
  'locator-map': 'needs-zones',
};
test.each(kinds)(
  '%s draws the other indicators and the reference that it is given, or says why not',
  (kind) => {
    const use = USES[kind];
    const options = optionsOf(kind);
    const inputs = mains.map((main) => chartInputOf(besideOf(main), options));
    if (use !== 'others' && use !== 'reference' && use !== 'neither') {
      expect(new Set(inputs.map((input) => chartRefusal(kind, input)))).toEqual(new Set([use]));
      return;
    }
    const drawn = inputs.filter(
      (input) =>
        chartRefusal(kind, input) === null &&
        // Its two values are then those of the two periods.
        (kind !== 'dumbbell' || input.result.compare === 'none'),
    );
    expect(drawn.length).toBeGreaterThan(0);
    for (const input of drawn) {
      const all = shownBy(kind, input);
      for (const [given, without] of [
        ['others', { ...input, others: [] }],
        ['reference', { ...input, reference: null }],
      ] as const) {
        if (given !== use) expect(shownBy(kind, without)).toBe(all);
        else expect(chartRefusal(kind, without)).toMatch(/^needs-/);
      }
    }
  },
);

/** What a reader sees, without the marks: a position is not a figure. */
const wordsOf = (node: SvgNode): string =>
  node.children.map((child) => (typeof child === 'string' ? child : ` ${wordsOf(child)} `)).join('');
const figuresIn = (text: string) => new Set(text.match(/\d+/g)?.map(Number));
const protectedIn = (loaded: Loaded, i: number): Loaded => ({
  ...loaded,
  others: loaded.others.map((other, at) =>
    at === 0
      ? {
          ...other,
          ...{ total: null, totalMasked: true as const },
          points: other.points.map(({ key, label, ...one }, rank) =>
            rank === i ? { key, label, value: null, masked: true as const } : { key, label, ...one },
          ),
        }
      : other,
  ),
});
test.each([...kinds, 'table'] as const)('%s: a group protected for one indicator is told by none', (kind) => {
  for (const main of mains) {
    const loaded = togetherOf(protectedIn(besideOf(main), 1));
    const secrets = [main, ...besideOf(main).others].flatMap(({ points, total, series = [] }) => [
      ...[total, points[1]?.value],
      ...series.map((one) => one.points[1]?.value),
    ]);
    const input = chartInputOf(loaded, kind === 'table' ? neutralOptions() : optionsOf(kind));
    const decor = { bars: true, arrows: true, heat: true, sparkline: true };
    const said =
      kind === 'table'
        ? wordsOf(renderTable(input, decor, context)) + describeTable('', input, decor)
        : wordsOf(renderChart(kind, input, context)) + describeChart(kind, input, context);
    const figures = figuresIn(said);
    expect(secrets.filter((value) => value != null && figures.has(value))).toEqual([]);
    if (kind !== 'table' && USES[kind] !== 'needs-zones')
      expect(chartProblems(kind, input)).toEqual(['all-masked']);
  }
});

test.each([
  ['Son secteur', '', 'Son secteur', 'Moyenne simple'],
  // The author calls the mean as the reference is called.
  ['Son secteur', 'Son secteur', 'Son secteur', 'Son secteur (moyenne simple'],
  // Its name only repeats that of the indicator.
  ['Réparations', '', 'Référence', 'Moyenne simple'],
  ['Moyenne', 'Moyenne', 'Moyenne', 'Moyenne (moyenne simple'],
])('a reference « %s » and a mean « %s », drawn together, are told apart', (name, label, level, mean) => {
  const loaded = besideOf(plain);
  const reference = { ...(loaded.reference as DataResult), name };
  const options = {
    ...neutralOptions(),
    annotations: [{ kind: 'line' as const, at: 'mean' as const, label }],
  };
  const input = chartInputOf({ ...loaded, reference }, options);
  expect(chartProblems('reference-bar', input, context)).toEqual([]);
  const drawing = wordsOf(renderChart('reference-bar', input, context)).replace(/\s+/g, ' ');
  for (const said of [drawing, describeChart('reference-bar', input, context).replace(/\s+/g, ' ')]) {
    expect(said).toContain(`${level} : 40`);
    expect(said).toContain(mean);
    expect(said).toMatch(/oyenne simple[^:]* : 41,5/);
  }
});
