import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  dataResultSchema,
  neutralOptions,
  svgNodeSchema,
} from '../../schema/index.ts';
import { fit } from '../draw.ts';
import { chartProblems, describeChart, inputOf, prepareCharts, renderChart } from '../index.ts';
import {
  byMonth,
  contextOf,
  faults,
  masked,
  nodesOf,
  pathPoints,
  read,
  resultOf,
  textsOf,
  ZONES,
} from '../testing/index.ts';
import { multiples } from './multiples.ts';

beforeAll(() => prepareCharts(['bar']));
const NAMES = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate', 'Teal'];
const MONTHS = byMonth([3, 5, 4, 8, 9, 7]);
// One series for each name: its values are those of the result, times its factor.
const splitOf = (
  result: DataResult,
  factors: number[],
  change = (_: number, points: DataPoint[]) => points,
) =>
  dataResultSchema.parse({
    ...result,
    split: { kind: 'dimension', dimension: 'zone', name: 'Zone' },
    series: factors.map((factor, i) => ({
      ...{ key: `S${i}`, label: NAMES[i] ?? `Zone ${i}` },
      points: change(
        i,
        result.points.map((point) => ({ ...point, value: (point.value ?? 0) * factor })),
      ),
    })),
  });
const inputWith = (result: DataResult, options = {}) =>
  inputOf(result, { options: { ...neutralOptions(), multiples: true, ...options } });
const draw = (kind: ChartKind, result: DataResult, width = 180, height = 90, options = {}) =>
  renderChart(kind, inputWith(result, options), contextOf(width, height));
const seven = [10, 1, 1, 1, 1, 1, 1];
const marksOf = (drawing: ReturnType<typeof draw>, color = DEFAULT_THEME.series[0]) =>
  nodesOf(drawing, 'path').filter(({ attributes: a }) => a.stroke === color || a.fill === color);

