import { beforeAll, expect, test } from 'vitest';
import {
  type ChartKind,
  contrastRatio,
  type DataPoint,
  type DataResult,
  neutralOptions,
  type SvgNode,
  svgNodeSchema,
} from '../../schema/index.ts';
import { SKINS, themeOf } from '../../theme/index.ts';
import { HARD_CHARTERS } from '../../theme/testing/index.ts';
import { renderChart } from '../chart.ts';
import { describeChart } from '../describe.ts';
import { createPen } from '../draw.ts';
import { adviseCharts, chartProblems, inputOf, prepareCharts, shapeOf } from '../registry.ts';
import type { ChartInput } from '../shape.ts';
import {
  byMonth,
  contextOf,
  faults,
  groups,
  masked,
  nodesOf,
  resultOf,
  textsOf,
  ZONES,
} from '../testing/index.ts';

const ROWS = ['lollipop', 'dumbbell', 'ranking', 'reference-bar'] as const;
const KINDS = [...ROWS, 'bullet'] as const;
type Kind = (typeof KINDS)[number];
beforeAll(() => prepareCharts(KINDS));

const FRAMES = [
  [60, 40],
  [90, 60],
  [180, 60],
] as const;
const others = (value: number | null): DataPoint => ({ key: '__others__', label: 'Autres', value });
const alone = (total: number | null, changes: Partial<DataResult> = {}) =>
  resultOf({ name: 'Ensemble', grouping: { kind: 'none' }, points: [], total, ...changes });
const target = (value: number) => ({ ...neutralOptions(), target: { value, label: 'Objectif annuel' } });
// Everything that the forms may need: a comparison, a reference and a target.
const whole = (points: DataPoint[], changes: Partial<DataResult> = {}, reference = 33): ChartInput =>
  inputOf(
    resultOf({
      compare: 'previous-year',
      points: points.map((point) => ({
        ...point,
        ...(point.masked || point.value === null ? {} : { previous: point.value * 0.8 }),
      })),
      ...changes,
    }),
    { reference: alone(reference) },
  );
const draw = (kind: ChartKind, input: ChartInput, width = 90, height = 60, body = 10) =>
  renderChart(kind, input, contextOf(width, height, body));
const said = (drawing: SvgNode) => textsOf(drawing).join(' ');
const circles = (drawing: SvgNode, hollow = false) =>
  nodesOf(drawing, 'circle')
    .map(({ attributes: a }) => a)
    .filter((a) => (a.stroke !== undefined) === hollow);
const smallest = (drawing: SvgNode) =>
  (Math.min(...[drawing, ...nodesOf(drawing, 'text')].flatMap(({ attributes: a }) => a['font-size'] ?? [])) *
    72) /
  25.4;
// The reader of drawings does not know circles.
const check = (drawing: SvgNode, width: number, height: number, what: string) => {
  expect(faults(drawing, width, height), what).toEqual([]);
  expect(svgNodeSchema.safeParse(drawing).success, what).toBe(true);
  for (const { attributes: a } of nodesOf(drawing, 'circle')) {
    const [cx, cy, r] = [a.cx ?? 0, a.cy ?? 0, (a.r ?? 0) + (a['stroke-width'] ?? 0) / 2];
    expect(
      cx - r >= -0.01 && cx + r <= width + 0.01 && cy - r >= -0.01 && cy + r <= height + 0.01,
      what,
    ).toBe(true);
  }
};

