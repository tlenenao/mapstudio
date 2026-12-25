import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  type ChartOptions,
  contrastRatio,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  neutralOptions,
  type PageTheme,
  svgNodeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { annotate, describeAnnotations } from './annotate.ts';
import {
  chartProblems,
  describeChart,
  hiddenAnnotations,
  inputOf,
  prepareCharts,
  renderChart,
} from './index.ts';
import {
  byMonth,
  contextOf,
  faults,
  groups,
  masked,
  nodesOf,
  read,
  resultOf,
  textsOf,
} from './testing/index.ts';

type Annotation = ChartOptions['annotations'][number];
beforeAll(() => prepareCharts(['bar']));
const inputWith = (result: DataResult, ...annotations: Annotation[]) =>
  inputOf(result, { options: { ...neutralOptions(), annotations } });
const draw = (kind: ChartKind, result: DataResult, annotations: Annotation[], width = 90, height = 60) =>
  renderChart(kind, inputWith(result, ...annotations), contextOf(width, height));
const line = (at: number | 'mean', label = ''): Annotation => ({ kind: 'line', at, label });
const event = (key: string, label: string): Annotation => ({ kind: 'event', key, label });
const callout = (key: string, label: string): Annotation => ({ kind: 'callout', key, label });
const previous: Annotation = { kind: 'band', at: 'previous', label: '' };
const TEXT = DEFAULT_THEME.colors.text;
const { accent } = DEFAULT_THEME.colors;
// The lines of the annotations, which are in the colour of the text.
const rulesOf = (drawing: ReturnType<typeof draw>) =>
  nodesOf(drawing, 'path').filter(({ attributes: a }) => a.stroke === TEXT);
const barsOf = (drawing: ReturnType<typeof draw>, color = DEFAULT_THEME.series[0]) =>
  nodesOf(drawing, 'rect').filter(({ attributes: a }) => a.fill === color);
const MONTHS = byMonth([12, 18, 15, 22, 27, 24, 31, 29, 26, 33, 36, 34]);
const compared = (result: DataResult): DataResult => ({
  ...result,
  compare: 'previous-year',
  points: result.points.map((point, i) => ({ ...point, previous: 10 + 4 * (i % 5) })),
});

