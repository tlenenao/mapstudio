import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  contrastRatio,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  dataPointSchema,
  dataResultSchema,
  neutralOptions,
  type SvgNode,
  svgNodeSchema,
  withinLimits,
} from '../../schema/index.ts';
import { SKINS, themeOf } from '../../theme/index.ts';
import { renderChart } from '../chart.ts';
import { describeChart } from '../describe.ts';
import { createPen } from '../draw.ts';
import { adviseCharts, chartProblems, inputOf, prepareCharts } from '../registry.ts';
import type { ChartInput, Drawn, Shape } from '../shape.ts';
import {
  contextOf,
  faults,
  groups,
  masked,
  measureText,
  nodesOf,
  pathPoints,
  read,
  resultOf,
  textsOf,
} from '../testing/index.ts';
import { DOTS } from './dots.ts';
import { RELATIONS } from './relations.ts';

const KINDS = ['box-plot', 'pyramid', 'scatter', 'bubble', 'heatmap'] as const;
type Kind = (typeof KINDS)[number];
beforeAll(() => prepareCharts(KINDS));

const draw = (kind: ChartKind, input: ChartInput, width = 90, height = 60, body = 10) =>
  renderChart(kind, input, contextOf(width, height, body));
const drawn = (kind: Kind, input: ChartInput, width = 90, height = 60) =>
  (({ ...RELATIONS, ...DOTS })[kind] as Shape).draw(input)(createPen(contextOf(width, height), 8)) as Drawn;
const place = (key: string, label: string, value: number | null, more: Partial<DataPoint> = {}) => ({
  ...{ key, label, value },
  ...more,
});
const spread = (middle: number) => ({
  low: middle - 8,
  q1: middle - 3,
  median: middle,
  q3: middle + 4,
  high: middle + 15,
});
const NAMES = ['Indigo', 'Cobalt', 'Émeraude', 'Ochre', 'Slate', 'Amber', 'Corail'];
const zones = (...values: (number | null)[]) =>
  values.map((value, i) => place(`Z${i}`, NAMES[i] ?? `Zone ${i}`, value));
const spreads = (...middles: number[]) =>
  zones(...middles).map((point) => ({ ...point, spread: spread(point.value as number) }));

const measure = (name: string, unit: string, points: DataPoint[]): DataResult =>
  resultOf({ name, unit, points, additivity: 'none', total: null });
// Horizontal, vertical, size.
const COUNTS = [51, 45, 37, 36, 35, 29, 12];
const DELAYS = [14, 9, 22, 17, 8, 12, 19];
const SIZES = [400, 250, 90, 10, 160, 40, 300];
const related = (
  x: DataPoint[] = zones(...COUNTS),
  y: DataPoint[] = zones(...DELAYS),
  size: DataPoint[] = zones(...SIZES),
) =>
  inputOf(resultOf({ points: x, total: null }), {
    others: [measure('Délai moyen', 'jours', y), measure('Vélos inscrits', '', size)],
  });
const split = (
  points: DataPoint[],
  series: Record<string, (number | null | 'masked')[]>,
  more: Partial<DataResult> = {},
): ChartInput =>
  inputOf(
    resultOf({
      points,
      total: null,
      split: { kind: 'dimension', dimension: 'side', name: 'Côté' },
      series: Object.entries(series).map(([label, values], i) => ({
        ...{ key: `S${i}`, label },
        points: values.map((value, at) => {
          const { key, label } = points[at] as DataPoint;
          return value === 'masked' ? { key, label, value: null, masked: true } : { key, label, value };
        }),
      })),
      ...more,
    }),
  );
const AGES = [
  place('b', '5–9 ans', 60),
  place('a', '0–4 ans', 40),
  place('c', '10–14 ans', 90),
  place('__none__', 'Non renseigné', 7),
];
const ages = (left: (number | null | 'masked')[] = [25, 10, 50, 3], right = [35, 30, 40, 4]) =>
  split(AGES, { Ville: left, Route: right });
const crossed = (...lines: (number | null | 'masked')[][]) =>
  split(
    zones(...(lines[0] ?? []).map((_, i) => 100 - i)),
    Object.fromEntries(lines.map((line, i) => [`Issue ${i + 1}`, line])),
  );
const MATRIX = crossed([12, 25, 31, 44, 58], [71, 16, 22, 38, 49], [63, 27, 19, 80, 95]);
const SAMPLES: Record<Kind, ChartInput> = {
  'box-plot': inputOf(resultOf({ points: spreads(51, 45, 37, 36, 35, 29), unit: 'min' })),
  pyramid: ages(),
  scatter: related(),
  bubble: related(),
  heatmap: MATRIX,
};
const discs = (node: SvgNode) =>
  nodesOf(node, 'path').flatMap(({ attributes: { d = '' } }) =>
    [...d.matchAll(/M(\S+?),(\S+?)A(\S+?),\S+ 0 1 0 (\S+?),/g)].map(([, left, y, r, right]) => ({
      ...{ x: (Number(left) + Number(right)) / 2, y: Number(y), r: Number(r) },
    })),
  );
const discsOf = (kind: Kind, input: ChartInput) =>
  discs({ tag: 'g', attributes: {}, children: drawn(kind, input).nodes });
const INSTEAD = 'Cadre trop petit pour ce graphique';