const LONG = 'Atelier de réparation intercommunal du quartier '.repeat(5).slice(0, 190);
const CASES: Record<string, ChartInput> = {
  zones: whole(ZONES),
  'one masked among 7': whole([...ZONES.slice(0, 5), masked('Z9'), ZONES[6] as DataPoint]),
  'one missing, and Autres': whole([...groups(51, 45, null, 20), others(80)]),
  'all zero': whole(groups(0, 0, 0), { total: 0 }, 0),
  'one group': whole(groups(12), { total: 12 }),
  negative: whole(groups(12, 4, -3, -20), { total: -7 }, -5),
  'all negative': whole(groups(-3, -20), { total: -23 }, -5),
  huge: whole(groups(1e15, 4e14, 3), { total: 1.4e15 }, 6e14),
  'long names': whole(
    ['nord', 'sud', 'est'].map((end, i) => ({ key: end, label: `${LONG} ${end}`, value: 30 - i })),
    { name: LONG, unit: LONG },
  ),
  percent: whole(groups(8.1, 5.25, 0.4), { unit: '%', additivity: 'ratio', decimals: 1, total: 5.2 }, 6),
};
// Read by the names of the cases, and by nothing else.
function common(kind: Kind) {
  for (const [name, input] of Object.entries(CASES))
    for (const [width, height] of FRAMES)
      for (const body of [7, 10, 12]) {
        const what = `${kind}, ${name}, ${width} × ${height}, ${body} pt`;
        const drawing = draw(kind, input, width, height, body);
        check(drawing, width, height, what);
        expect(draw(kind, input, width, height, body), what).toEqual(drawing);
        if (body === 10) expect(smallest(drawing), what).toBeGreaterThan(6.99);
        if (name !== 'long names' && name !== 'huge') expect(said(drawing), what).not.toContain('Cadre');
        if (width > 60) expect(said(drawing), what).not.toContain('Cadre');
      }
}
test.each(KINDS)('%s: nothing cut, on another, outside or too small', common);
test.each(KINDS)('%s: a frame too small says so', (kind) => {
  expect(said(draw(kind, CASES.zones as ChartInput, 20, 10))).toBe('Cadre trop petit pour ce graphique');
});
test.each(KINDS)('%s: what is hidden changes nothing', (kind) => {
  const input = (total: number) => whole([...ZONES.slice(0, 6), masked('Z9')], { total });
  const [one, two] = [input(234 + 5), input(234 + 90)];
  if (kind !== 'bullet') {
    expect(draw(kind, one)).toEqual(draw(kind, two));
    expect(describeChart(kind, one)).toEqual(describeChart(kind, two));
    expect(textsOf(draw(kind, one))).toContain('Donnée protégée');
    expect(describeChart(kind, one)).toContain('1 valeur protégée');
  }
  const hidden = whole(ZONES, { total: null, totalMasked: true });
  expect(said(draw(kind, hidden))).toBe('Donnée protégée');
});
test.each(ROWS)('%s: a masked row is hatched on the whole width of the marks', (kind) => {
  const input = whole([...groups(50, 10), masked('G9')]);
  const drawing = draw(kind, input);
  // Drawn at the largest size that is tried.
  const plot = shapeOf(kind)?.draw(input)(penOf(90, 60, 9))?.plot;
  const d = String(
    nodesOf(drawing, 'path').find(({ attributes: a }) => a['stroke-width'] === 0.15 && !a.d?.includes('H'))
      ?.attributes.d,
  );
  const xs = [...d.matchAll(/[ML](-?[\d.]+),/g)].map(([, x]) => Number(x));
  expect(Math.min(...xs)).toBeCloseTo(plot?.x ?? -1, 1);
  expect(Math.max(...xs)).toBeCloseTo((plot?.x ?? 0) + (plot?.width ?? 0), 1);
});
const penOf = (width: number, height: number, size: number) => createPen(contextOf(width, height), size);

test.each(FRAMES)('lengths in proportion, from zero, at %d × %d mm', (width, height) => {
  const values = [51, 45, 37, 37, 35, 29, 6];
  const proportional = (lengths: number[], wanted: number[]) => {
    expect(lengths).toHaveLength(wanted.length);
    lengths.forEach((length, i) => {
      expect(length / (lengths[0] as number) / ((wanted[i] as number) / (wanted[0] as number))).toBeCloseTo(
        1,
        2,
      );
    });
  };
  const input = whole(ZONES);
  for (const kind of ['lollipop', 'dumbbell'] as const) {
    const drawing = draw(kind, input, width, height);
    const zero = zeroOf(drawing);
    proportional(
      circles(drawing).map(({ cx = 0 }) => cx - zero),
      values,
    );
  }
  const drawing = draw('dumbbell', input, width, height);
  proportional(
    circles(drawing, true).map(({ cx = 0 }) => cx - zeroOf(drawing)),
    values,
  );
  for (const kind of ['ranking', 'reference-bar'] as const) {
    const bars = nodesOf(draw(kind, input, width, height), 'rect').map(({ attributes: a }) => a);
    proportional(
      bars.map((a) => a.width ?? 0),
      values,
    );
    expect(new Set(bars.map(({ x }) => x)).size).toBe(1);
  }
});
// The vertical line of zero.
const zeroOf = (drawing: SvgNode) =>
  Number(
    nodesOf(drawing, 'path')
      .map(({ attributes: a }) => /^M([\d.]+),[\d.]+V[\d.]+$/.exec(a.d ?? '')?.[1])
      .find(Boolean),
  );
