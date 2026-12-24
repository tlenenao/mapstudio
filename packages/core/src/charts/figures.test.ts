import { expect, test } from 'vitest';
import {
  type DataPoint,
  type DataResult,
  neutralOptions,
  type SvgNode,
  svgNodeSchema,
} from '../schema/index.ts';
import { describeFigure, renderFigure } from './figures.ts';
import { inputOf } from './registry.ts';
import {
  byMonth,
  contextOf,
  faults,
  masked,
  nodesOf,
  pathPoints,
  resultOf,
  textsOf,
} from './testing/index.ts';

const KINDS = ['figure', 'sparkline', 'gauge', 'progress'] as const;
type Kind = (typeof KINDS)[number];
const MONTHS = [3, 5, 4, 8, 9, 7, 11, 12, 10, 14, 13, 16];
const inputWith = (result: DataResult, target: number | null = null) =>
  inputOf(result, {
    options: {
      ...neutralOptions(),
      target: target === null ? null : { value: target, label: 'Objectif annuel' },
    },
  });
const draw = (kind: Kind, input: ReturnType<typeof inputWith>, width = 60, height = 45, body = 10) =>
  renderFigure(kind, 'Réparations', input, contextOf(width, height, body));
const said = (drawing: SvgNode) => textsOf(drawing).join(' ');
const months = (changes: Partial<DataResult> = {}) =>
  byMonth(MONTHS, { total: 112, compare: 'previous-year', previousTotal: 100, ...changes });

const CASES: Record<string, ReturnType<typeof inputWith>> = {
  months: inputWith(months(), 140),
  over: inputWith(months(), 90),
  percent: inputWith(byMonth(MONTHS, { unit: '%', additivity: 'ratio', decimals: 1, total: 72.4 }), 80),
  'above 100 %': inputWith(byMonth(MONTHS, { unit: '%', additivity: 'ratio', total: 130 }), 100),
  zero: inputWith(byMonth([0, 0, 0], { total: 0 }), 10),
  negative: inputWith(byMonth([4, -3, -8], { total: -7 }), 10),
  huge: inputWith(byMonth([1e15, 2e15, 3e15], { total: 6e15 }), 5e15),
  'gap and protected': inputWith(
    { ...byMonth([4, null, 5, 7, 2]), points: [...byMonth([4, null, 5, 7]).points, masked('2020-05')] },
    20,
  ),
  gaps: inputWith(byMonth([4, null, 5, 7, null], { total: 16 }), 20),
  'long unit': inputWith(months({ unit: 'interventions réalisées par personne et par an' }), 140),
};
test.each(KINDS)('%s: nothing cut, on another, outside or too small', (kind) => {
  for (const [name, input] of Object.entries(CASES))
    for (const label of ['Réparations', 'Réparations de vélos '.repeat(9)])
      for (const [width, height] of [
        [20, 10],
        [40, 30],
        [60, 40],
        [90, 60],
        [180, 60],
      ] as const)
        for (const body of [7, 10, 12]) {
          const what = `${kind}, ${name}, ${width} × ${height}, ${body} pt`;
          const drawing = renderFigure(kind, label, input, contextOf(width, height, body));
          expect(faults(drawing, width, height), what).toEqual([]);
          expect(svgNodeSchema.safeParse(drawing).success, what).toBe(true);
          expect(renderFigure(kind, label, input, contextOf(width, height, body)), what).toEqual(drawing);
          if (width >= 60) expect(said(drawing), what).not.toContain('Cadre');
          const sizes = [drawing, ...nodesOf(drawing, 'text')].flatMap(
            ({ attributes: a }) => a['font-size'] ?? [],
          );
          if (body >= 10 && !said(drawing).includes('Cadre'))
            expect((Math.min(...sizes) * 72) / 25.4, what).toBeGreaterThan(6.99);
        }
});
test('what is missing takes the place of the drawing', () => {
  expect(said(draw('sparkline', inputWith(resultOf())))).toBe(
    'Pas assez de valeurs pour cette forme de graphique',
  );
  expect(said(draw('sparkline', inputWith(byMonth([1, null, 2]))))).toMatch(/^Pas assez/);
  for (const kind of ['gauge', 'progress'] as const) {
    expect(said(draw(kind, inputWith(resultOf())))).toBe('Il faut un objectif');
    expect(describeFigure(kind, '', inputWith(resultOf()))).toContain('Il faut un objectif.');
  }
  expect(said(draw('progress', inputWith(resultOf(), 0)))).toBe('Il faut un objectif');
  expect(said(draw('gauge', inputWith(resultOf({ unit: '%', total: 12 }))))).toContain('12');
});
test('a protected total: the sentence, whatever the figure', () => {
  const hidden = inputWith(months({ total: null, totalMasked: true }), 140);
  for (const kind of KINDS) {
    expect(textsOf(draw(kind, hidden))).toEqual(['Donnée protégée', 'Réparations']);
    expect(describeFigure(kind, 'Réparations', hidden)).toBe('Réparations, année 2024. Donnée protégée.');
  }
});