test.each(KINDS)('%s: no fault in the usual frames, in every skin', (kind) => {
  for (const [width, height] of [
    [60, 40],
    [90, 60],
    [180, 60],
  ] as const)
    for (const body of [7, 10, 12])
      for (const ref of ['default@1', ...SKINS.map(({ id, version }) => `${id}@${version}`)]) {
        const theme = themeOf(ref, SKINS);
        if (!theme) throw new Error(ref);
        expect(chartProblems(kind, SAMPLES[kind])).toEqual([]);
        const drawing = renderChart(kind, SAMPLES[kind], { ...contextOf(width, height, body), theme });
        const name = `${width} × ${height}, ${body} pt, ${ref}`;
        expect(faults(drawing, width, height), name).toEqual([]);
        expect(textsOf(drawing).join(' '), name).not.toContain(INSTEAD);
        expect(svgNodeSchema.safeParse(drawing).success, name).toBe(true);
        for (const { x, y, r } of discs(drawing)) {
          expect(Math.min(x, width - x, y, height - y), name).toBeGreaterThanOrEqual(r);
        }
      }
});
test.each(KINDS)('%s: what is hidden changes nothing in the drawing nor in the text', (kind) => {
  const hide = (points: readonly DataPoint[], value: number): DataPoint[] =>
    points.map((point, i) =>
      i === 1 || i === 2 ? { ...point, value, masked: true, spread: spread(value) } : point,
    );
  const outputs = [3, 9000].flatMap((value) =>
    [false, true].map((swap) => {
      const { result, others } = SAMPLES[kind];
      const move = <T>(points: T[]) =>
        swap ? points.with(1, points[2] as T).with(2, points[1] as T) : points;
      const input = inputOf(
        {
          ...result,
          points: move(result.series ? result.points : hide(result.points, value)),
          ...(result.series && {
            series: result.series.map((one) => ({ ...one, points: move(hide(one.points, value)) })),
          }),
        },
        { others: others.map((one, i) => (i === 0 ? { ...one, points: hide(one.points, value) } : one)) },
      );
      return JSON.stringify([draw(kind, input), describeChart(kind, input)]);
    }),
  );
  // The place of a row that is shown may differ, not what it says.
  expect(new Set(outputs.filter((_, i) => i % 2 === 0)).size).toBe(1);
  if (kind !== 'heatmap') expect(new Set(outputs).size).toBe(1);
  expect(outputs[0]).toMatch(/protégé/);
  expect(outputs[0]).not.toContain('9000');
});
test.each(KINDS)('%s: a hidden total, or nothing at all, takes the place of the drawing', (kind) => {
  const { result, others } = SAMPLES[kind];
  const hidden = { ...result, total: null, totalMasked: true as const };
  expect(chartProblems(kind, inputOf(hidden, { others }))).toEqual(['all-masked']);
  expect(chartProblems(kind, inputOf({ ...result, points: [] }, { others }))).toEqual(['no-data']);
  if (others.length > 0) {
    const other = others.map((one) => ({ ...one, totalMasked: true as const }));
    expect(chartProblems(kind, inputOf(result, { others: other }))).toEqual(['all-masked']);
  }
});

test('each form says what it needs', () => {
  const plain = inputOf(resultOf());
  expect(chartProblems('box-plot', plain)).toEqual(['needs-spread']);
  // At once, before the second grouping that would change nothing.
  expect(chartProblems('pyramid', plain)).toEqual(['unread-slices']);
  const { result: aged } = ages();
  const { split: _, series: __, ...uncut } = aged;
  expect(chartProblems('pyramid', inputOf(uncut))).toEqual(['needs-series']);
  expect(chartProblems('heatmap', plain)).toEqual(['needs-series']);
  // Every column is protected: none is given.
  for (const kind of ['pyramid', 'heatmap'] as const) {
    const { result } = crossed([1, 2], [3, 4]);
    const none = { ...result, series: [] };
    expect(chartProblems(kind, inputOf({ ...none, seriesMasked: true }))).toEqual(['all-masked']);
    expect(chartProblems(kind, inputOf(none))).toEqual(['no-data']);
  }
  expect(chartProblems('scatter', plain)).toEqual(['needs-two-measures']);
  const two = related();
  expect(chartProblems('bubble', { ...two, others: two.others.slice(0, 1) })).toEqual([
    'needs-three-measures',
  ]);
  expect(chartProblems('scatter', { ...two, others: two.others.slice(0, 1) })).toEqual([]);
  const many = (count: number) => Array.from({ length: count }, (_, i) => i + 20);
  expect(chartProblems('box-plot', inputOf(resultOf({ points: spreads(...many(13)) })))).toEqual([
    'too-many-points',
  ]);
  expect(chartProblems('box-plot', inputOf(resultOf({ points: spreads(...many(12)) })))).toEqual([]);
  expect(chartProblems('heatmap', crossed(many(21), many(21)))).toEqual(['too-many-points']);
  expect(chartProblems('heatmap', crossed(many(20), many(20)))).toEqual([]);
  expect(chartProblems('heatmap', crossed(many(20)))).toEqual(['needs-series']);
  expect(chartProblems('heatmap', crossed([1], [2]))).toEqual(['not-enough-points']);
  expect(chartProblems('heatmap', crossed(['masked', 'masked'], ['masked', null]))).toEqual(['all-masked']);
  expect(
    chartProblems('pyramid', split(AGES, { A: [1, 2, 3, 4], B: [1, 2, 3, 4], C: [1, 2, 3, 4] })),
  ).toEqual(['needs-series']);
  expect(chartProblems('pyramid', ages([1, -2, 3, 4]))).toEqual(['negative-values']);
  expect(chartProblems('pyramid', crossed([1, 2], [3, 4]))).toEqual(['unread-slices']);
  // Nobody is on both sides.
  const apart = related(
    zones(1, 2),
    zones(1, 2).map((point) => ({ ...point, key: `${point.key}b` })),
  );
  expect(chartProblems('scatter', apart)).toEqual(['not-enough-points']);
  const hidden = zones(1, 2).map(({ key, label }): DataPoint => ({ key, label, value: null, masked: true }));
  expect(chartProblems('scatter', related(zones(1, 2), hidden))).toEqual(['all-masked']);
});
test('advises the best form for the question', () => {
  expect(adviseCharts('related', related())).toEqual(['bubble', 'scatter']);
  const many = (value: number) => groups(...Array.from({ length: 8 }, (_, i) => value + i * i));
  expect(adviseCharts('related', related(many(3), many(5), many(9)))).toEqual(['scatter', 'bubble']);
  expect(adviseCharts('how-spread', SAMPLES['box-plot'])).toEqual(['box-plot']);
  expect(adviseCharts('how-spread', ages())).toEqual(['pyramid']);
  const { result } = MATRIX;
  const score = (split: DataResult['split']) =>
    RELATIONS.heatmap?.score(inputOf({ ...result, ...(split && { split }) }));
  expect(score({ kind: 'time', unit: 'year' })).toBe(0.75);
  expect(score(result.split)).toBeLessThan(0.75);
});