test('negative values are on the other side of zero, inside the frame', () => {
  const drawing = draw('lollipop', whole(groups(12, 4, -3, -20)));
  const zero = zeroOf(drawing);
  const signs = circles(drawing).map(({ cx = 0 }) => Math.sign(cx - zero));
  expect(signs).toEqual([1, 1, -1, -1]);
});

test('dumbbell: the old one is hollow, and two values as different as their distance', () => {
  const input = inputOf(
    resultOf({ compare: 'previous-year', points: groups(40, 20).map((p) => ({ ...p, previous: 30 })) }),
  );
  const drawing = draw('dumbbell', input);
  expect(textsOf(drawing)).toEqual(
    expect.arrayContaining(['Période affichée', 'Année précédente', '40', '20', '30']),
  );
  const [now, before] = [circles(drawing), circles(drawing, true)];
  expect(before.map(({ cx }) => cx)).toEqual([before[0]?.cx, before[0]?.cx]);
  expect(Math.sign((now[0]?.cx ?? 0) - (before[0]?.cx ?? 0))).toBe(1);
  expect(Math.sign((now[1]?.cx ?? 0) - (before[1]?.cx ?? 0))).toBe(-1);
  // Equal, they still both show.
  const equal = draw(
    'dumbbell',
    inputOf(
      resultOf({ compare: 'previous-year', points: [{ key: 'A', label: 'A', value: 5, previous: 5 }] }),
    ),
  );
  expect(circles(equal)[0]?.r).toBeLessThan((circles(equal, true)[0]?.r ?? 0) - 0.1);
});
test('dumbbell: a second indicator, found by the keys of the groups', () => {
  const second = resultOf({
    name: 'Diagnostics',
    points: [...groups(8, 9)].reverse().map((point) => ({ ...point })),
  });
  const input = inputOf(resultOf({ points: groups(40, 20, 7) }), { others: [second] });
  const texts = textsOf(draw('dumbbell', input));
  expect(texts).toEqual(expect.arrayContaining(['Réparations', 'Diagnostics', 'Non disponible']));
  expect(describeChart('dumbbell', input)).toBe(
    'Graphique en haltères. Réparations par zone, année 2024. Réparations, puis Diagnostics : Zone 0, 40 et 8 ; Zone 1, 20 et 9 ; Zone 2, 7 et valeur non disponible.',
  );
  const hidden = { ...second, points: [masked('G0'), ...groups(1, 9).slice(1)] };
  const part = inputOf(resultOf({ points: groups(40, 20) }), { others: [hidden] });
  expect(textsOf(draw('dumbbell', part))).toContain('Donnée protégée');
  expect(describeChart('dumbbell', part)).toContain('Zone 0, 40 et donnée protégée');
});
test('dumbbell: a comparison that is protected is not said to be missing', () => {
  const points = groups(40, 20).map((point, i) =>
    i === 0 ? { ...point, previousMasked: true as const } : { ...point, previous: 12 },
  );
  const input = inputOf(resultOf({ compare: 'previous-period', points }));
  const texts = textsOf(draw('dumbbell', input));
  expect(texts).toContain('Donnée protégée');
  expect(texts).not.toContain('Non disponible');
  // Its other value stays.
  expect(texts).toContain('40');
});

test('ranking: numbers for those that have a rank, ties included', () => {
  const points = [...ZONES, masked('Z9'), others(80)];
  const drawing = draw('ranking', whole(points), 90, 80);
  const numbers = textsOf(drawing).filter((text) => /^\d$/.test(text) && text !== '6');
  expect(numbers).toEqual(['1', '2', '3', '3', '5']);
  // The "6" of Amber, then the value of "Non renseigné".
  expect(textsOf(drawing).filter((text) => text === '6')).toHaveLength(2);
  expect(describeChart('ranking', whole(points))).toBe(
    'Classement. Réparations par zone, année 2024. 1er : Indigo, 51 ; 2e : Cobalt, 45 ; 3e à égalité : Émeraude, 37 ; 3e à égalité : Ochre, 37 ; 5e : Slate, 35 ; 6e : Amber, 29. Non renseigné : 6. Autres : 80. 1 valeur protégée.',
  );
});
test('ranking: sorted, whatever the order of the groups', () => {
  const drawing = draw('ranking', inputOf(resultOf({ points: groups(3, 9, 5) })));
  expect(textsOf(drawing).filter((text) => text.startsWith('Zone'))).toEqual(['Zone 1', 'Zone 2', 'Zone 0']);
});
test('ranking: a pictogram in each row, at its size', () => {
  const nodes: SvgNode[] = [{ tag: 'path', attributes: { d: 'M2 2L22 22' }, children: [] }];
  const drawing = draw('ranking', inputOf(resultOf(), { icon: { id: 'wrench', size: 24, nodes } }));
  const icons = nodesOf(drawing, 'g');
  expect(icons).toHaveLength(6);
  expect(icons[0]?.attributes.transform).toMatch(/^translate\([\d.]+ [\d.]+\) scale\([\d.]+\)$/);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
});

