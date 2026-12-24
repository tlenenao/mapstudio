import { expect, test } from 'vitest';
import {
  type ChartKind,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  neutralOptions,
  type SvgNode,
  svgNodeSchema,
  withinLimits,
} from '../../schema/index.ts';
import { adviseCharts, chartProblems, describeChart, inputOf, prepareCharts, renderChart } from '../index.ts';
import type { ChartInput, ZoneShapes } from '../shape.ts';
import { contextOf, faults, masked, nodesOf, pathPoints, read, resultOf, textsOf } from '../testing/index.ts';
import { codeOf, NAMES, shapesOf, square, TERRITORY } from '../testing/zones.ts';

await prepareCharts(['schematic-map', 'locator-map']);
const { series, colors, palettes, neutrals } = DEFAULT_THEME;
const point = (index: number, value: number | null): DataPoint => ({
  ...{ key: codeOf(index), label: NAMES[index] as string, value },
});
const VALUES = [12, 45, 37, 51, 28, 35, 22, 64, 18, 41, 30, 57];
const POINTS = VALUES.map((value, i) => point(i, value));
const COUNT = resultOf({ points: POINTS, total: 440 });
const RATE = resultOf({ points: POINTS, total: 38, unit: '%', additivity: 'ratio' });
const input = (result: DataResult, more: Partial<ChartInput> = {}, options = {}) =>
  inputOf(result, { shapes: TERRITORY, ...more, options: { ...neutralOptions(), ...options } });
const draw = (given: ChartInput, width = 120, height = 90, kind: ChartKind = 'schematic-map') =>
  renderChart(kind, given, contextOf(width, height));
const words = (node: SvgNode) => textsOf(node).join(' | ');
// The zones: closed paths that are filled. Swatches are rectangles.
const zonesOf = (node: SvgNode) =>
  nodesOf(node, 'path').filter(({ attributes: { d, fill } }) => fill !== 'none' && d?.endsWith('Z'));
const fills = (node: SvgNode) => zonesOf(node).map(({ attributes }) => attributes.fill);
const box = (nodes: readonly SvgNode[]) => {
  const points = nodes.flatMap(({ attributes }) => pathPoints(attributes.d ?? ''));
  const [x, y] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [left, right, top, bottom] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
  return { left, right, top, bottom, width: right - left, height: bottom - top };
};
const one = (...zones: Parameters<typeof shapesOf>) => {
  const points = zones.map(([key], i): DataPoint => ({ key, label: key, value: 10 + i }));
  return input({ ...RATE, points }, { shapes: shapesOf(...zones) });
};