test('the area of a bubble follows the value, not its radius', () => {
  const [one, four] = discsOf('bubble', related(zones(1, 2), zones(1, 2), zones(10, 40))).slice(-2);
  const [small, large] = [one?.r ?? 0, four?.r ?? 0].sort((a, b) => a - b) as [number, number];
  expect(large / small).toBeCloseTo(2, 2);
});
test('the sizes of the key have the scale of the bubbles', () => {
  const found = discsOf('bubble', related());
  // Three in the key, seven in the drawing: the largest is 400, and 200 in the key.
  expect(found).toHaveLength(10);
  const largest = Math.max(...found.slice(3).map(({ r }) => r));
  expect(found.slice(0, 3).map(({ r }) => (r / largest) ** 2 * 400)).toEqual([
    expect.closeTo(200, 0),
    expect.closeTo(100, 0),
    expect.closeTo(50, 0),
  ]);
  expect(textsOf(draw('bubble', related()))).toEqual(expect.arrayContaining(['200', '100', '50']));
});
test('a size that is not above zero has no bubble, and is counted', () => {
  const input = related(undefined, undefined, zones(400, 0, -5, 10, 160, 40, 300));
  expect(discsOf('bubble', input)).toHaveLength(3 + 5);
  expect(textsOf(draw('bubble', input))).toContain('2 groupes de taille nulle ou négative');
  expect(describeChart('bubble', input)).toContain('2 groupes de taille nulle ou négative.');
});
test('groups are joined by their key; the others are counted, never placed', () => {
  const y = zones(...DELAYS)
    .toReversed()
    .filter(({ key }) => key !== 'Z3')
    .map((point): DataPoint => (/[12]/.test(point.key) ? { ...point, value: null, masked: true } : point));
  const input = related(undefined, y);
  const { anchors } = drawn('scatter', input);
  expect([...(anchors?.keys() ?? [])].sort()).toEqual(['Z0', 'Z4', 'Z5', 'Z6']);
  expect(discsOf('scatter', input)).toHaveLength(4);
  const texts = textsOf(draw('scatter', input));
  expect(texts).toEqual(expect.arrayContaining(['2 groupes protégés', '1 groupe sans donnée']));
  for (const name of ['Cobalt', 'Émeraude', 'Ochre']) {
    expect(texts).not.toContain(name);
    expect(describeChart('scatter', input)).not.toContain(name);
  }
});
test('« Autres » is not the same groups on both sides: it is not placed', () => {
  const others = place('__others__', 'Autres', 80);
  const input = related([...zones(5, 4, 3), others], [...zones(1, 2), others]);
  expect(discsOf('scatter', input)).toHaveLength(2);
  const texts = textsOf(draw('scatter', input));
  expect(texts).toContain('Groupes de « Autres » non placés');
  expect(texts.join(' ')).not.toContain('sans donnée');
});
test('axes are named with their unit, and say when they leave zero out', () => {
  const names = ['Réparations', 'Délai moyen (jours)'];
  expect(textsOf(draw('scatter', related()))).toEqual(expect.arrayContaining(names));
  const far = related(zones(1000, 1010, 1030), zones(2000, 2100, 2050));
  expect(textsOf(draw('scatter', far))).toContain('Axes ne partant pas de zéro');
  const one = related(zones(0, 10, 30), zones(2000, 2100, 2050));
  expect(textsOf(draw('scatter', one))).toContain('Axe vertical ne partant pas de zéro');
  const none = related(zones(0, 10, 30), zones(0, 21, 5));
  expect(textsOf(draw('scatter', none)).join(' ')).not.toContain('partant');
  const { plot, valueAt } = drawn('scatter', none);
  expect(valueAt?.(0)).toBeGreaterThanOrEqual(plot?.x ?? 1000);
});
test('equal values are in the middle of an axis that can be read', () => {
  const input = related(zones(42, 42, 42), zones(1, 2, 3));
  const { plot } = drawn('scatter', input);
  const found = discsOf('scatter', input);
  expect(new Set(found.map(({ x }) => x)).size).toBe(1);
  const left = drawn('scatter', input).valueAt;
  const [low, high] = [40, 44].map((value) => left?.(value) ?? 0) as [number, number];
  expect(found[0]?.x).toBeCloseTo((low + high) / 2, 1);
  expect(found[0]?.x).toBeGreaterThan((plot?.x ?? 0) + 0.4 * (plot?.width ?? 0));
  expect(found[0]?.x).toBeLessThan((plot?.x ?? 0) + 0.6 * (plot?.width ?? 0));
  expect(textsOf(draw('scatter', input)).filter((text) => /^\d\d$/.test(text)).length).toBeGreaterThan(1);
});
test('points that a far one crushes together are said to be hidden', () => {
  const texts = textsOf(draw('scatter', related(zones(1, 2, 3, 1_000_000), zones(1, 2, 3, 1_000_000))));
  expect(texts).toContain('2 points cachés par d’autres');
});
test('the highlighted bubble hides none of the others', () => {
  const input = {
    ...related(zones(10, 10.5, 40), zones(10, 10, 40), zones(400, 10, 50)),
    options: { ...neutralOptions(), highlight: 'Z0' },
  };
  const paths = drawn('bubble', input).nodes.filter(({ attributes: a }) => a.d?.includes('A'));
  // The key, then the fill of the highlighted one, the others, and its outline alone.
  const last = paths.map(({ attributes: a }) => ({ count: a.d?.split('Z').length, fill: a.fill })).slice(-3);
  expect(last.map(({ count }) => count)).toEqual([2, 3, 2]);
  expect(last[2]?.fill).toBe('none');
  expect(textsOf(draw('bubble', input)).join(' ')).not.toContain('caché');
});
test('a name does not touch the point of another group', () => {
  const points = (step: number) => groups(...Array.from({ length: 30 }, (_, i) => (i * step) % 31));
  const input = related(points(7), points(12));
  const { anchors } = drawn('scatter', input, 60, 40);
  const drawing: SvgNode = { tag: 'g', attributes: {}, children: drawn('scatter', input, 60, 40).nodes };
  const em = createPen(contextOf(60, 40), 8).em;
  const names = nodesOf(drawing, 'text').filter(({ children }) => /^Zone \d+$/.test(String(children[0])));
  expect(names.length).toBeGreaterThan(0);
  for (const { attributes: a, children } of names) {
    const [left, bottom] = [a.x ?? 0, (a.y ?? 0) + 0.28 * em];
    const right = left + String(children[0]).length * 8 * 0.18;
    for (const [key, { x, y }] of anchors ?? []) {
      if (`Zone ${key.slice(1)}` === children[0]) continue;
      const [dx, dy] = [Math.max(left - x, 0, x - right), Math.max(bottom - 1.2 * em - y, 0, y - bottom)];
      expect(Math.hypot(dx, dy), `${children[0]}, ${key}`).toBeGreaterThan(0.6 * em);
    }
  }
});
test('a slice inside another hides no gap, and makes none', () => {
  const notes = (...labels: string[]) =>
    textsOf(draw('pyramid', sliced(...labels), 180, 120))
      .join(' ')
      .match(/Tranches (?:manquantes|qui se chevauchent|d’étendues différentes)/g);
  const [uneven, over, missing] = [
    'Tranches d’étendues différentes',
    'Tranches qui se chevauchent',
    'Tranches manquantes',
  ];
  expect(notes('0–20', '5–9', '15–25')).toEqual([uneven, over]);
  expect(notes('0–20', '5–9', '30–40')).toEqual([uneven, over, missing]);
  // Not a limit that two slices share: 5 is in both.
  expect(notes('0–5', '5')).toEqual([uneven, over]);
  expect(notes('5', '5–10')).toEqual([uneven, over]);
  // 10 is in the second one, even if it is not in the first.
  expect(notes('0 à moins de 10', '5–10', '11–15')).toEqual([uneven, over]);
});
test('equal highest values and equal boxes are said', () => {
  expect(describeChart('pyramid', ages([50, 10, 50, 3]))).toMatch(
    /Ville : maximum 50 \([^()]+, à égalité\)\. Route : maximum 40 \(10–14 ans\)\./,
  );
  const boxes = (...points: DataPoint[]) => describeChart('box-plot', inputOf(resultOf({ points })));
  const [first, second] = spreads(51, 45) as [DataPoint, DataPoint];
  expect(boxes(first, second)).toContain('la plus étendue, à égalité : Indigo, de 48 à 55.');
  const wider = { ...second, spread: { ...spread(45), q3: 58 } };
  expect(boxes(first, wider)).toContain('la plus étendue : Cobalt, de 42 à 58.');
});
test('a bubble that can hardly be seen is said, in the drawing and in the text', () => {
  const sized = (size: number) => related(zones(1, 2, 3, 4), zones(4, 2, 3, 1), zones(1e9, 5e8, 2e8, size));
  for (const size of [1, 1e5]) {
    const input = sized(size);
    expect(textsOf(draw('bubble', input))).toContain('1 bulle à peine visible');
    expect(describeChart('bubble', input)).toContain('4 groupes placés. 1 bulle à peine visible.');
    for (const { r } of discsOf('bubble', input)) expect(r).toBeGreaterThanOrEqual(0.1);
  }
  expect(`${textsOf(draw('bubble', sized(1e8)))} ${describeChart('bubble', sized(1e8))}`).not.toMatch(
    /à peine/,
  );
  // The size is not shown there.
  expect(describeChart('scatter', sized(1))).not.toMatch(/à peine/);
});
test('points without a name are counted', () => {
  const points = (step: number) => groups(...Array.from({ length: 40 }, (_, i) => (i * step) % 41));
  const texts = textsOf(draw('scatter', related(points(7), points(11)), 180, 120));
  const named = texts.filter((text) => /^Zone \d+$/.test(text)).length;
  expect(texts).toContain(`${40 - named} points sans nom`);
  expect(textsOf(draw('scatter', related(zones(1, 5, 9), zones(3, 9, 1)))).join(' ')).not.toContain(
    'sans nom',
  );
});
test('two groups at the same place are said', () => {
  const texts = textsOf(draw('scatter', related(zones(1, 1, 3, 1), zones(2, 2, 4, 2))));
  expect(texts).toContain('2 points cachés par d’autres');
});
test('the group to highlight is named first, larger, in bold; its colour is not alone', () => {
  const points = Array.from({ length: 60 }, (_, i) => place(`G${i}`, `Zone ${i}`, 50 + (i % 8)));
  const y = points.map((point, i) => ({ ...point, value: 50 + Math.floor(i / 8) }));
  const input = { ...related(points, y), options: { ...neutralOptions(), highlight: 'G27' } };
  const drawing = draw('scatter', input, 180, 120);
  const bold = nodesOf(drawing, 'text').filter(({ attributes: a }) => a['font-weight'] === 700);
  expect(bold.map(({ children }) => children[0])).toEqual(['Zone 27']);
  const found = discs(drawing);
  const largest = Math.max(...found.map(({ r }) => r));
  // Its fill and its outline, at one place.
  expect(new Set(found.filter(({ r }) => r === largest).map(({ x, y }) => `${x} ${y}`)).size).toBe(1);
  const fills = nodesOf(drawing, 'path').map(({ attributes }) => attributes.fill);
  expect(fills).toContain(DEFAULT_THEME.colors.accent);
  expect(fills).not.toContain(DEFAULT_THEME.series[0]);
});
test('the group to highlight is named at the edge of a small frame too', () => {
  const input = { ...related(), options: { ...neutralOptions(), highlight: 'Z0' } };
  for (const [width, height] of [
    [60, 40],
    [90, 60],
  ] as const) {
    const names = nodesOf(draw('scatter', input, width, height), 'text').filter(
      ({ attributes: a }) => a['font-weight'] === 700,
    );
    expect(names.map(({ children }) => children[0])).toEqual(['Indigo']);
  }
});
test('no line of the grid goes through a name when another place is free', () => {
  // The three points are on a tick of the vertical axis.
  const { nodes, plot } = drawn('scatter', related(zones(10, 20, 30), zones(0, 10, 20)));
  const root: SvgNode = { tag: 'g', attributes: {}, children: nodes };
  const lines = nodesOf(root, 'path')
    .flatMap(({ attributes: { d = '' } }) => [...d.matchAll(/M[\d.]+,([\d.]+)H/g)])
    .map(([, y]) => Number(y));
  expect(lines.length).toBeGreaterThan(2);
  const names = nodesOf(root, 'text').filter(({ children }) => NAMES.includes(children[0] as string));
  expect(names).toHaveLength(3);
  for (const { attributes: a } of names) {
    expect(a.y).toBeGreaterThan(plot?.y ?? 0);
    expect(lines.some((y) => y < (a.y ?? 0) - 0.1 && y > (a.y ?? 0) - 1.2)).toBe(false);
  }
});
test.each(['scatter', 'bubble'] as const)(
  '%s: the grid stops around the names, on any background',
  (kind) => {
    const { background, line } = DEFAULT_THEME.colors;
    const root: SvgNode = { tag: 'g', attributes: {}, children: drawn(kind, related()).nodes };
    // Nothing hides what is behind, such as a band.
    expect(nodesOf(root, 'path').filter(({ attributes: a }) => a.fill === background && !a.stroke)).toEqual(
      [],
    );
    const d = nodesOf(root, 'path').map(({ attributes: a }) => (a.stroke === line ? a.d : ''));
    const grid = [...d.join('').matchAll(/M([\d.]+),([\d.]+)([HV])([\d.]+)/g)].map(([, x, y, way, end]) => ({
      ...{ left: Number(x), top: Number(y) },
      ...(way === 'H'
        ? { right: Number(end), bottom: Number(y) }
        : { right: Number(x), bottom: Number(end) }),
    }));
    const names = nodesOf(root, 'text').filter(({ children }) => NAMES.includes(children[0] as string));
    expect(names.length).toBeGreaterThan(3);
    let stops = 0;
    for (const { attributes: a, children } of names) {
      const [x, y] = [a.x as number, a.y as number];
      const width = measureText(children[0] as string, { family: 'Source Sans 3', size: 8, weight: 400 });
      const crosses = grid.filter(
        (o) => o.left < x + width && o.right > x && o.top < y && o.bottom > y - 1.5,
      );
      expect(crosses, children[0] as string).toEqual([]);
      // It goes on after the name.
      stops += grid.filter(
        (o) => o.top === o.bottom && o.top < y && o.top > y - 2 && o.left > x + width,
      ).length;
      stops += grid.filter((o) => o.left === o.right && o.left > x && o.left < x + width && o.top > y).length;
    }
    expect(stops).toBeGreaterThan(0);
  },
);
test('no word of cause, no line through the points', () => {
  for (const kind of ['scatter', 'bubble'] as const) {
    const said = describeChart(kind, related());
    expect(said).not.toMatch(/caus|expliqu|effet|corrél|tendance|lié/i);
    expect(said).toContain('Axe horizontal : Réparations, de 12 (Corail) à 51 (Indigo).');
    expect(said).toContain('Axe vertical : Délai moyen, de 8\u00a0jours (Slate) à 22\u00a0jours (Émeraude).');
    expect(said).toContain('7 groupes placés.');
  }
});