test('reference: a line with its name and its value, and no value under it', () => {
  const input = inputOf(resultOf({ additivity: 'ratio' }), { reference: alone(40, { additivity: 'ratio' }) });
  const drawing = draw('reference-bar', input);
  expect(textsOf(drawing)).toContain('Ensemble : 40');
  // The name of the indicator says nothing about the reference.
  const unnamed = draw('reference-bar', { ...input, reference: alone(40, { name: 'Réparations' }) });
  expect(textsOf(unnamed)).toContain('Référence : 40');
  expect(describeChart('reference-bar', input)).toBe(
    'Barres avec référence. Réparations par zone, année 2024. Ensemble : 40. Au-dessus : Indigo, 51 ; Cobalt, 45. En dessous : Émeraude, 37 ; Ochre, 37 ; Slate, 35 ; Amber, 29. Non renseigné : 6.',
  );
});
test('bullet: a bar, a mark and three bands', () => {
  const input = inputOf(resultOf(), { options: target(300) });
  const drawing = draw('bullet', input);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['240', 'Objectif annuel : 300']));
  const [dark, middle, light, bar] = nodesOf(drawing, 'rect').map(({ attributes: a }) => a);
  const end = (a: typeof dark) => (a?.x ?? 0) + (a?.width ?? 0);
  expect(end(dark) * 2).toBeCloseTo(end(middle), 1);
  expect(end(light)).toBeCloseTo(90, 1);
  expect((bar?.width ?? 0) / end(middle)).toBeCloseTo(240 / 300, 2);
  expect(describeChart('bullet', input)).toBe(
    'Barre avec objectif. Réparations par zone, année 2024. Réparations : 240. Objectif annuel : 300.',
  );
  // Without a target, the reference.
  expect(textsOf(draw('bullet', whole(ZONES, {}, 400)))).toContain('Ensemble : 400');
});

test.each<[string, Kind, ChartInput, string[]]>([
  ['nothing to compare', 'dumbbell', inputOf(resultOf()), ['needs-two-measures']],
  [
    'another unit',
    'dumbbell',
    inputOf(resultOf(), { others: [resultOf({ unit: '%' })] }),
    ['needs-two-measures'],
  ],
  ['a second one', 'dumbbell', inputOf(resultOf(), { others: [resultOf()] }), []],
  [
    'groups in common, none',
    'dumbbell',
    inputOf(resultOf(), { others: [resultOf({ points: groups(1, 2) })] }),
    ['needs-two-measures'],
  ],
  ['no reference', 'reference-bar', inputOf(resultOf()), ['needs-reference']],
  ['an empty one', 'reference-bar', inputOf(resultOf(), { reference: alone(null) }), ['needs-reference']],
  [
    'another unit',
    'reference-bar',
    inputOf(resultOf(), { reference: alone(4, { unit: '%' }) }),
    ['needs-reference'],
  ],
  [
    'a protected one',
    'reference-bar',
    inputOf(resultOf(), { reference: alone(null, { totalMasked: true }) }),
    ['masked-values'],
  ],
  ['a target only', 'reference-bar', inputOf(resultOf(), { options: target(4) }), ['needs-reference']],
  ['a target only', 'bullet', inputOf(resultOf(), { options: target(4) }), []],
  ['nothing', 'bullet', inputOf(resultOf()), ['needs-reference']],
  ['no total', 'bullet', inputOf(resultOf({ total: null }), { options: target(4) }), ['no-data']],
  ['anything', 'lollipop', inputOf(byMonth([1, 2])), []],
  ['anything', 'ranking', inputOf(resultOf({ points: groups(1) })), []],
])('problems: %s for %s', (_, kind, input, problems) => {
  expect(chartProblems(kind, input)).toEqual(problems);
});
test('advice', () => {
  const score = (kind: Kind, input: ChartInput) => shapeOf(kind)?.score(input);
  const of = (count: number, more: DataPoint[] = []) =>
    whole([...groups(...Array.from({ length: count }, (_, i) => 100 - i)), ...more]);
  expect(score('lollipop', of(5))).toBe(0.7);
  expect(score('lollipop', of(4))).toBeLessThan(0.7);
  expect(score('lollipop', of(9))).toBeCloseTo(0.4);
  expect(score('lollipop', of(9, [others(3)]))).toBe(0.7);
  expect(score('ranking', of(3))).toBe(0.8);
  expect(score('ranking', of(2))).toBeLessThan(0.8);
  expect(score('dumbbell', of(4))).toBe(0.75);
  expect(score('reference-bar', of(4))).toBeLessThan(0.5);
  expect(score('lollipop', inputOf(byMonth([1, 2, 3, 4, 5, 6])))).toBe(0);
  const mean = whole(ZONES, { additivity: 'ratio' });
  expect(score('reference-bar', mean)).toBe(0.95);
  expect(adviseCharts('who-leads', mean)).toEqual(['bar', 'ranking', 'lollipop']);
  expect(adviseCharts('against', { ...mean, others: [] })).toEqual([
    'grouped-bar',
    'reference-bar',
    'dumbbell',
  ]);
  expect(adviseCharts('how-much', mean)).toEqual(['bullet']);
});
test('where the marks are, for the annotations', () => {
  for (const kind of ROWS) {
    const drawn = shapeOf(kind)?.draw(whole(groups(50, 10)))(penOf(90, 60, 9));
    expect(drawn?.along).toBe('x');
    expect(drawn?.anchors?.get('G0')?.x).toBeCloseTo(drawn?.valueAt?.(50) ?? 0);
    const { x = 0, width = 0 } = drawn?.plot ?? {};
    expect(drawn?.valueAt?.(0)).toBeGreaterThanOrEqual(x);
    expect(drawn?.valueAt?.(50)).toBeLessThanOrEqual(x + width + 0.001);
  }
});