test('keeps the proportions, and turns y over', () => {
  const drawing = draw(one(['A', square(5000, 100, 100, 50)], ['B', square(5000, 150, 100, 5)]), 80, 80);
  const [low, high] = zonesOf(drawing) as [SvgNode, SvgNode];
  expect(box([low]).width / box([low]).height).toBeCloseTo(2, 2);
  expect(box([high]).bottom).toBeCloseTo(box([low]).top, 2);
});
test('a hole is empty whatever the direction of the rings, and a zone in two parts is one path', () => {
  const hole = square(40, 40, 20);
  const signs = [hole, hole.toReversed()].map((inner) => {
    const paths = zonesOf(draw(one(['A', square(0, 0, 100), inner, square(120, 0, 10)])));
    expect(paths).toHaveLength(1);
    const rings = (paths[0]?.attributes.d ?? '').split('Z').filter(Boolean).map(pathPoints);
    expect(rings).toHaveLength(3);
    return rings.map((ring) =>
      Math.sign(
        ring.reduce((sum, [x, y], i) => {
          const [nx, ny] = ring[(i + 1) % ring.length] as [number, number];
          return sum + x * ny - nx * y;
        }, 0),
      ),
    );
  });
  // By the nonzero rule, the only one a drawing has, opposite directions make a hole.
  for (const [_outline, a, b] of signs) expect([a, b].sort()).toEqual([-1, 1].sort());
  for (const [outline, ...others] of signs) expect(others).toContain(-(outline as number));
});
test('an island that is tiny on the page is still drawn', () => {
  const drawing = draw(one(['A', square(0, 0, 100_000)], ['B', square(110_000, 0, 20)]));
  expect(zonesOf(drawing)).toHaveLength(2);
});
test('a rate has flat colours, a count has circles whose area follows the value', () => {
  expect(new Set(fills(draw(input(RATE))))).toEqual(new Set(palettes.sequential));
  expect(nodesOf(draw(input(RATE)), 'circle')).toEqual([]);
  const drawing = draw(input(COUNT));
  expect(new Set(fills(drawing))).toEqual(new Set([neutrals[1]]));
  const radii = nodesOf(drawing, 'circle')
    .filter(({ attributes: { fill } }) => fill === series[0])
    .map(({ attributes: { r } }) => r as number);
  expect(radii).toHaveLength(12);
  expect(((radii[0] as number) / (radii[1] as number)) ** 2).toBeCloseTo(64 / 57, 2);
  expect(((radii[0] as number) / (radii[11] as number)) ** 2).toBeCloseTo(64 / 12, 1);
});
test('circles stay in the frame, and a zero has none, which is said', () => {
  const points = [point(0, 500), point(3, 400), point(8, 300), point(11, 0), point(1, -100)];
  for (const [width, height] of [
    [60, 60],
    [180, 120],
  ] as const) {
    const drawing = draw(input({ ...COUNT, points }), width, height);
    for (const {
      attributes: { cx = 0, cy = 0, r = 0 },
    } of nodesOf(drawing, 'g').flatMap((g) => nodesOf(g, 'circle')))
      expect(cx - r >= 0 && cy - r >= 0 && cx + r <= width && cy + r <= height).toBe(true);
    expect(words(drawing)).toMatch(/Sans cercle : 0/);
    expect(words(drawing)).toMatch(/Valeur négative/);
  }
  const zeros = draw(input({ ...COUNT, points: [point(0, 0), point(1, 0)] }));
  expect(words(zeros)).toMatch(/Sans cercle : 0/);
  expect(nodesOf(zeros, 'circle')).toEqual([]);
});
test('equal values are one class', () => {
  const drawing = draw(input({ ...RATE, points: VALUES.map((_, i) => point(i, 42)) }));
  expect(new Set(fills(drawing)).size).toBe(1);
  expect(words(drawing)).toContain('42\u202f%');
});
test('around zero or the reference, the colours part in two', () => {
  const below = new Set(palettes.diverging.slice(0, 3));
  const above = new Set(palettes.diverging.slice(4));
  const check = (given: ChartInput, pivot: number) => {
    const drawing = draw(given);
    given.result.points.forEach(({ value }, i) => {
      const fill = fills(drawing)[i];
      if (value === pivot) expect(fill).toBe(palettes.diverging[3]);
      else expect(((value as number) < pivot ? below : above).has(fill as string)).toBe(true);
    });
    return words(drawing);
  };
  const signed = { ...RATE, points: VALUES.map((value, i) => point(i, value - 35)) };
  expect(check(input(signed), 0)).not.toContain('Référence');
  const reference = { ...RATE, total: 40 };
  expect(check(input(RATE, { reference }), 40)).toContain('Référence : 40\u202f%');
  // A count against the count of a larger territory would say nothing.
  expect(words(draw(input(COUNT, { reference })))).not.toContain('Référence');
  // Protected: as if there were none.
  const hidden = { ...reference, total: null, totalMasked: true } as const;
  expect(draw(input(RATE, { reference: hidden }))).toEqual(draw(input(RATE)));
});
test('a masked zone is hatched, one without data is crossed, and both are named', () => {
  for (const result of [RATE, COUNT]) {
    const points = [masked('Z01'), point(1, null), ...POINTS.slice(2)];
    const drawing = draw(input({ ...result, points }));
    expect(words(drawing)).toContain('Donnée protégée');
    expect(words(drawing)).toContain('Non disponible');
    expect(fills(drawing).filter((fill) => fill === neutrals[0])).toHaveLength(2);
    const strokes = nodesOf(drawing, 'path').filter(({ attributes: a }) => a.stroke === colors.muted);
    // In the map and in the legend, for each of the two.
    expect(strokes).toHaveLength(4);
    expect(draw(input(result)).children).not.toEqual(drawing.children);
    expect(words(draw(input(result)))).not.toMatch(/protégée|Non disponible/);
  }
});
test('nothing depends on what is masked: neither the classes, nor the scale, nor the text', () => {
  for (const result of [RATE, COUNT]) {
    // The data tell nothing but the key, wherever the point comes in the list.
    const rest = POINTS.slice(1);
    const orders = [
      [masked('Z01'), ...rest],
      [...rest, masked('Z01')],
      [...rest.slice(0, 5), masked('Z01'), ...rest.slice(5)],
    ];
    const drawn = orders.map((points) => input({ ...result, points }));
    expect(new Set(drawn.map((given) => JSON.stringify(draw(given)))).size).toBe(1);
    expect(new Set(drawn.map((given) => describeChart('schematic-map', given))).size).toBe(1);
    // The same colours and the same circles as if the zone were not there.
    const without = draw(input({ ...result, points: rest }));
    const [a, b] = [draw(drawn[0] as ChartInput), without].map((node) => ({
      circles: nodesOf(node, 'g').flatMap((g) => nodesOf(g, 'circle')).length,
      fills: fills(node).filter((fill) => fill !== neutrals[0] && fill !== colors.background),
    }));
    expect(a).toEqual(b);
    const said = describeChart('schematic-map', drawn[0] as ChartInput);
    expect(said).toContain('1 valeur protégée');
    // The total minus the others would give it away.
    expect(said).not.toMatch(/Total|Ensemble/);
  }
});
test('what has no contour is counted, and a contour without data is not available', () => {
  const points = [
    ...POINTS.slice(0, 10),
    { key: 'Z99', label: 'Ailleurs', value: 4 },
    { key: '__none__', label: 'Non renseigné', value: 2 },
  ];
  const drawing = draw(input({ ...RATE, points }));
  expect(words(drawing)).toContain('2 valeurs hors de la carte');
  expect(words(drawing)).toContain('Non disponible');
  const said = describeChart('schematic-map', input({ ...RATE, points }));
  expect(said).toContain('2 valeurs hors de la carte');
  expect(said).toContain('2 zones non disponibles');
  // Their data may be there, among the others.
  const others = [...POINTS.slice(0, 10), { key: '__others__', label: 'Autres', value: 9 }];
  expect(words(draw(input({ ...COUNT, points: others })))).toContain('Non disponible ou dans « Autres »');
});
test('without contours, or without any that suits the data, it says so', () => {
  const shapes: (ZoneShapes | null)[] = [
    null,
    { zoning: 'areas', zones: [] },
    shapesOf([
      'Z01',
      [
        [0, 0],
        [1, 1],
      ],
    ]),
    shapesOf([
      'Z01',
      [
        [0, 0],
        [Number.NaN, 1],
        [2, 2],
      ],
    ]),
    shapesOf([
      'Z01',
      [
        [0, 0],
        [0, 1],
        [0, 2],
      ],
    ]),
    shapesOf(['X', square(0, 0, 10)]),
  ];
  for (const one of shapes) {
    expect(chartProblems('schematic-map', input(RATE, { shapes: one }))).toEqual(['needs-zones']);
    expect(words(draw(input(RATE, { shapes: one })))).toMatch(/Il faut le contour/);
  }
  expect(chartProblems('locator-map', input(RATE, { shapes: null }))).toEqual(['needs-zones']);
  expect(chartProblems('schematic-map', input(RATE))).toEqual([]);
});
test('a name never leaves its zone, except that of the zone put forward, always written', () => {
  const drawing = draw(input(RATE, {}, { highlight: 'Z07' }), 180, 120);
  expect(textsOf(drawing)).toContain('Corail');
  expect(textsOf(drawing).filter((text) => NAMES.includes(text)).length).toBeGreaterThan(6);
  expect(nodesOf(drawing, 'path').some(({ attributes }) => attributes.stroke === colors.accent)).toBe(true);
  const small = shapesOf(['A', square(0, 0, 1000)], ['B', square(1000, 400, 20)]);
  const points = [
    { key: 'A', label: 'A', value: 1 },
    { key: 'B', label: 'B', value: 2 },
  ];
  const names = (highlight: string | null) =>
    textsOf(draw(input({ ...RATE, points }, { shapes: small }, { highlight }))).filter((text) =>
      /^Zone /.test(text),
    );
  expect(names(null)).toEqual(['Zone A']);
  expect(names('B')).toContain('Zone B');
});
test('the locator shows where the entity is, and no data', () => {
  const given = input(RATE, {}, { highlight: 'Z08' });
  const drawing = draw(given, 90, 60, 'locator-map');
  expect(fills(drawing).filter((fill) => fill === colors.accent)).toHaveLength(1);
  expect(textsOf(drawing)).toEqual(['Garance', 'Carte schématique']);
  expect(describeChart('locator-map', given)).toContain('Garance, parmi 12 zones.');
  const other = resultOf({ points: [], total: null, totalMasked: true });
  expect(draw({ ...given, result: other }, 90, 60, 'locator-map')).toEqual(drawing);
  // Without a choice, the only entity of the data.
  expect(draw(input({ ...RATE, points: [point(7, 3)] }), 90, 60, 'locator-map')).toEqual(drawing);
  expect(chartProblems('locator-map', input(RATE))).toEqual(['needs-entity']);
  expect(chartProblems('locator-map', input(RATE, {}, { highlight: 'Z99' }))).toEqual(['needs-entity']);
});
const quarters = (result: DataResult, count = 4): DataResult => ({
  ...result,
  split: { kind: 'time', unit: 'quarter' },
  series: Array.from({ length: count }, (_, s) => ({
    key: `202${Math.floor(s / 4)}-Q${(s % 4) + 1}`,
    label: `202${Math.floor(s / 4)}-Q${(s % 4) + 1}`,
    points: VALUES.map((value, i) => (s === 1 && i === 2 ? masked(codeOf(i)) : point(i, value + 10 * s))),
  })),
});
test('one map for each period, with the same classes and one legend', () => {
  const given = input(quarters(RATE), {}, { multiples: true });
  const drawing = draw(given, 180, 120);
  expect(zonesOf(drawing)).toHaveLength(48);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['1er trim. 2020', '4e trim. 2020']));
  expect(textsOf(drawing).filter((text) => text === 'Donnée protégée')).toHaveLength(1);
  expect(textsOf(drawing).filter((text) => text === 'Carte schématique')).toHaveLength(1);
  // The same value has the same colour in every map: 45 is in the first, 35 + 10 in the second, where a masked
  // zone comes last.
  expect(fills(drawing)[1]).toBe(fills(drawing)[12 + 4]);
  const said = describeChart('schematic-map', given);
  expect(said).toMatch(/4 cartes/);
  expect(said).toMatch(/Maximum affiché : Garance, 4e trim\. 2020, 94/);
  // Without a second grouping, the only map.
  expect(draw(input(RATE, {}, { multiples: true }))).toEqual(draw(input(RATE)));
});
test('the forms of « where », flat colours first', () => {
  expect(adviseCharts('where', input(RATE, {}, { highlight: 'Z01' }))).toEqual([
    'schematic-map',
    'locator-map',
  ]);
  expect(adviseCharts('where', input(RATE, { shapes: null }))).toEqual([]);
});