test('a box goes from the first to the third quarter, its whiskers from the 5th to the 95th centile', () => {
  const input = inputOf(resultOf({ points: spreads(50, 30) }));
  const { nodes, valueAt, anchors, along } = drawn('box-plot', input);
  expect(along).toBe('x');
  const root: SvgNode = { tag: 'g', attributes: {}, children: nodes };
  const [box] = nodesOf(root, 'rect').map(({ attributes: a }) => a);
  expect(box?.x).toBeCloseTo(valueAt?.(47) ?? 0, 2);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(valueAt?.(54) ?? 0, 2);
  expect(anchors?.get('Z0')?.x).toBeCloseTo(valueAt?.(50) ?? 0, 2);
  const xs = nodesOf(root, 'path').flatMap(({ attributes }) => pathPoints(attributes.d ?? ''));
  for (const end of [42, 65]) expect(xs.some(([x]) => Math.abs(x - (valueAt?.(end) ?? 0)) < 0.01)).toBe(true);
  expect(textsOf(draw('box-plot', input))).toContain('Moustaches : 5ᵉ et 95ᵉ centiles');
  expect(describeChart('box-plot', input)).toContain('Médianes : Indigo, 50 ; Cobalt, 30.');
});
test('a spread that goes back is refused by the schema, and never drawn', () => {
  const wrong = { ...spread(40), q1: 41 };
  expect(dataPointSchema.safeParse(place('A', 'A', 40, { spread: wrong })).success).toBe(false);
  const only = inputOf(resultOf({ points: [place('A', 'A', 40, { spread: wrong })] }));
  expect(chartProblems('box-plot', only)).toEqual(['needs-spread']);
  const both = inputOf(resultOf({ points: [...spreads(50), place('A', 'A', 40, { spread: wrong })] }));
  expect(drawn('box-plot', both).anchors?.size).toBe(1);
  // As for a group with too few values: it is there, and says that it has no spread.
  expect(textsOf(draw('box-plot', both))).toEqual(expect.arrayContaining(['A', 'Dispersion non disponible']));
});

