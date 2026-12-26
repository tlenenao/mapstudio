import { expect, test } from 'vitest';
import { type ChartKind, type ChartOptions, chartKindSchema, neutralOptions } from '../schema/index.ts';
import { renderChart } from './chart.ts';
import { describeChart } from './describe.ts';
import { chartProblems, inputOf, prepareCharts } from './registry.ts';
import { byMonth, contextOf, groups, nodesOf, read, resultOf, textsOf } from './testing/index.ts';

await prepareCharts(chartKindSchema.options);
const SPACE = '\u202f';
const MONTHS = byMonth([60, 72, 65, 90, 40, 120]);
const withAxis = (from: number | null, to: number | null, more: Partial<ChartOptions> = {}) => ({
  ...neutralOptions(),
  axis: { from, to, title: null },
  ...more,
});
const inputWith = (result = MONTHS, options: ChartOptions = neutralOptions(), others = [] as never[]) =>
  inputOf(result, { options, others });
const draw = (kind: ChartKind, input: ReturnType<typeof inputWith>, width = 120, height = 60) =>
  renderChart(kind, input, contextOf(width, height));
const curve = (node: ReturnType<typeof draw>) =>
  nodesOf(node, 'path').find(({ attributes: a }) => a['stroke-width'] === 0.5)?.attributes.d ?? '';
const others = [
  resultOf({ indicator: 'parts@1', name: 'Pièces', points: groups(5, 6, 7, 8), total: 26 }),
] as never[];
const cloud = resultOf({ points: groups(10, 60, 80, 95), total: 245 });

test('a line starts where the author says, and says so', () => {
  const input = inputWith(MONTHS, withAxis(50, null));
  const texts = textsOf(draw('line', input));
  expect(texts).toContain('Axe ne partant pas de zéro');
  expect(texts).toContain('50');
  expect(texts).not.toContain('0');
  expect(texts).toContain('1 valeur hors de l’axe');
  expect(describeChart('line', input)).toContain('L’axe des valeurs commence à 50. 1 valeur hors de l’axe.');
  expect(chartProblems('line', input)).toEqual(['values-outside']);
});
test('what is out of the axis is cut at its edge, never drawn over the rest', () => {
  const drawing = draw('line', inputWith(MONTHS, withAxis(50, 100)));
  expect(textsOf(drawing)).toContain('2 valeurs hors de l’axe');
  const ys = [...curve(drawing).matchAll(/,([\d.]+)/g)].map(([, y]) => Number(y));
  const ticks = read(drawing).texts.filter(({ text }) => ['50', '100'].includes(text));
  const [low, high] = [50, 100].map((value) => {
    const box = ticks.find(({ text }) => text === `${value}`);
    return ((box?.top ?? 0) + (box?.bottom ?? 0)) / 2;
  });
  expect(Math.max(...ys)).toBeLessThan((low as number) + 1);
  expect(Math.min(...ys)).toBeGreaterThan((high as number) - 1);
  // Cut in two: the fifth month is under the axis.
  expect(curve(drawing).match(/M/g)).toHaveLength(2);
});
test('an axis with nothing in it, or whose ends are absurd, is still a page', () => {
  for (const [from, to] of [
    [500, null],
    [null, -10],
    [1e300, null],
    [null, 1e-300],
    [47, 53],
  ] as const)
    for (const kind of ['line', 'scatter', 'bubble'] as const) {
      const drawing = draw(kind, inputWith(kind === 'line' ? MONTHS : cloud, withAxis(from, to), others));
      expect(read(drawing).numbers.every(Number.isFinite)).toBe(true);
      expect(textsOf(drawing).length).toBeGreaterThan(0);
    }
});
test('a bar starts from zero whatever is asked, and that is told', () => {
  for (const kind of ['bar', 'area', 'histogram', 'grouped-bar', 'lollipop'] as const) {
    const result = byMonth([60, 72], { compare: 'previous-year' });
    result.points = result.points.map((point) => ({ ...point, previous: 50 }));
    expect(draw(kind, inputWith(result, withAxis(50, 100)))).toEqual(draw(kind, inputWith(result)));
    expect(chartProblems(kind, inputWith(result, withAxis(50, null)))).toEqual(['axis-ignored']);
  }
  expect(chartProblems('bar', inputWith())).toEqual([]);
});
test('a scatter: the first indicator is on the axis, and the groups out of it are counted', () => {
  const input = inputWith(cloud, withAxis(50, null), others);
  const texts = textsOf(draw('scatter', input, 120, 90));
  expect(texts).toContain('1 valeur hors de l’axe');
  expect(texts).toContain('50');
  expect(describeChart('scatter', input)).toContain('1 valeur hors de l’axe.');
  expect(chartProblems('scatter', input)).toEqual(['values-outside']);
});
const titled = (title: string) => withAxis(null, null, { axis: { from: null, to: null, title } });
test('the title of the axis is written with the unit, once', () => {
  const result = { ...MONTHS, unit: 'objets' };
  const texts = (title: string, width = 120) =>
    textsOf(draw('line', inputWith(result, titled(title)), width)).join('|');
  expect(texts('Réparations par mois')).toContain('Réparations par mois (objets)');
  expect(texts('Réparations par mois')).not.toContain('Unité : objets');
  expect(texts('Réparations (Objets) par mois')).not.toContain('(objets)');
  expect(texts('Réparations (Objets) par mois')).not.toContain('Unité');
  // Not cut with the end of a long title.
  expect(texts('Réparations '.repeat(6).trim(), 60)).toMatch(/….*\|Unité : objets/);
  const cost = { ...cloud, unit: 'euros' };
  expect(textsOf(draw('scatter', inputWith(cost, titled('Coût'), others), 120, 90))).toContain(
    'Coût (euros)',
  );
  expect(textsOf(draw('scatter', inputWith(cost, titled('Coût (euros)'), others), 120, 90))).toContain(
    'Coût (euros)',
  );
});
test('two axes: a long name is cut before its unit, chosen by the author or not', () => {
  const long = 'Coût des réparations faites dans tous les ateliers de la zone et de ses communes voisines';
  const said = (unit: string, title: string | null, kind: 'scatter' | 'bubble') => {
    const result = resultOf({ name: long, unit, points: groups(60, 72, 65, 90), total: null });
    const sides = [...others, ...others] as never[];
    const options = title ? titled(title) : neutralOptions();
    return textsOf(draw(kind, inputWith(result, options, sides), 60, 90)).join(' ');
  };
  for (const kind of ['scatter', 'bubble'] as const) {
    for (const title of [null, long.slice(0, 80)])
      expect(said('milliers d’euros', title, kind)).toMatch(/Coût.*… \(milliers d’euros\)/);
    expect(said('euros', `Coût (euros) ${long}`.slice(0, 80), kind)).toMatch(/Coût.*… \(euros\)/);
  }
  // Too long for the two lines of a name: alone, as for a line.
  const unit = 'réparations pour mille habitants et par an, hors reprises';
  const result = resultOf({ name: long, unit, points: groups(60, 72, 65, 90), total: null });
  const sides = [...others, ...others] as never[];
  const texts = textsOf(draw('bubble', inputWith(result, neutralOptions(), sides), 60, 90)).join(' ');
  expect(texts).toContain(`Unité horizontale : ${unit}`);
});
test('a title that no axis takes is told', () => {
  expect(chartProblems('bar', inputWith(MONTHS, titled('Coût')))).toEqual(['axis-ignored']);
  expect(chartProblems('line', inputWith(MONTHS, titled('Coût')))).toEqual([]);
});
test('a scatter whose axis leaves one point says that the axis does it', () => {
  const input = inputWith(cloud, withAxis(90, null), others);
  expect(chartProblems('scatter', input)).toEqual(['axis-too-short']);
  expect(textsOf(draw('scatter', input)).join(' ')).toContain('bornes');
  // Not when there is only one point anyway.
  const alone = resultOf({ points: groups(10), total: 10 });
  expect(chartProblems('scatter', inputWith(alone, withAxis(90, null), others))).toEqual([
    'not-enough-points',
  ]);
});
test('the ends are told as the author wrote them, whatever the decimals of the values', () => {
  const said = (from: number) => describeChart('line', inputWith(MONTHS, withAxis(from, null)));
  expect(said(0.4)).toContain('commence à 0,4.');
  expect(said(50.5)).toContain('commence à 50,5.');
  // Also beside the axis, when no round value is between its ends.
  const texts = textsOf(draw('line', inputWith(MONTHS, withAxis(60.4, 60.9))));
  expect(texts).toEqual(expect.arrayContaining(['60,4', '60,9']));
});
test('the mean is not that of what the axis shows', () => {
  const annotations: ChartOptions['annotations'] = [{ kind: 'line', at: 'mean', label: '' }];
  expect(chartProblems('line', inputWith(MONTHS, withAxis(50, null, { annotations })))).toEqual([
    ...['values-outside', 'annotation-hidden'],
  ]);
});