const SMALL = resultOf({
  points: [masked('Z01'), point(1, null), ...POINTS.slice(2, 10), { key: 'Q', label: '', value: 3 }],
  unit: 'réparations',
});
const CASES: [string, ChartInput][] = [
  ['rate', input(RATE, {}, { highlight: 'Z02' })],
  ['count', input(COUNT, {}, { highlight: 'Z01' })],
  ['small count', input(SMALL)],
  ['small rate', input({ ...SMALL, additivity: 'none' })],
  ['signed', input({ ...RATE, points: VALUES.map((value, i) => point(i, value - 35)) })],
  ['reference', input(RATE, { reference: { ...RATE, total: 38.4 } })],
  ['huge', input({ ...RATE, decimals: 6, points: VALUES.map((value, i) => point(i, (value - 30) * 1e298)) })],
  ['huge count', input({ ...COUNT, points: VALUES.map((value, i) => point(i, value * 1e298)) })],
  ['tiny', input({ ...RATE, decimals: 3, points: VALUES.map((value, i) => point(i, value / 1e9)) })],
  ['multiples', input(quarters(RATE), {}, { multiples: true })],
  ['multiples of counts', input(quarters(COUNT, 3), {}, { multiples: true })],
];
test.each(CASES)('no fault: %s', (name, given) => {
  for (const [width, height] of [
    [60, 60],
    [90, 60],
    [180, 120],
    [30, 20],
    [40, 150],
    [180, 40],
  ] as const) {
    const drawing = draw(given, width, height);
    expect(faults(drawing, width, height), `${width} × ${height}`).toEqual([]);
    expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
    expect(withinLimits([drawing, describeChart('schematic-map', given)])).toBe(true);
    if (Math.min(width, height) >= 60 && !name.startsWith('multiples'))
      expect(zonesOf(drawing)).toHaveLength(12);
    expect(draw(given, width, height)).toEqual(drawing);
  }
});
test('hostile names and contours do not break it', () => {
  const zones = ['', 'x'.repeat(9000), '\u202eenvers', '<b>&"', 'a\u0000b'].map((name, i) => ({
    code: codeOf(i),
    name,
    rings: [square(100 * i, 0, 100), [], [[1e300, 1e300] as const, [0, 1] as const, [5, -1e300] as const]],
  }));
  const given = input(RATE, { shapes: { zoning: 'areas', zones } }, { highlight: 'Z02' });
  const drawing = draw(given);
  expect(faults(drawing, 120, 90)).toEqual([]);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  expect(zonesOf(drawing)).toHaveLength(5);
  expect(describeChart('schematic-map', given).length).toBeLessThan(2000);
});