test.each([
  ['at zero', 0, true],
  ['at the highest value', 51, true],
  ['out of the axis', 5000, false],
  ['below the axis', -40, false],
])('a line %s', (_, at, shown) => {
  for (const [width, height] of [
    [90, 60],
    [60, 90],
  ] as const) {
    const drawing = draw('bar', resultOf(), [line(at, 'Objectif')], width, height);
    expect(textsOf(drawing).join(' ').includes('Objectif\u00a0:')).toBe(shown);
    expect(rulesOf(drawing).length > 0).toBe(shown);
    expect(faults(drawing, width, height)).toEqual([]);
  }
  const problems = chartProblems('bar', inputWith(resultOf(), line(at, 'Objectif')));
  expect(problems).toEqual(shown ? [] : ['annotation-hidden']);
});
test('a line is where its value is', () => {
  const drawing = draw('bar', resultOf(), [line(51, 'Record')], 180, 65);
  const y = Number(/^M[\d.]+,([\d.]+)/.exec(rulesOf(drawing)[0]?.attributes.d ?? '')?.[1]);
  expect(y).toBeCloseTo(barsOf(drawing)[0]?.attributes.y ?? 0, 2);
});
test('the mean is that of the groups shown, and is refused beside a single masked one', () => {
  const others: DataPoint = { key: '__others__', label: 'Autres', value: 900 };
  expect(
    textsOf(draw('bar', resultOf({ points: [...groups(10, 20), others] }), [line('mean')])).join(' '),
  ).toContain('Moyenne des valeurs affichées\u00a0: 15');
  const two = resultOf({ points: [...groups(10, 20), masked('A'), masked('B')] });
  expect(textsOf(draw('bar', two, [line('mean')])).join(' ')).toContain(
    'Moyenne des valeurs affichées\u00a0: 15',
  );
  const one = resultOf({ points: [...groups(10, 20), masked('A')], total: 45 });
  expect(textsOf(draw('bar', one, [line('mean')])).join(' ')).not.toContain('Moyenne');
  expect(chartProblems('bar', inputWith(one, line('mean')))).toEqual(['annotation-hidden']);
  const words = describeChart('bar', inputWith(one, line('mean')));
  expect(words).toContain('Repères non affichés : Moyenne des valeurs affichées.');
  expect(words).not.toMatch(/15|45/);
});
test('the previous period is a grey surface behind the line, with its name', () => {
  const result = compared(MONTHS);
  const drawing = draw('line', result, [previous], 180, 65);
  expect(textsOf(drawing).join(' ')).toContain('Année précédente');
  expect(faults(drawing, 180, 65)).toEqual([]);
  const fills = drawing.children.map((node) => (typeof node === 'string' ? '' : node.attributes.fill));
  const strokes = drawing.children.map((node) => (typeof node === 'string' ? '' : node.attributes.stroke));
  const surface = fills.indexOf(DEFAULT_THEME.neutrals[1]);
  expect(surface).toBeGreaterThanOrEqual(0);
  expect(surface).toBeLessThan(strokes.indexOf(DEFAULT_THEME.series[0]));
  // Higher than all the values shown: the axis makes room for it.
  const high = { ...result, points: result.points.map((point) => ({ ...point, previous: 90 })) };
  expect(hiddenAnnotations('line', inputWith(high, previous))).toEqual([]);
  // Nothing to show.
  expect(chartProblems('line', inputWith(MONTHS, previous))).toEqual(['annotation-hidden']);
});
test('a band between two values is behind the bars', () => {
  const band: Annotation = { kind: 'band', at: { from: 40, to: 20 }, label: 'Normale' };
  const drawing = draw('bar', resultOf(), [band], 180, 65);
  expect(drawing.children[0]).toMatchObject({ tag: 'rect', attributes: { fill: DEFAULT_THEME.neutrals[1] } });
  expect(textsOf(drawing)).toContain('Normale');
  const outside: Annotation = { kind: 'band', at: { from: 40, to: 4000 }, label: 'Normale' };
  expect(chartProblems('bar', inputWith(resultOf(), outside))).toEqual(['annotation-hidden']);
});
test('an event is where its month begins, even without a value', () => {
  const result = byMonth([12, 18, null, 22, 27, 24]);
  for (const kind of ['bar', 'line', 'area'] as const) {
    const drawing = draw(kind, result, [event('2020-03', 'Ouverture')], 180, 65);
    expect(textsOf(drawing)).toContain('Ouverture');
    expect(faults(drawing, 180, 65)).toEqual([]);
    const x = Number(/^M([\d.]+),/.exec(rulesOf(drawing)[0]?.attributes.d ?? '')?.[1]);
    const names = read(drawing).texts;
    const [february, march] = ['févr.', 'mars'].map((name) => {
      const found = names.find(({ text }) => text === name);
      return ((found?.left ?? 0) + (found?.right ?? 0)) / 2;
    });
    expect(x).toBeCloseTo(((february ?? 0) + (march ?? 0)) / 2, 1);
  }
  expect(chartProblems('line', inputWith(result, event('2031-01', 'Plus tard')))).toEqual([
    'annotation-hidden',
  ]);
  // Zones do not follow each other in time.
  expect(chartProblems('bar', inputWith(resultOf(), event('Z01', 'Ouverture')))).toEqual([
    'annotation-hidden',
  ]);
});
test('a name points at its mark, and covers neither a value nor another text', () => {
  for (const [width, height] of [
    [180, 65],
    [90, 60],
    [70, 90],
  ] as const) {
    const drawing = draw('bar', resultOf(), [callout('Z03', 'Nouvel atelier')], width, height);
    expect(textsOf(drawing).join(' '), `${width}`).toContain('Nouvel atelier');
    expect(faults(drawing, width, height)).toEqual([]);
  }
  expect(chartProblems('bar', inputWith(resultOf(), callout('gone', 'Nouvel atelier')))).toEqual([
    'annotation-hidden',
  ]);
});
test('a form without a plot shows none, and says it', () => {
  const result = resultOf({ points: groups(3, 2, 1), total: 6 });
  const input = inputWith(result, line(2, 'Objectif'));
  expect(chartProblems('donut', input)).toEqual(['annotation-hidden']);
  expect(describeChart('donut', input)).toMatch(/Repères non affichés : Objectif\u00a0: 2\.$/);
  expect(textsOf(renderChart('donut', input, contextOf(90, 60)))).not.toContain('Objectif\u00a0: 2');
});
test('eight annotations in a small frame never overlap, and those without room are told', () => {
  const all = [
    line('mean'),
    line(30, 'Objectif de l’année'),
    { kind: 'band', at: { from: 10, to: 20 }, label: 'Niveau habituel' } as Annotation,
    event('2020-04', 'Nouveau mode de calcul'),
    event('2020-09', 'Ouverture d’un second atelier'),
    callout('2020-07', 'Fête du vélo'),
    callout('2020-11', 'Record'),
    callout('2020-02', 'Fermeture pour travaux'),
  ];
  for (const kind of ['line', 'bar', 'area'] as const)
    for (const [width, height] of [
      [60, 40],
      [90, 60],
      [180, 120],
    ] as const) {
      const input = inputWith(MONTHS, ...all);
      const context = contextOf(width, height);
      const drawing = renderChart(kind, input, context);
      expect(faults(drawing, width, height), `${kind} ${width}`).toEqual([]);
      expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
      const hidden = hiddenAnnotations(kind, input, context);
      const read = textsOf(drawing).join(' ');
      for (const { label } of all.filter(({ label }) => label !== ''))
        expect(read.includes(label), `${kind} ${width} ${label}`).toBe(
          !hidden.some((one) => one.label === label),
        );
      expect(chartProblems(kind, input, context)).toEqual(hidden.length > 0 ? ['annotation-hidden'] : []);
      if (width === 60) expect(hidden.length).toBeGreaterThan(0);
      if (width === 180) expect(hidden.length).toBeLessThan(3);
    }
  // Without the frame, the lack of room is not known: nothing is claimed.
  expect(chartProblems('line', inputWith(MONTHS, ...all))).toEqual([]);
});
test('annotations are read in the text alternative, whose length stays limited', () => {
  const text = describeChart('line', inputWith(MONTHS, line(30, 'Objectif'), event('2020-04', 'Ouverture')));
  expect(text).toMatch(/Repères : Objectif\u00a0: 30 ; avril 2020, Ouverture\.$/);
  const long = Array.from({ length: 8 }, (_, i) => callout(`2020-0${i + 1}`, 'x'.repeat(120)));
  expect(describeChart('line', inputWith(MONTHS, ...long)).length).toBeLessThan(2000);
});
test('two lines across lying bars are both named, at the size of a half page', () => {
  const drawing = draw('bar', resultOf(), [line('mean'), line(48, 'Objectif de l’année')]);
  expect(textsOf(drawing).join(' ')).toMatch(
    /Moyenne des valeurs affichées\u00a0: 39.*Objectif de l’année\u00a0: 48/,
  );
  expect(faults(drawing, 90, 60)).toEqual([]);
});
test('the previous period is named beside its last point, or against its line', () => {
  const drawing = draw('line', compared(MONTHS), [previous]);
  const [first] = read(drawing).texts.filter(({ text }) => text.startsWith('Année'));
  const last = nodesOf(drawing, 'path').find(({ attributes: a }) => a.stroke === DEFAULT_THEME.series[0]);
  const xs = Array.from((last?.attributes.d ?? '').matchAll(/([\d.]+),/g), ([, x]) => Number(x));
  expect(first?.left).toBeGreaterThan(Math.max(...xs));
});
test('an arrow reaches its mark: only a value of the form may be between them', () => {
  const all = [line('mean'), line(30, 'Objectif'), callout('2020-11', 'Record')];
  for (const [width, height] of [
    [60, 40],
    [70, 50],
    [90, 60],
  ] as const) {
    const drawing = draw('line', MONTHS, all, width, height);
    if (!textsOf(drawing).includes('Record')) continue;
    const head = nodesOf(drawing, 'path').findLast(({ attributes: a }) => a.fill === TEXT);
    const [x = 0, y = 0] = (/^M([\d.]+),([\d.]+)/.exec(head?.attributes.d ?? '') ?? []).slice(1).map(Number);
    const curve = nodesOf(drawing, 'path').find(({ attributes: a }) => a.stroke === DEFAULT_THEME.series[0]);
    const points = Array.from((curve?.attributes.d ?? '').matchAll(/([\d.]+),([\d.]+)/g), ([, a, b]) => [
      Number(a),
      Number(b),
    ]);
    const [px = 0, py = 0] = points[10] ?? [];
    expect(Math.hypot(x - px, y - py), `${width}`).toBeLessThan(6);
  }
});
test('a line is cut around the figures that it meets', () => {
  const drawing = draw('bar', resultOf(), [line(40, 'Objectif')], 60, 90);
  const { texts } = read(drawing);
  for (const { attributes: a } of rulesOf(drawing)) {
    const [, x1, y1, y2] = /^M([\d.]+),([\d.]+)L[\d.]+,([\d.]+)$/.exec(a.d ?? '')?.map(Number) ?? [];
    for (const text of texts) {
      const across = (x1 as number) > text.left && (x1 as number) < text.right;
      expect(across && (y1 as number) < text.bottom - 0.1 && (y2 as number) > text.top + 0.1, text.text).toBe(
        false,
      );
    }
  }
});