test.each(['line', 'area', 'bar'] as const)('%s: seven panels share one scale', (kind) => {
  const drawing = draw(kind, splitOf(MONTHS, seven));
  expect(faults(drawing, 180, 90)).toEqual([]);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(NAMES));
  const heights = marksOf(drawing).map(({ attributes: a }) => {
    const ys = pathPoints(a.d ?? '').map(([, y]) => y);
    return Math.max(...ys) - Math.min(...ys);
  });
  expect(heights).toHaveLength(7);
  // Ten times the values, ten times the height.
  expect(heights[0] as number).toBeCloseTo(10 * (heights[1] as number), 1);
  expect(new Set(heights.slice(1)).size).toBe(1);
});
test('the axis of the values is written once for each row', () => {
  const zeros = read(draw('line', splitOf(MONTHS, seven))).texts.filter(({ text }) => text === '0');
  const rows = new Set(
    read(draw('line', splitOf(MONTHS, seven)))
      .texts.filter(({ text }) => NAMES.includes(text))
      .map(({ top }) => top),
  );
  expect(zeros).toHaveLength(rows.size);
});
test('groups are named once on the left, in the same order, with a value beside each bar', () => {
  const drawing = draw('bar', splitOf(resultOf(), [1, 0.5, 2]), 180, 60);
  expect(faults(drawing, 180, 60)).toEqual([]);
  const texts = textsOf(drawing);
  expect(texts.filter((text) => text === 'Non renseigné')).toHaveLength(1);
  const widths = nodesOf(drawing, 'rect').map(({ attributes: a }) => a.width ?? 0);
  expect(widths).toHaveLength(3 * ZONES.length);
  expect(widths[ZONES.length] as number).toBeCloseTo((widths[0] as number) / 2, 1);
});
test('a protected series says so in its panel, and its place tells nothing', () => {
  const hide = (at: number) =>
    splitOf(MONTHS, [3, 2, 1], (i, points) =>
      i === at ? points.map(({ key }) => ({ ...masked(key), label: key })) : points,
    );
  for (const kind of ['line', 'bar'] as const) {
    const drawing = draw(kind, hide(0));
    expect(textsOf(drawing).filter((text) => text === 'Donnée protégée')).toHaveLength(1);
    const names = read(drawing).texts.filter(({ text }) => NAMES.includes(text));
    expect(names.at(-1)?.text).toBe('Amber');
    expect(faults(drawing, 180, 90)).toEqual([]);
  }
});
test('a protected value is hatched, a missing one has a cross', () => {
  const result = splitOf(MONTHS, [1, 1], (i, points) =>
    points.map((point, j) =>
      i === 0 && j < 2
        ? { ...masked(point.key), label: point.key }
        : i === 1 && j === 3
          ? { ...point, value: null }
          : point,
    ),
  );
  expect(textsOf(draw('line', result))).toEqual(
    expect.arrayContaining(['Donnée protégée', 'Non disponible']),
  );
});
test('a series or a group is highlighted', () => {
  const { accent } = DEFAULT_THEME.colors;
  const accents = (highlight: string, kind: ChartKind = 'bar') =>
    marksOf(draw(kind, splitOf(MONTHS, [1, 2, 3]), 180, 90, { highlight }), accent).length;
  expect(accents('S1')).toBe(1);
  expect(accents('S1', 'line')).toBe(1);
  expect(accents('2020-02')).toBe(3);
  expect(accents('2020-02', 'line')).toBe(3);
  expect(accents('gone')).toBe(0);
});
test('without series, says what is missing; another form ignores the option', () => {
  expect(chartProblems('bar', inputWith(resultOf()))).toEqual(['needs-series']);
  expect(textsOf(draw('bar', resultOf())).join(' ')).toBe('Il faut un second regroupement');
  // Every column is protected: none is given.
  const none = { ...splitOf(resultOf(), [1, 1]), series: [] };
  expect(chartProblems('bar', inputWith({ ...none, seriesMasked: true }))).toEqual(['all-masked']);
  expect(chartProblems('bar', inputWith(none))).toEqual(['no-data']);
  expect(chartProblems('stacked-bar-100', inputWith(resultOf()))).toEqual([]);
  expect(chartProblems('line', inputWith(splitOf(resultOf(), [1, 1])))).toEqual(['not-ordered']);
});
test('annotations have no place in panels, which is told', () => {
  const annotations = [{ kind: 'line', at: 10, label: 'Objectif' }];
  expect(chartProblems('bar', inputWith(splitOf(MONTHS, [1, 2]), { annotations }))).toEqual([
    'annotation-hidden',
  ]);
});
// Without its form, which may be in a family of its own. Null: too small.
const panelsIn = (kind: ChartKind, result: DataResult, width: number, height: number) => {
  const form = multiples(kind, inputWith(result));
  return fit(contextOf(width, height), 9, (pen) => form(pen)?.nodes ?? null);
};
test('no fault in any frame, whatever the series', () => {
  let drawn = 0;
  const base = [
    MONTHS,
    byMonth(Array.from({ length: 36 }, (_, i) => i % 7)),
    resultOf(),
    byMonth([-3, 4, 0, 8]),
  ];
  for (const result of base)
    for (const kind of ['line', 'area', 'bar', 'lollipop'] as const)
      for (const count of [2, 5, 12])
        for (const [width, height] of [
          [40, 30],
          [60, 90],
          [90, 60],
          [180, 65],
          [180, 200],
        ] as const) {
          const series = splitOf(
            result,
            Array.from({ length: count }, (_, i) => 1 + i),
          );
          if (result.grouping.kind !== 'time' && (kind === 'line' || kind === 'area')) continue;
          const drawing = panelsIn(kind, series, width, height);
          if (!drawing) continue;
          expect(faults(drawing, width, height), `${kind} ${count} ${width}×${height}`).toEqual([]);
          drawn++;
        }
  expect(drawn).toBeGreaterThan(80);
});

test('the text alternative names the panels, and counts what is protected in them', () => {
  const result = splitOf(MONTHS, [3, 1, 2], (i, points) =>
    points.map((point, j) =>
      i === 0 && j < 2
        ? { ...masked(point.key), label: point.key }
        : i === 1 && j === 3
          ? { ...point, value: null }
          : point,
    ),
  );
  for (const kind of ['line', 'bar'] as const) {
    const text = describeChart(kind, inputWith(result));
    // The one that hides something comes last, as in the drawing: its rank tells nothing.
    expect(text).toContain('3 vignettes à la même échelle : Cobalt, Émeraude, Amber.');
    expect(text).toContain('2 valeurs protégées.');
    expect(text).toContain('1 valeur non disponible.');
    // The highest of those drawn, not of their sums.
    expect(text).toContain('Maximum affiché : Amber, mai 2020, 27.');
    expect(text).not.toContain('Total');
  }
  // The option is only for some forms.
  expect(describeChart('histogram', inputWith(result))).not.toContain('vignettes');
});
test('the text alternative of panels stays short', () => {
  const long = 'Atelier '.repeat(25);
  const result = splitOf(
    resultOf({ name: long, unit: long }),
    Array.from({ length: 12 }, (_, i) => i + 1),
  );
  const named = { ...result, series: result.series?.map((one) => ({ ...one, label: long + one.key })) };
  const annotations = Array.from({ length: 8 }, () => ({ kind: 'line', at: 10, label: long.slice(0, 120) }));
  expect(describeChart('bar', inputWith(named, { annotations })).length).toBeLessThan(2000);
});