test('many detailed zones stay light and quick', () => {
  const zones = Array.from({ length: 1200 }, (_, i) => {
    const [x, y] = [100 * (i % 40), 100 * Math.floor(i / 40)];
    const ring = Array.from({ length: 60 }, (_, n) => {
      const at = (2 * Math.PI * n) / 60;
      return [x + 48 * Math.cos(at), y + 48 * Math.sin(at)] as const;
    });
    return { code: `C${i}`, name: `Zone ${i}`, rings: [[...ring, ring[0] as (typeof ring)[number]]] };
  });
  const points = zones.slice(0, 1000).map(({ code, name }, i) => ({ key: code, label: name, value: i }));
  const given = input({ ...RATE, points }, { shapes: { zoning: 'areas', zones } });
  const start = performance.now();
  const drawing = draw(given, 180, 120);
  const time = performance.now() - start;
  // The aim is 100 ms. A busy machine must not fail the test.
  expect(time).toBeLessThan(1000);
  expect(zonesOf(drawing)).toHaveLength(1200);
  expect(read(drawing).values).toBeLessThan(10_000);
  expect(withinLimits(drawing)).toBe(true);
  // One series per year would no longer fit in a document.
  const series = Array.from({ length: 12 }, (_, s) => ({ key: `${2010 + s}`, label: `${2010 + s}`, points }));
  const many = input(
    { ...RATE, points, series },
    { shapes: { zoning: 'areas', zones } },
    { multiples: true },
  );
  expect(chartProblems('schematic-map', many)).toEqual(['too-many-points']);
});
test('a contour of a hundred thousand points is thinned until it is accepted', () => {
  const count = 100_000;
  const ring = Array.from({ length: count }, (_, i) => {
    const at = (2 * Math.PI * i) / count;
    const r = 1000 + (i % 2) * 400;
    return [r * Math.cos(at), r * Math.sin(at)] as const;
  });
  const drawing = draw(one(['A', ring]), 400, 400);
  const d = zonesOf(drawing)[0]?.attributes.d ?? '';
  expect(d.length).toBeLessThanOrEqual(200_000);
  expect(d.length).toBeGreaterThan(20_000);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  const shapes = shapesOf(['A', ring], ['B', square(2000, 0, 500)]);
  const points = [masked('A'), { key: 'B', label: 'B', value: 1 }];
  const hidden = draw(input({ ...RATE, points }, { shapes }), 400, 400);
  expect(svgNodeSchema.safeParse(hidden).success).toBe(true);
  expect(nodesOf(hidden, 'path').filter(({ attributes: a }) => a.stroke === colors.muted)).toHaveLength(2);
});