const highlighted = (
  kind: ChartKind,
  result: DataResult,
  highlight: string,
  theme: PageTheme = DEFAULT_THEME,
) =>
  renderChart(kind, inputOf(result, { options: { ...neutralOptions(), highlight } }), {
    ...contextOf(180, 65),
    theme,
  });
test('one bar in the accent colour, the others in a grey that can be seen', () => {
  for (const theme of [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme)]) {
    const drawing = highlighted('bar', resultOf(), 'Z03', theme);
    expect(barsOf(drawing, theme.colors.accent)).toHaveLength(1);
    const fills = new Set(nodesOf(drawing, 'rect').map(({ attributes: a }) => a.fill));
    expect(fills.size).toBe(2);
    for (const fill of fills)
      expect(contrastRatio(fill as string, theme.colors.background)).toBeGreaterThanOrEqual(3);
  }
});
test('many bars, a point of a line and a slice are highlighted too', () => {
  const many = byMonth(Array.from({ length: 60 }, (_, i) => 10 + i));
  const fills = nodesOf(highlighted('bar', many, '2021-05'), 'path').map(({ attributes: a }) => a.fill);
  expect(fills.filter((fill) => fill === accent)).toHaveLength(1);
  const point = nodesOf(highlighted('line', MONTHS, '2020-05'), 'path');
  expect(point.filter(({ attributes: a }) => a.stroke === accent)).toHaveLength(1);
  const slices = nodesOf(
    highlighted('donut', resultOf({ points: groups(5, 4, 3), total: 12 }), 'G1'),
    'path',
  );
  expect(slices.filter(({ attributes: a }) => a.fill === accent)).toHaveLength(1);
  // A figure on a slice stays readable.
  const texts = nodesOf(highlighted('donut', resultOf({ points: groups(5, 4, 3), total: 12 }), 'G1'), 'text');
  expect(texts.length).toBeGreaterThan(3);
});
test('a key that is not there, or that is protected, changes nothing', () => {
  const result = resultOf({ points: [...groups(20, 10), masked('A'), masked('B')] });
  const plain = renderChart('bar', inputOf(result), contextOf(180, 65));
  expect(highlighted('bar', result, 'gone')).toEqual(plain);
  expect(highlighted('bar', result, 'A')).toEqual(plain);
});