test('slices are in the order of their first number, the youngest at the bottom', () => {
  const heights = (input: ChartInput) => {
    const texts = read(draw('pyramid', input)).texts.filter(({ text }) => /\d.*ans/.test(text));
    return texts.toSorted((a, b) => b.top - a.top).map(({ text }) => text);
  };
  expect(heights(ages())).toEqual(['0–4 ans', '5–9 ans', '10–14 ans']);
  const labels = ['65 ans et plus', 'Moins de 5 ans', 'De 5 à 64 ans'];
  const points = labels.map((label, i) => place(`${i}`, label, 9));
  const open = split(points, { A: [1, 2, 3], B: [3, 2, 1] });
  expect(heights(open)).toEqual(['Moins de 5 ans', 'De 5 à 64 ans', '65 ans et plus']);
});
const sliced = (...labels: string[]) =>
  split(
    labels.map((label, i) => place(`${i}`, label, 9)),
    { A: labels.map((_, i) => i + 1), B: labels.map((_, i) => i + 2) },
  );
test.each([
  ['names with a number', ['Atelier 1', 'Atelier 2', 'Atelier 3'], 'unread-slices'],
  ['brackets without a range', ['[5]', '[;]', '[abc;5['], 'unread-slices'],
  ['a number that is only in the name', ['Classe 1 (0-4)', 'Classe 2 (5-9)'], 'unread-slices'],
  ['two units', ['6–11 mois', '1–4 ans', '5–9 ans'], 'mixed-slices'],
  ['two units in one label', ['6 mois–2 ans', '3–4 ans'], 'mixed-slices'],
  ['an address', ['5 rue haute', '6 rue haute'], 'unread-slices'],
  ['a range that goes back', ['9–5 ans', '10–14 ans'], 'unread-slices'],
  ['a range without anything', ['5 à moins de 5 ans', '5–9 ans'], 'unread-slices'],
  ['postcodes', ['75001', '75002'], 'unread-slices'],
  ['postcodes with a name', ['75001 Paris', '75002 Paris'], 'unread-slices'],
  ['school years', ['3e', '4e', '5ème'], 'unread-slices'],
  ['ranks', ['1er', '2nd', '3ᵉ'], 'unread-slices'],
  ['months of a year', ['12-2020', '1-2021'], 'unread-slices'],
] as const)('not a pyramid, for the reason that is said: %s', (_, labels, problem) => {
  const input = sliced(...labels);
  expect(chartProblems('pyramid', input)).toEqual([problem]);
  const reason = {
    'unread-slices': 'Un nom de groupe n’est pas une tranche lisible, comme « 5–9 ans »',
    'mixed-slices': 'Les tranches n’ont pas toutes la même unité',
  }[problem];
  expect(textsOf(draw('pyramid', input)).join(' ')).toBe(reason);
  expect(describeChart('pyramid', input)).toContain(`${reason}.`);
});
test.each([
  ['Moins de 5', '5–9', '10–14', '15 et plus'],
  ['< 5 ans', '5-9 ans', '10 à 14 ans', '15 ans ou plus'],
  ['0 an', '1 an', '2 ans', '3+'],
  ['0 à 10 000 km', '10 000 à 20 000 km', 'Plus de 20 000 km'],
  ['De −5 à 0', 'De 0 à 5', 'De 5 à 10'],
  ['4 ans et moins', 'de 5 à 9 ans', 'à partir de 10 ans'],
  ['De 0 à moins de 5 ans', 'De 5 à moins de 10 ans', 'De 10 à moins de 15 ans'],
  ['0-4 ans inclus', '5-9 ans inclus', '10 ans révolus et plus'],
  ['10 à 14 ans révolus', '15 à 19 ans révolus', '20 à 24 ans révolus'],
  ['Moins de 5 ans', 'De 5 à moins de 10 ans', '10–14 ans', 'Plus de 14 ans'],
  ['0,0–0,4', '0,5–0,9', '1,0–1,4'],
  ['Moins de 0,5', 'De 0,5 à moins de 1', 'De 1 à moins de 1,5', '1,5 et plus'],
  ['0 à 1 h', '1 h à 2 h', '2 h à 3 h'],
  ['Moins d’un an', '1–4 ans', '5–8 ans', '9 ans et plus'],
  ['Moins de 5 ans', '5–39 ans', '40–74 ans', '75 ans et plus'],
  ["Moins d'un an", 'Un an', '2 ans', 'Plus de 2 ans'],
  ["Moins d'1 an", 'De 1 à moins de 5 ans', '5 ans et +'],
  ['[0;5[', '[5;10[', '[10;15['],
  ['[0 ; 5[ ans', '[5 ; 10[ ans', '[10 ; +∞[ ans'],
  [']−∞ ; 0]', ']0 ; 5]', ']5 ; 10]', ']10 ; +∞['],
  ['[0,5[', '[5,10[', '[10,15['],
  ['[0;0,5[', '[0,5;1[', '[1;1,5['],
  ['[0;4]', '[5;9]', '[10;['],
  ['-18 ans', '18 à 64 ans', '65 ans et +'],
  ['−6 mois', '6 à 11 mois', '12 mois et plus'],
  ['- de 18 ans', '18 à 64 ans', '+ de 64 ans'],
  ["- d'un an", '1 an et plus'],
  ['-5 à 0', '0 à 5', '5 et plus'],
  ['0 à 9 999', '10000 à 19999', '20 000 et plus'],
])('ranges that follow each other need no note: %s, %s…', (...labels) => {
  const input = sliced(...labels.toReversed());
  expect(chartProblems('pyramid', input)).toEqual([]);
  expect(`${textsOf(draw('pyramid', input))} ${describeChart('pyramid', input)}`).not.toMatch(/Tranches /);
  const { anchors } = drawn('pyramid', input);
  const heights = labels.map((_, i) => anchors?.get(`${labels.length - 1 - i}`)?.y ?? 0);
  expect(heights).toEqual(heights.toSorted((a, b) => b - a));
});
test.each([
  ['Tranches d’étendues différentes', ['0–4 ans', '5–19 ans', '20 ans et plus']],
  ['Tranches manquantes', ['0–4 ans', '10–14 ans', '15 ans et plus']],
  ['Tranches manquantes', ['Moins de 5 ans', '6–10 ans']],
  ['Tranches manquantes', ['0–4 ans', '65 ans et plus']],
  ['Tranches manquantes', ['0,0–0,4', '0,9–1,3']],
  ['Tranches manquantes', ['Moins de 5 ans', 'Plus de 5 ans']],
  ['Tranches manquantes', ['De 0 à moins de 5 ans', 'De 6 à moins de 11 ans']],
  ['Tranches qui se chevauchent', ['0–10 ans', '5–15 ans']],
  ['Tranches qui se chevauchent', ['[0;10[', '[5;15[']],
  ['Tranches manquantes', ['[0;5[', ']5;11[']],
  ['Tranches qui se chevauchent', ['Moins de 5 ans', '4–8 ans']],
  ['Tranches qui se chevauchent', ['0,0–0,5', '0,4–0,9']],
  ['Tranches qui se chevauchent', ['65 ans et plus', '70–74 ans']],
])('%s: said in the drawing and in the text', (note, labels) => {
  const input = sliced(...labels);
  const texts = textsOf(draw('pyramid', input));
  expect(texts.filter((text) => text.startsWith('Tranches '))).toEqual([note]);
  expect(describeChart('pyramid', input)).toContain(`${note}.`);
});
test('both sides of a pyramid have the same scale, back to back', () => {
  const bars = nodesOf(draw('pyramid', ages()), 'rect').map(({ attributes: a }) => a);
  const [ville, route] = [DEFAULT_THEME.series[0], DEFAULT_THEME.series[1]].map((color) =>
    bars.filter(({ fill }) => fill === color).toSorted((a, b) => (b.y ?? 0) - (a.y ?? 0)),
  );
  const unit = (ville?.[0]?.width ?? 0) / 10;
  expect(ville?.map(({ width = 0 }) => width / unit)).toEqual([10, 25, 50].map((n) => expect.closeTo(n, 1)));
  expect(route?.map(({ width = 0 }) => width / unit)).toEqual([30, 35, 40].map((n) => expect.closeTo(n, 1)));
  expect(new Set(ville?.map(({ x = 0, width = 0 }) => (x + width).toFixed(2))).size).toBe(1);
  expect(new Set(route?.map(({ x }) => x)).size).toBe(1);
  expect(textsOf(draw('pyramid', ages()))).toEqual(expect.arrayContaining(['Ville', 'Route']));
});
test('eight slices keep all their names in a small frame', () => {
  const labels = ['0–4', '5–9', '10–14', '15–19', '20–29', '30–44', '45–59', '60 et plus'];
  const points = [
    ...labels.map((label, i) => place(`${i}`, label, 9)),
    place('__none__', 'Non renseigné', 7),
  ];
  const values = points.map((_, i) => 60 - i);
  const texts = textsOf(draw('pyramid', split(points, { A: values, B: values }), 60, 40));
  expect(texts).toEqual(expect.arrayContaining(['Tranches d’étendues différentes', ...labels]));
});
test('what has no slice is written under the pyramid', () => {
  const { texts } = read(draw('pyramid', ages()));
  const under = texts.find(({ text }) => text.startsWith('Non renseigné'));
  expect(under?.text).toBe('Non renseigné : Ville, 3 ; Route, 4');
  expect(under?.top).toBeGreaterThan(Math.max(...texts.filter((t) => t !== under).map(({ top }) => top)));
  const hidden = textsOf(draw('pyramid', ages([25, 10, 50, 'masked'])));
  expect(hidden).toContain('Non renseigné : Ville, donnée protégée ; Route, 4');
  expect(describeChart('pyramid', ages())).toContain('Ville : maximum 50 (10–14 ans).');
});
test('a pyramid of a hundred slices keeps an axis and some of its labels', () => {
  const points = Array.from({ length: 100 }, (_, i) => place(`${i}`, `${i} ans`, 9));
  const values = points.map((_, i) => 1000 - 9 * i);
  const drawing = draw('pyramid', split(points, { A: values, B: values }), 90, 120);
  expect(faults(drawing, 90, 120)).toEqual([]);
  expect(textsOf(drawing)).toContain('0 ans');
  expect(textsOf(drawing).filter((text) => text.endsWith('ans')).length).toBeGreaterThan(10);
  // Fewer than 1,667 for each drawing: thirty of them fit in a document.
  expect(read(drawing).values).toBeLessThan(1667);
});