const themes = SKINS.flatMap((skin) =>
  [undefined, ...HARD_CHARTERS].map((charter) => themeOf(`${skin.id}@1`, SKINS, charter)),
).filter((theme) => theme !== null);
test('one group highlighted: its colour, and bold letters for those who do not see it', () => {
  const options = { ...neutralOptions(), highlight: 'Z03' };
  for (const kind of ROWS) {
    const drawing = draw(kind, { ...whole(ZONES), options });
    const bold = nodesOf(drawing, 'text').filter(({ attributes: a }) => a['font-weight'] === 700);
    expect(
      bold.map(({ children }) => children[0]),
      kind,
    ).toContain('Émeraude');
    expect(
      bold.map(({ children }) => children[0]),
      kind,
    ).not.toContain('Cobalt');
    const fills = [...nodesOf(drawing, 'rect'), ...nodesOf(drawing, 'circle')].map(
      ({ attributes: a }) => a.fill,
    );
    expect(fills, kind).toContain('#b4470f');
  }
  // A key that is not there: nothing is put aside.
  const none = { ...neutralOptions(), highlight: 'gone' };
  expect(draw('lollipop', { ...whole(ZONES), options: none })).toEqual(draw('lollipop', whole(ZONES)));
});
test('what is drawn stands out in every skin, with any charter', () => {
  expect(themes.length).toBeGreaterThan(50);
  const icon = { id: 'dot', size: 24, nodes: [] };
  const inputs = [null, 'Z03'].map((highlight) => ({
    ...whole(ZONES),
    icon,
    options: { ...target(300), highlight },
  }));
  for (const theme of themes)
    for (const kind of KINDS)
      for (const input of inputs) {
        const drawing = renderChart(kind, input, { ...contextOf(90, 60), theme });
        const marks = [...nodesOf(drawing, 'circle'), ...nodesOf(drawing, 'rect'), ...nodesOf(drawing, 'g')];
        // The bands of the bullet are a background, whose edge stands out.
        const bands = kind === 'bullet' ? marks.splice(0, 3) : [];
        for (const { attributes: a } of marks) {
          const color = a.stroke ?? a.fill ?? '';
          for (const ground of [theme.colors.background, theme.colors.surface])
            expect(contrastRatio(color, ground), `${kind} ${color}`).toBeGreaterThanOrEqual(3);
        }
        for (const { attributes: a } of nodesOf(drawing, 'text'))
          expect(contrastRatio(a.fill ?? theme.colors.text, theme.colors.surface)).toBeGreaterThanOrEqual(
            4.5,
          );
        expect(bands).toHaveLength(kind === 'bullet' ? 3 : 0);
      }
});