test('the figure of a line is where the line is', () => {
  const said = (points: DataPoint[], annotation: Annotation, changes: Partial<DataResult> = {}) =>
    textsOf(draw('bar', resultOf({ points, ...changes }), [annotation], 180, 65)).join(' ');
  expect(said(groups(1, 2, 2), line('mean'))).toContain('affichées\u00a0: 1,7');
  expect(said(groups(2, 2, 1.9), line('mean'))).toContain('affichées\u00a0: 2,0');
  expect(said(groups(1.5, 1.6), line('mean'), { decimals: 1 })).toContain('affichées\u00a0: 1,55');
  expect(said(groups(60, 20), line(37.5))).toContain('37,5');
  expect(said(groups(60, 20), line(37.5, 'Objectif'))).toContain('Objectif\u00a0: 37,5');
  expect(said(groups(60, 20), line(37, 'Objectif'), { decimals: 1 })).toContain('Objectif\u00a0: 37,0');
  const band: Annotation = { kind: 'band', at: { from: 12.25, to: 30 }, label: '' };
  expect(said(groups(60, 20), band)).toContain('De 12,25 à 30');
});
test('a callout to a group without a value is not drawn, and is said to be hidden', () => {
  const missing = byMonth([12, 18, null, 22]);
  const protects = resultOf({ points: [...groups(20, 10), masked('A'), masked('B')] });
  for (const [kind, result, key] of [
    ['line', missing, '2020-03'],
    ['bar', missing, '2020-03'],
    ['bar', protects, 'A'],
  ] as const) {
    const input = inputWith(result, callout(key, 'Travaux'));
    expect(textsOf(renderChart(kind, input, contextOf(180, 90)))).not.toContain('Travaux');
    expect(chartProblems(kind, input)).toEqual(['annotation-hidden']);
    expect(describeChart(kind, input)).toMatch(/Repères non affichés : [^.]+, Travaux\.$/);
  }
});
test('the text alternative lists as shown only what is drawn in that frame', () => {
  const input = inputWith(
    MONTHS,
    line(30, 'Objectif'),
    callout('2020-07', 'Fête du vélo'),
    callout('2020-08', 'Record du mois'),
    callout('2020-09', 'Second atelier'),
  );
  for (const [width, height] of [
    [40, 25],
    [60, 40],
    [180, 90],
  ] as const) {
    const context = contextOf(width, height);
    const words = describeChart('line', input, context);
    const [shown = '', hidden = ''] = words.slice(words.indexOf('Repères')).split('Repères non affichés');
    const drawn = textsOf(renderChart('line', input, context)).join(' ');
    for (const label of ['Objectif', 'Fête du vélo', 'Record du mois', 'Second atelier']) {
      expect(shown.includes(label), `${width} ${label}`).toBe(drawn.includes(label));
      expect(hidden.includes(label), `${width} ${label}`).toBe(!drawn.includes(label));
    }
  }
});
test('a protected comparison: no band when its total is, a word when some of its points are', () => {
  const result = compared(MONTHS);
  const total: DataResult = { ...result, previousTotal: null, previousTotalMasked: true };
  const input = inputWith(total, previous);
  expect(chartProblems('line', input)).toEqual(['annotation-hidden']);
  expect(textsOf(renderChart('line', input, contextOf(180, 65))).join(' ')).not.toContain('Année');
  // Not even through the axis.
  const high = { ...total, points: total.points.map((point) => ({ ...point, previous: 5000 })) };
  expect(renderChart('line', inputWith(high, previous), contextOf(180, 65))).toEqual(
    renderChart('line', input, contextOf(180, 65)),
  );
  const points = result.points.map((point, i) =>
    i === 3 || i === 4 ? { ...point, previous: null, previousMasked: true as const } : point,
  );
  const some = inputWith({ ...result, points }, previous);
  expect(textsOf(renderChart('line', some, contextOf(180, 65))).join(' ')).toContain('Donnée protégée');
  expect(describeChart('line', some)).toContain('Donnée protégée');
  expect(describeChart('line', inputWith(result, previous))).not.toContain('protégée');
});