const fillsOf = (input: ChartInput) =>
  nodesOf(draw('heatmap', input), 'rect').map(({ attributes }) => attributes.fill as string);
test('cells have up to five classes, readable figures, and a key', () => {
  const { sequential } = DEFAULT_THEME.palettes;
  expect(new Set(fillsOf(MATRIX))).toEqual(new Set(sequential));
  const drawing = draw('heatmap', MATRIX);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['12', '95', 'Issue 1', 'Indigo']));
  for (const fill of sequential)
    expect(Math.max(contrastRatio(fill, '#ffffff'), contrastRatio(fill, '#000000'))).toBeGreaterThan(4.5);
  const inks = nodesOf(drawing, 'text').map(({ attributes }) => attributes.fill);
  expect(inks).toContain(DEFAULT_THEME.colors.background);
});
test('equal values have one class, and a key of one line', () => {
  const equal = crossed([7, 7], [7, 7]);
  // Four cells and the key.
  expect(fillsOf(equal)).toHaveLength(5);
  expect(new Set(fillsOf(equal)).size).toBe(1);
  expect(textsOf(draw('heatmap', equal)).filter((text) => text === '7')).toHaveLength(5);
});
// The classes of the key, from the first texts, and the cells with their colour. For a matrix without a note.
function keyOf(input: ChartInput, width = 180, height = 60) {
  const root: SvgNode = { tag: 'g', attributes: {}, children: drawn('heatmap', input, width, height).nodes };
  const values = (input.result.series ?? []).flatMap(({ points }) => points.map(({ value }) => value));
  const fills = nodesOf(root, 'rect').map(({ attributes }) => attributes.fill as string);
  const swatches = fills.slice(0, -values.length);
  const rows = input.result.points.length;
  const cells = fills.slice(-values.length).map((fill, i) => {
    const columns = values.length / rows;
    return { fill, value: values[(i % columns) * rows + Math.floor(i / columns)] as number };
  });
  return { swatches, cells, texts: textsOf(root) };
}
const numberOf = (text: string) => Number(text.replace(/\s/g, '').replace(',', '.').replace('−', '-'));
test.each([
  ['far apart', MATRIX],
  ['close', crossed([101200, 101350, 101900, 102400], [102800, 103000, 103143, 101500])],
  ['negative', crossed([-52, -31, -20, 0], [14, 9, 88, -7])],
  ['with a very large one', crossed([1, 2, 3, 4, 5], [6, 7, 8, 9, 1000000])],
  ['two values', crossed([1, 9], [9, 9])],
  ['nearly all equal', crossed([5, 5, 5], [5, 5, 6])],
])('whole values %s: the key says the true class of each cell', (_, input) => {
  const { swatches, cells, texts } = keyOf(input);
  const classes = texts.slice(0, swatches.length).map((text) => {
    const [low, high = low] = text.split(' à ').map(numberOf);
    return [low, high] as [number, number];
  });
  for (const { value, fill } of cells) {
    const [low, high] = classes[swatches.indexOf(fill)] ?? [1, 0];
    expect(value).toBeGreaterThanOrEqual(low);
    expect(value).toBeLessThanOrEqual(high);
  }
  // Classes follow each other without sharing a value.
  for (const [i, [low]] of classes.entries()) if (i > 0) expect(low).toBe((classes[i - 1]?.[1] ?? 0) + 1);
  const values = cells.map(({ value }) => value);
  expect([classes[0]?.[0], classes.at(-1)?.[1]]).toEqual([Math.min(...values), Math.max(...values)]);
});
test('close values keep several classes', () => {
  const near = crossed([101200, 101350, 101900, 102400], [102800, 103000, 103143, 101500]);
  expect(keyOf(near).swatches.length).toBeGreaterThan(3);
});
test('a value equal to a limit is in the class above, and the key says so', () => {
  // 0.1 × 3 is not 0.3.
  const tenths = crossed([0.1, 0.1, 0.2, 0.3, 0.3], [0.4, 0.5, 0.6, 0.7, 0.8]);
  const input = { ...tenths, result: { ...tenths.result, decimals: 1 } };
  const { swatches, cells, texts } = keyOf(input);
  expect(texts[0]).toBe('Borne basse incluse');
  const limits = texts.slice(1, 1 + swatches.length).map(numberOf);
  expect(limits).toContain(0.3);
  for (const { value, fill } of cells) {
    const rank = swatches.indexOf(fill);
    expect(value).toBeGreaterThanOrEqual(limits[rank] ?? 9);
    expect(value).toBeLessThan(limits[rank + 1] ?? 9);
  }
});
test('no limit is written twice in the key', () => {
  const one = crossed([0.1, 0.9, 0.9], [0.9, 0.9, 0.9], [0.9, 0.9, 0.9]);
  const { texts, swatches } = keyOf({ ...one, result: { ...one.result, decimals: 1 } });
  expect(swatches).toHaveLength(2);
  expect(texts.slice(1, 4)).toEqual(['0,1', '0,9', 'Issue 1']);
});
test('a key too wide for its classes gives their limits', () => {
  const near = crossed([101200, 101350, 101900, 102400], [102800, 103000, 103143, 101500]);
  const texts = textsOf(draw('heatmap', near, 60, 40));
  expect(texts).toContain('Borne basse incluse');
  expect(texts.join(' ')).not.toContain(INSTEAD);
});
test('the title of a narrow column is split between two syllables, not cut', () => {
  const input = split(zones(3, 2, 1), {
    Réparé: [1, 2, 3],
    'Pièce commandée': [4, 5, 6],
    Irréparable: [7, 8, 9],
    'Sans suite': [1, 2, 3],
  });
  const texts = textsOf(draw('heatmap', input, 60, 40));
  expect(texts.join(' ')).not.toContain('…');
  expect(texts.join(' ').replaceAll('- ', '')).toContain('Irréparable');
});
test('two cells that read the same have the same class', () => {
  const near = crossed([39.6, 40.4, 12, 80], [40, 39.5, 20, 60]);
  const cells = nodesOf(draw('heatmap', near), 'rect').slice(-8);
  const alike = cells.filter((_, i) => i % 4 < 2).map(({ attributes }) => attributes.fill);
  expect(new Set(alike).size).toBeLessThanOrEqual(2);
  const classes = new Map<string, Set<string>>();
  const { nodes } = drawn('heatmap', near);
  const root: SvgNode = { tag: 'g', attributes: {}, children: nodes };
  for (const { attributes: a, children } of nodesOf(root, 'text')) {
    if (children[0] !== '40') continue;
    const under = nodesOf(root, 'rect').findLast(
      ({ attributes: b }) =>
        (b.x ?? 0) < (a.x ?? 0) &&
        (b.x ?? 0) + (b.width ?? 0) > (a.x ?? 0) &&
        (b.y ?? 0) < (a.y ?? 0) &&
        (b.y ?? 0) + (b.height ?? 0) > (a.y ?? 0),
    );
    if (under) classes.set('40', (classes.get('40') ?? new Set()).add(under.attributes.fill as string));
  }
  expect(classes.get('40')?.size).toBe(1);
});
test('a hidden cell is hatched, an empty one has a cross', () => {
  const input = crossed([12, 'masked', 31], [null, 16, 22]);
  const texts = textsOf(draw('heatmap', input));
  expect(texts).toEqual(expect.arrayContaining(['Donnée protégée', 'Non disponible']));
  expect(describeChart('heatmap', input)).toBe(
    'Carte de chaleur. Réparations par zone, année 2024. 3 lignes et 2 colonnes. ' +
      'Maximum affiché : 31 (Émeraude, Issue 1). Minimum affiché : 12 (Indigo, Issue 1). ' +
      '1 valeur protégée. 1 valeur non disponible.',
  );
});
test('a column with nothing to show tells nothing by its place', () => {
  const hidden = ['masked', 'masked', 'masked'] as const;
  const texts = [
    split(zones(3, 2, 1), { A: [1, 2, 3], B: [...hidden], C: [4, 5, 6] }),
    split(zones(3, 2, 1), { A: [1, 2, 3], C: [4, 5, 6], B: [...hidden] }),
  ].map((input) => textsOf(draw('heatmap', input)).filter((text) => /^[ABC]$/.test(text)));
  expect(texts).toEqual([
    ['A', 'C', 'B'],
    ['A', 'C', 'B'],
  ]);
});
test('time is read from left to right, whichever grouping it is', () => {
  const years = ['2022', '2023', '2024'].map((key) => place(key, key, 9));
  const input = split(
    years,
    { Nord: [1, 2, 3], Sud: [4, 5, 6] },
    { grouping: { kind: 'time', unit: 'year' } },
  );
  const { texts } = read(draw('heatmap', input));
  const at = (name: string) => texts.find(({ text }) => text === name);
  expect(at('2022')?.top).toBe(at('2024')?.top);
  expect(at('2022')?.left).toBeLessThan(at('2024')?.left ?? 0);
  expect(at('Nord')?.top).toBeLessThan(at('Sud')?.top ?? 0);
});