const written = (node: ReturnType<typeof draw>, values: string[]) =>
  textsOf(node).filter((text) => values.includes(text)).length;
const VALUES = ['60', '72', '65', '90', '40', '120'];
test('no value is written when none is wanted', () => {
  for (const kind of ['line', 'area', 'bar'] as const) {
    expect(written(draw(kind, inputWith()), VALUES)).toBe(6);
    const drawing = draw(kind, inputWith(MONTHS, { ...neutralOptions(), labels: 'none' }));
    expect(textsOf(drawing)).toContain('0');
    expect(written(drawing, ['72', '65'])).toBe(0);
  }
});
test('all the values that fit are written, none over another, and the others are counted', () => {
  const values = Array.from({ length: 40 }, (_, i) => 1001 + ((i * 7919) % 900));
  const options = { ...neutralOptions(), labels: 'all' as const };
  for (const kind of ['line', 'area', 'bar', 'histogram'] as const) {
    const drawing = draw(kind, inputWith(byMonth(values), options), 150, 70);
    const texts = values.map((value) => `1${SPACE}${`${value}`.slice(1)}`);
    const shown = read(drawing).texts.filter(({ text }) => texts.includes(text));
    expect(shown.length, kind).toBeGreaterThan(3);
    expect(textsOf(drawing).join(' '), kind).toContain(`${40 - shown.length} valeurs non écrites`);
    for (const [i, a] of shown.entries())
      for (const b of shown.slice(i + 1))
        expect(a.left < b.right && b.left < a.right && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5).toBe(
          false,
        );
  }
  // Nothing to count when they all fit.
  expect(draw('bar', inputWith(MONTHS, options))).toEqual(draw('bar', inputWith()));
});