test('a name never covers a part of a band', () => {
  const band: Annotation = { kind: 'band', at: { from: 10, to: 20 }, label: 'Niveau habituel' };
  const all = [line('mean'), line(30, 'Objectif'), band, event('2020-04', 'Nouveau calcul')];
  let bands = 0;
  for (const width of [50, 60, 70, 80, 90])
    for (const height of [30, 40, 50, 60]) {
      const rects = nodesOf(draw('line', MONTHS, all, width, height), 'rect').map(({ attributes: a }) => ({
        fill: a.fill,
        ...{ x: Number(a.x), y: Number(a.y), right: Number(a.x) + Number(a.width) },
        bottom: Number(a.y) + Number(a.height),
      }));
      const plates = rects.filter(({ fill }) => fill === DEFAULT_THEME.colors.background);
      for (const a of rects.filter(({ fill }) => fill === DEFAULT_THEME.neutrals[1])) {
        bands++;
        const covers = plates.filter(
          (b) => a.x < b.right && b.x < a.right && a.y < b.bottom - 0.01 && b.y < a.bottom - 0.01,
        );
        // The page itself has the same colour.
        expect(
          covers.filter(({ x, y }) => x > 0 || y > 0),
          `${width} × ${height}`,
        ).toEqual([]);
      }
    }
  expect(bands).toBeGreaterThan(10);
});

test('the events of a timeline are left to it, the other annotations are not', () => {
  const plain = () => null;
  const opening = event('2020-04', 'Ouverture');
  expect(annotate('timeline', plain, inputWith(MONTHS, opening))).toBeNull();
  expect(annotate('timeline', plain, inputWith(MONTHS, opening, line(30)))).not.toBeNull();
  expect(annotate('line', plain, inputWith(MONTHS, opening))).not.toBeNull();
  expect(describeAnnotations('timeline', inputWith(MONTHS, opening))).toBe('');
});

test('a chart that does not fit shows none of its annotations, and says it', () => {
  const input = inputWith(resultOf({ points: groups(8, 7, 6, 5, 4, 3, 2, 1) }), line(5, 'Objectif'));
  const context = contextOf(40, 15);
  expect(textsOf(renderChart('bar', input, context)).join(' ')).toContain('Cadre trop petit');
  expect(chartProblems('bar', input, context)).toEqual(['annotation-hidden']);
  expect(describeChart('bar', input, context)).toMatch(/Repères non affichés : Objectif\u00a0: 5\.$/);
  // Without a frame, it is not the fault of the data.
  expect(chartProblems('bar', input)).toEqual([]);
});