test('two hundred points: quick, light, and names that do not touch', () => {
  const points = (step: number) =>
    groups(...Array.from({ length: 200 }, (_, i) => ((i * step) % 197) + i / 10));
  const input = related(points(31), points(53), points(17));
  for (const kind of ['scatter', 'bubble'] as const) {
    const start = performance.now();
    const drawing = draw(kind, input, 180, 120);
    // Told, not judged: the machine is shared.
    console.info(`${kind}, 200 points: ${(performance.now() - start).toFixed(1)} ms`);
    expect(faults(drawing, 180, 120)).toEqual([]);
    expect(read(drawing).values).toBeLessThan(1667);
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
  'A',
  '5–9 ans',
  'Zone nord',
  'Très long libellé d’une zone imaginaire '.repeat(8),
  '3'.repeat(9000),
  '👩‍👩‍👧‍👦'.repeat(20),
  '\u202eenvers',
  'a\u0000b\nc\ud800',
  '<b>&"',
];
const VALUES: ((next: (limit: number) => number) => number)[] = [
  (next) => next(1000),
  (next) => next(1000) - 500,
  () => 0,
  () => 42,
  (next) => next(7) / 1e9,
  (next) => (next(3) - 1) * 1.7e308,
  (next) => 10 ** (next(600) - 320),
  (next) => 1e15 + next(9),
];
function randomInput(seed: number): ChartInput {
  const { next, pick } = random(seed);
  const [size, value, holes] = [pick([1, 2, 3, 5, 8, 12, 20, 100]), pick(VALUES), pick([0, 0, 3, 8])];
  const ordered = next(3) > 0;
  const names = Array.from({ length: size }, (_, i) => (ordered ? `${5 * i} ans` : pick(LABELS)));
  const time = next(4) === 0;
  const column = (): DataPoint[] =>
    names.map((label, i) => {
      const key = time
        ? `${1990 + i}`
        : i === size - 1 && size > 3
          ? pick(['__none__', '__others__'])
          : `${i}`;
      const state = holes ? next(holes) : 2;
      if (state === 0) return { key, label, value: null, masked: true };
      if (state === 1) return { key, label, value: null };
      const [low, q1, median, q3, high] = Array.from({ length: 5 }, () => value(next) + 0).sort(
        (a, b) => a - b,
      ) as [number, number, number, number, number];
      return { key, label, value: median, ...(next(4) && { spread: { low, q1, median, q3, high } }) };
    });
  // One key for the last group, everywhere.
  const points = column();
  const same = (other: DataPoint[]) => other.map((point, i) => ({ ...point, key: points[i]?.key ?? '' }));
  const base = (): DataResult => ({
    ...resultOf(),
    name: pick(LABELS),
    grouping: time ? { kind: 'time', unit: 'year' } : { kind: 'dimension', dimension: 'zone', name: 'Zone' },
    unit: pick(['', '%', 'min', 'kilomètres parcourus par jour ouvré', '\u0000']),
    decimals: next(4),
    total: null,
    points,
  });
  const series = Array.from({ length: pick([0, 1, 2, 2, 2, 5, 12]) }, (_, i) => ({
    ...{ key: `${i}`, label: next(3) ? `Côté ${i}` : pick(LABELS) },
    points: same(column()),
  }));
  const parsed = dataResultSchema.parse({ ...base(), ...(next(6) && { series }) });
  return inputOf(parsed, {
    others: [0, 1].map(() =>
      dataResultSchema.parse({ ...base(), points: next(2) ? same(column()) : column() }),
    ),
    options: { ...neutralOptions(), highlight: pick([null, '1', '__none__']) },
  });
}
const FRAMES = [
  [12, 8],
  [60, 40],
  [90, 60],
  [180, 60],
  [180, 120],
  [40, 150],
] as const;
test.each(KINDS)(
  '%s: no fault in any random input',
  (kind) => {
    let real = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const input = randomInput(seed);
      const [width, height] = FRAMES[seed % FRAMES.length] as (typeof FRAMES)[number];
      const drawing = draw(kind, input, width, height);
      expect(faults(drawing, width, height), `seed ${seed}`).toEqual([]);
      expect(svgNodeSchema.safeParse(drawing).success, `seed ${seed}`).toBe(true);
      const said = describeChart(kind, input);
      expect(said.length, `seed ${seed}`).toBeLessThanOrEqual(2000);
      expect(said, `seed ${seed}`).not.toMatch(/NaN|Infinity|undefined/);
      expect(withinLimits([drawing, said]), `seed ${seed}`).toBe(true);
      expect(draw(kind, randomInput(seed), width, height)).toEqual(drawing);
      if (nodesOf(drawing, 'path').length + nodesOf(drawing, 'rect').length > 0) real++;
    }
    expect(real).toBeGreaterThan(30);
  },
  60_000,
);
test.each(KINDS)('%s: a frame that is too small says so', (kind) => {
  expect(textsOf(draw(kind, SAMPLES[kind], 20, 10)).join(' ')).toBe(INSTEAD);
});
test('hidden points beside the others, for the same reason in each form', () => {
  const points = [...spreads(50, 30), masked('G8')];
  expect(textsOf(draw('box-plot', inputOf(resultOf({ points }))))).toContain('Donnée protégée');
});