test('sparkline: the figure, its change, and a curve from zero whose last point is marked', () => {
  const drawing = draw('sparkline', CASES.months as never);
  expect(textsOf(drawing)[0]).toBe('112');
  expect(said(drawing)).toContain('+12');
  const curve = nodesOf(drawing, 'path').find(({ attributes: a }) => a['stroke-linejoin'] === 'round');
  const points = pathPoints(curve?.attributes.d ?? '').slice(1);
  const floor = Math.max(
    ...nodesOf(drawing, 'path').flatMap(({ attributes: a }) => pathPoints(a.d ?? '').map(([, y]) => y)),
  );
  const heights = [...new Map(points.map(([x, y]) => [x, floor - y])).values()];
  expect(heights).toHaveLength(12);
  expect((heights[0] ?? 0) / (heights[11] ?? 1)).toBeCloseTo(3 / 16, 1);
  const [dot] = nodesOf(drawing, 'circle');
  expect([dot?.attributes.cx, dot?.attributes.cy]).toEqual(points.at(-1));
  expect(describeFigure('sparkline', 'Réparations', CASES.months as never)).toBe(
    'Réparations : 112, année 2024. Hausse de 12\u202f% par rapport à la même période de l’année précédente. Courbe de 12 valeurs, la dernière en décembre 2020 : 16.',
  );
});
test('sparkline: a protected period is hatched, and gives nothing', () => {
  const at = (total: number) => {
    const result = months({ total });
    const points = result.points.map((point, i): DataPoint => (i === 4 ? { ...masked(point.key) } : point));
    return inputWith({ ...result, points });
  };
  const hatched = (total: number) =>
    nodesOf(draw('sparkline', at(total)), 'path').filter(({ attributes: a }) => a['stroke-width'] === 0.15);
  // The period, and the legend.
  expect(hatched(112)).toHaveLength(2);
  expect(hatched(112)).toEqual(hatched(118));
  expect(describeFigure('sparkline', '', at(112))).toContain('1 valeur protégée.');
});
test('gauge: half a turn, from 0 to 100 % or to a round number', () => {
  const texts = textsOf(draw('gauge', CASES.percent as never, 90, 60));
  expect(texts).toEqual(
    expect.arrayContaining(['72,4\u202f%', '0,0\u202f%', '100,0\u202f%', 'Objectif annuel : 80,0\u202f%']),
  );
  expect(textsOf(draw('gauge', CASES.months as never, 90, 60))).toEqual(
    expect.arrayContaining(['112', '0', '160', 'Objectif annuel : 140']),
  );
  expect(describeFigure('gauge', 'Taux', CASES.percent as never)).toBe(
    'Taux : 72,4\u202f%, année 2024. Objectif annuel : 80,0\u202f%.',
  );
});
test.each([
  [112, 140, '80\u202f% de l’objectif', 0.8],
  [108, 90, '120\u202f% de l’objectif', 1],
  [204.9, 250, '82\u202f% de l’objectif', 0.8196],
  [99.99, 100, '99,9\u202f% de l’objectif', 0.9999],
  [0.01, 100, 'Moins de 0,1\u202f% de l’objectif', 0.0001],
  [0, 100, '0\u202f% de l’objectif', 0],
  [-20, 100, '−20\u202f% de l’objectif', 0],
])('progress: %d for a target of %d', (total, target, words, share) => {
  const input = inputWith(resultOf({ total }), target);
  const drawing = draw('progress', input);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining([words, `Objectif annuel : ${target}`]));
  const [track, bar] = nodesOf(drawing, 'rect').map(({ attributes: a }) => a);
  expect((track?.width ?? 0) + (track?.['stroke-width'] ?? 0)).toBeCloseTo(60, 2);
  expect(bar?.width).toBeCloseTo(60 * share, 2);
  expect(describeFigure('progress', '', input)).toContain(words);
});

test('sparkline: what the hatching and the gaps mean is written under the curve', () => {
  const points = months().points.map(
    (point, i): DataPoint =>
      i === 4 ? masked(point.key) : i === 6 || i === 7 ? { ...point, value: null } : point,
  );
  const input = inputWith({ ...months(), points });
  const drawing = draw('sparkline', input);
  expect(textsOf(drawing).slice(-2)).toEqual(['Donnée protégée', 'Non disponible']);
  // A cross for each gap, and one in the legend.
  const crosses = nodesOf(drawing, 'path').filter(({ attributes: a }) => a['stroke-width'] === 0.25);
  expect(crosses.map(({ attributes: a }) => a.d?.match(/M/g)?.length)).toEqual([4, 2]);
  expect(describeFigure('sparkline', '', input)).toContain('1 valeur protégée. 2 valeurs non disponibles.');
  // The unit is with the figure.
  expect(said(draw('sparkline', inputWith(months({ unit: 'vélos' }))))).not.toContain('Unité');
  expect(textsOf(draw('sparkline', CASES.months as never))).not.toContain('Non disponible');
});
test('sparkline: the area goes down to zero, not to the lowest value', () => {
  const surfaceOf = (values: number[]) => {
    const drawing = draw('sparkline', inputWith(byMonth(values, { total: 9 })));
    const area = nodesOf(drawing, 'path').find(
      ({ attributes: a }) => a.fill !== 'none' && a.d?.endsWith('Z'),
    );
    return pathPoints(area?.attributes.d ?? '').map(([, y]) => y);
  };
  const ys = surfaceOf([20, 10, 16]);
  const [top, floor] = [Math.min(...ys), Math.max(...ys)];
  expect((floor - Math.max(...ys.filter((y) => y < floor))) / (floor - top)).toBeCloseTo(0.5, 2);
});
test.each(['sparkline', 'gauge', 'progress'] as const)('%s: a value too large is not drawn', (kind) => {
  const text = 'Valeur trop grande pour être dessinée';
  for (const input of [
    inputWith(months({ total: 1.7e308 }), 4),
    ...(kind === 'sparkline'
      ? [inputWith(byMonth([1.7e308, -1.7e308, 3], { total: 3 }))]
      : [inputWith(months(), 1.7e308)]),
  ]) {
    const drawing = draw(kind, input);
    expect(faults(drawing, 60, 45)).toEqual([]);
    expect(said(drawing)).toBe(text);
    expect(describeFigure(kind, '', input)).toContain(`${text}.`);
  }
});
