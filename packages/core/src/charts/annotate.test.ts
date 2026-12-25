import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  type ChartOptions,
  chartKindSchema,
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
  markAt,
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
import { TERRITORY } from './testing/zones.ts';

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
    textsOf(draw('bar', resultOf({ points: [...groups(10, 20), others] }), [line('mean')], 180, 120)).join(
      ' ',
    ),
  ).toContain('Moyenne simple, non pondérée, des valeurs affichées, hors «\u00a0Autres\u00a0»\u00a0: 15');
  const two = resultOf({ points: [...groups(10, 20), masked('A'), masked('B')] });
  expect(textsOf(draw('bar', two, [line('mean')], 180, 120)).join(' ')).toContain(
    'Moyenne simple, non pondérée, des valeurs affichées\u00a0: 15',
  );
  const one = resultOf({ points: [...groups(10, 20), masked('A')], total: 45 });
  expect(textsOf(draw('bar', one, [line('mean')])).join(' ')).not.toContain('Moyenne');
  expect(chartProblems('bar', inputWith(one, line('mean')))).toEqual(['annotation-hidden']);
  const words = describeChart('bar', inputWith(one, line('mean')));
  expect(words).toContain('Repères non affichés : Moyenne simple, non pondérée, des valeurs affichées.');
  expect(words).not.toMatch(/15|45/);
});
test('a mean always says that it is a simple one, with a name or in a small frame', () => {
  const others: DataPoint = { key: '__others__', label: 'Autres', value: 9 };
  const result = resultOf({ points: [...groups(10, 20), others] });
  const own = [line('mean', 'Niveau moyen')];
  const full = '(moyenne simple, non pondérée, des valeurs affichées, hors «\u00a0Autres\u00a0»)\u00a0: 15';
  expect(textsOf(draw('bar', result, own, 180, 120)).join(' ')).toContain(`Niveau moyen ${full}`);
  expect(describeChart('bar', inputWith(result, ...own))).toContain(`Niveau moyen ${full}`);
  // Shorter before it is hidden.
  const small = draw('bar', result, [line('mean')]);
  expect(textsOf(small).join(' ')).toContain('Moyenne simple, hors «\u00a0Autres\u00a0»\u00a0: 15');
  expect(faults(small, 90, 60)).toEqual([]);
  expect(describeChart('bar', inputWith(result, line('mean')), contextOf(90, 60))).toContain(
    `M${full.slice(2).replace(')', '')}`,
  );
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
  expect(textsOf(drawing).join(' ')).toMatch(/Moyenne simple.*\u00a0: 39.*Objectif de l’année\u00a0: 48/);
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
test('the edges of a band are cut around the figures too', () => {
  const months = byMonth([22, 29, 44, 35, 51, 62, 48, 70]);
  const band: Annotation = { kind: 'band', at: { from: 30, to: 45 }, label: 'Zone visée' };
  const drawing = draw('line', months, [band], 83, 52);
  const { texts } = read(drawing);
  const edges = nodesOf(drawing, 'path').flatMap(({ attributes: { d = '' } }) => {
    const [, x1, y1, x2, y2] = /^M([\d.]+),([\d.]+)L([\d.]+),([\d.]+)$/.exec(d)?.map(Number) ?? [];
    return y1 !== undefined && y1 === y2 ? [{ x1: x1 as number, x2: x2 as number, y: y1 }] : [];
  });
  expect(edges.length).toBeGreaterThan(2);
  for (const { x1, x2, y } of edges)
    for (const text of texts)
      expect(
        x1 < text.right && x2 > text.left && y < text.bottom - 0.1 && y > text.top + 0.1,
        text.text,
      ).toBe(false);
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

// Data that each form accepts, with these groups: two are protected, and `secret` is what must never be read.
type Secret = { value: number; hide: readonly string[] };
const SPLIT = { kind: 'dimension', dimension: 'side', name: 'Côté' } as const;
const spreadAt = (middle: number) => ({
  ...{ low: middle - 2, q1: middle - 1, median: middle, q3: middle + 2, high: middle + 3 },
});
function sampleOf(kind: ChartKind, { value: secret, hide }: Secret): DataResult[] {
  const overTime = ['line', 'area', 'timeline', 'stacked-area'].includes(kind);
  const names = kind === 'pyramid' ? ['0–4 ans', '5–9 ans', '10–14 ans', '15–19 ans', '20–24 ans'] : null;
  const point = (i: number, value: number): DataPoint => {
    const key = overTime
      ? `2020-0${i + 1}`
      : kind === 'histogram'
        ? `${10 * i}`
        : (TERRITORY.zones[i]?.code ?? '');
    const label = names?.[i] ?? `Zone ${i}`;
    const at = hide.includes(`${i}`) ? { value: secret, masked: true as const } : { value };
    return { key, label, ...at, previous: at.value - 1, spread: spreadAt(at.value) };
  };
  const [first, second, third] = [
    [10, 20, 30, 24, 17],
    [12, 9, 14, 11, 10],
    [40, 90, 60, 20, 70],
  ].map((values) => values.map((value, i) => point(i, value))) as [DataPoint[], DataPoint[], DataPoint[]];
  const result = resultOf({
    points: first,
    total: 200,
    compare: 'previous-year',
    ...(overTime && { grouping: { kind: 'time', unit: 'month' } as const }),
    ...(['pyramid', 'heatmap', 'stacked-area'].includes(kind) && {
      split: SPLIT,
      series: [
        { key: 'A', label: 'Ville', points: first },
        { key: 'B', label: 'Route', points: second },
      ],
    }),
  });
  // The others hide the same groups, or the first does not hide any.
  const other = (points: DataPoint[]) => resultOf({ points, total: null, additivity: 'none' });
  return [result, other(second), other(third)];
}
const shownBy = (kind: ChartKind, [result, ...others]: DataResult[], ...annotations: Annotation[]) => {
  const opening = kind === 'timeline' ? [event('2020-02', 'Ouverture')] : [];
  const reference = kind === 'reference-bar' ? resultOf({ points: [], total: 15 }) : null;
  const target = kind === 'bullet' ? { target: { value: 220, label: 'Objectif' } } : {};
  const place = kind === 'locator-map' ? { highlight: TERRITORY.zones[0]?.code ?? null } : {};
  const input = inputOf(result as DataResult, {
    ...{ others, reference, shapes: TERRITORY },
    options: { ...neutralOptions(), ...target, ...place, annotations: [...opening, ...annotations] },
  });
  const drawing = renderChart(kind, input, contextOf(180, 120));
  return {
    input,
    texts: textsOf(drawing).join(' '),
    words: describeChart(kind, input),
    problems: chartProblems(kind, input),
    all: JSON.stringify([drawing, describeChart(kind, input), chartProblems(kind, input)]),
  };
};
test.each(chartKindSchema.options)(
  '%s: its lines and those of its annotations follow the skin',
  async (kind) => {
    await prepareCharts([kind]);
    const everything = [line('mean'), line(20, 'Objectif'), previous, callout('2020-02', 'Fête')];
    const { input } = shownBy(kind, sampleOf(kind, { value: 0, hide: ['3'] }), ...everything);
    const several = { ...input, options: { ...input.options, multiples: true, annotations: [] } };
    const widths = (theme: PageTheme) =>
      [input, several].flatMap((one) => {
        const drawing = renderChart(kind, one, { ...contextOf(180, 120), theme });
        const tags = ['path', 'rect', 'circle', 'g'] as const;
        return tags.flatMap((tag) => nodesOf(drawing, tag).map(({ attributes: a }) => a['stroke-width']));
      });
    const usual = widths(DEFAULT_THEME);
    for (const { id } of SKINS) {
      const theme = themeOf(`${id}@1`, SKINS) as PageTheme;
      const { hairline, line, accent } = theme.strokes;
      const own = new Map([
        [0.15, hairline],
        [0.25, line],
        [0.5, accent],
      ]);
      const drawn = widths(theme);
      expect(drawn).toHaveLength(usual.length);
      usual.forEach((width, i) => {
        if (width !== undefined && own.has(width)) expect(drawn[i], id).toBe(own.get(width));
      });
    }
  },
);
const NEVER = ['scatter', 'bubble', 'box-plot'] as const;
const MEANS = ['bar', 'histogram', 'line', 'area', 'grouped-bar', 'lollipop', 'dumbbell', 'ranking'];
const WITH_MEAN: readonly string[] = [...MEANS, 'timeline', 'slope', 'reference-bar'];
test.each(chartKindSchema.options)(
  '%s: a protected value changes nothing, the mean included',
  async (kind) => {
    await prepareCharts([kind]);
    const everything = [line('mean'), line(20, 'Objectif'), previous, callout('2020-02', 'Fête')];
    // It must be a real drawing, for the test to say something.
    const usual = shownBy(kind, sampleOf(kind, { value: 0, hide: [] }), ...everything);
    if (!['pictograms', 'donut', 'waffle', 'stacked-100'].includes(kind))
      expect(usual.problems.filter((problem) => problem !== 'annotation-hidden')).toEqual([]);
    for (const hide of [['3'], ['3', '4']]) {
      const results = [0, 21, 25, 9000].map((value) =>
        shownBy(kind, sampleOf(kind, { value, hide }), ...everything),
      );
      expect(new Set(results.map(({ all }) => all)).size, hide.join()).toBe(1);
      // Two are protected: 10, 20 and 30 are left. One would be found with the mean.
      const { texts, words } = results[0] as (typeof results)[number];
      const said = WITH_MEAN.includes(kind) && hide.length === 2;
      expect(/Moyenne simple[^:]*\u00a0: 20/.test(texts), hide.join()).toBe(said);
      expect(
        words.includes('Moyenne simple, non pondérée, des valeurs affichées\u00a0: 20'),
        hide.join(),
      ).toBe(said);
      expect(`${texts} ${words}`.match(/Moyenne simple[^:]*\u00a0: (?!20)/)).toBeNull();
    }
  },
);
test.each(NEVER)('%s: no mean, which is kept and said to be impossible, without its value', async (kind) => {
  await prepareCharts([kind]);
  const results = sampleOf(kind, { value: 0, hide: [] });
  for (const [label, name] of [
    ['', 'Moyenne simple, non pondérée, des valeurs affichées'],
    ['Niveau moyen', 'Niveau moyen \\(moyenne simple, non pondérée, des valeurs affichées\\)'],
  ] as const) {
    const { texts, words, problems } = shownBy(kind, results, line('mean', label));
    expect(problems).toEqual(['annotation-hidden']);
    expect(texts).not.toContain(name);
    expect(words).toMatch(
      new RegExp(`Repères non affichés : ${name} \\(pas possible sur cette forme\\)\\.$`),
    );
  }
  // Another line is still drawn.
  expect(shownBy(kind, results, line(20, 'Objectif')).texts).toContain('Objectif\u00a0: 20');
});
test('without a drawing of these values, their mean has no value in words', async () => {
  await prepareCharts(chartKindSchema.options);
  for (const kind of ['donut', 'heatmap', 'pyramid', 'bullet', 'schematic-map'] as const) {
    const { words } = shownBy(kind, sampleOf(kind, { value: 0, hide: [] }), line('mean'));
    if (words.includes('Repères'))
      expect(words, kind).toMatch(
        /Repères non affichés : Moyenne simple, non pondérée, des valeurs affichées\.$/,
      );
  }
  // Too small a frame.
  const input = inputWith(resultOf({ points: groups(8, 7, 6, 5, 4, 3, 2, 1) }), line('mean'));
  expect(describeChart('bar', input, contextOf(40, 15))).toMatch(
    /affichés : Moyenne simple, non pondérée, des valeurs affichées\.$/,
  );
});
test('the mean of a stack or of slopes is only that of what they draw', async () => {
  await prepareCharts(['stacked-area', 'slope']);
  const base = byMonth([22, 29, 44, 35]);
  const layer = (key: string, ...values: (number | null)[]) => ({
    ...{ key, label: key },
    points: values.map((value, i) => ({ ...(base.points[i] as DataPoint), value })),
  });
  const layers = { split: SPLIT, series: [layer('A', 10, 20, null, 25), layer('B', 12, 9, 14, 10)] };
  // The third period is not drawn: (22 + 29 + 35) / 3.
  const stack = inputWith({ ...base, ...layers }, line('mean'));
  expect(textsOf(renderChart('stacked-area', stack, contextOf(180, 120))).join(' ')).toContain(
    'Moyenne simple, non pondérée, des valeurs affichées\u00a0: 28,7',
  );
  // Nor that of totals which hold more than the layers.
  const more = { ...base, points: base.points.map((point) => ({ ...point, value: 33 })), ...layers };
  expect(describeChart('stacked-area', inputWith(more, line('mean')))).toMatch(
    /non affichés : Moyenne[^:]+$/,
  );
  // Both ends of a slope are drawn, not their sum.
  const years = ['2023', '2024'].map((key, i) => ({
    ...{ key, label: key },
    points: groups(10 + i, 20 + i, 30 + i),
  }));
  const [from, to] = years as [(typeof years)[0], (typeof years)[0]];
  // Even when the first year adds nothing to the sum.
  for (const [points, first] of [
    [groups(21, 41, 61), from],
    [to.points, { ...from, points: groups(0, 0, 0) }],
  ] as const) {
    const split = { kind: 'time', unit: 'year' } as const;
    const slope = inputWith(resultOf({ points: [...points], split, series: [first, to] }), line('mean'));
    expect(textsOf(renderChart('slope', slope, contextOf(180, 120))).join(' ')).not.toContain('Moyenne');
    expect(describeChart('slope', slope)).toMatch(
      /Repères non affichés : Moyenne simple, non pondérée, des valeurs affichées\.$/,
    );
  }
});

test('a mark is found where it is drawn, with its annotations, and a protected one never is', () => {
  const at = (kind: ChartKind, input: ReturnType<typeof inputOf>, x: number, y: number) =>
    markAt(kind, input, contextOf(90, 60), { x, y });
  const result = resultOf({ points: [...groups(40, 30, 20), masked('X'), masked('Y')], total: 120 });
  for (const input of [inputWith(result), inputWith(result, line('mean', 'Moyenne'))]) {
    const found = new Set(Array.from({ length: 90 }, (_, x) => at('bar', input, x, 40)));
    expect([...found].filter((key) => key !== null)).toEqual(['G0', 'G1', 'G2']);
  }
  const months = inputWith(MONTHS);
  expect(at('line', months, 89, 5)).toBe('2020-12');
  // Beside the plot, and in a form that does not say where its parts are.
  expect(at('line', months, 0, 5)).toBeNull();
  expect(at('waffle', inputWith(resultOf({ points: groups(3, 2), total: 5 })), 20, 20)).toBeNull();
  expect(at('bar', inputWith(resultOf({ points: [], total: null })), 45, 30)).toBeNull();
});
test('a part of a whole is found on the ring and on the bar, not the protected ones nor the names', () => {
  const at = (kind: ChartKind, input: ReturnType<typeof inputOf>, x: number, y: number) =>
    markAt(kind, input, contextOf(90, 60), { x, y });
  const input = inputWith(
    resultOf({ points: [...groups(60, 10, 10), masked('X'), masked('Y')], total: 100 }),
    // Hidden there, it changes nothing.
    line('mean', 'Moyenne'),
  );
  const foundIn = (kind: ChartKind) =>
    Array.from({ length: 90 * 60 }, (_, i) => at(kind, input, (i % 90) + 0.5, Math.floor(i / 90) + 0.5));
  for (const kind of ['donut', 'stacked-bar-100'] as const) {
    const found = foundIn(kind);
    const countOf = (key: string) => found.filter((one) => one === key).length;
    expect(new Set(found)).toEqual(new Set([null, 'G0', 'G1', 'G2']));
    // As large as they are drawn: six times the others, whatever the distance to their middle.
    expect(countOf('G0') / countOf('G1')).toBeCloseTo(6, 0);
  }
  // The first part starts at the top of the ring, and goes to the right.
  expect(at('donut', input, 34, 30)).toBe('G0');
  // In the hole.
  expect(at('donut', input, 18.9, 30)).toBeNull();
});
