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
import {
  contextOf,
  faults,
  masked,
  nodesOf,
  pathPoints,
  read,
  resultOf,
  type TextBox,
  textsOf,
} from '../testing/index.ts';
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
// Those of the map: those of the legend have no fill.
const circlesOf = (node: SvgNode) =>
  nodesOf(node, 'g')
    .flatMap((g) => (g.attributes.transform ? [] : nodesOf(g, 'circle')))
    .map(({ attributes }) => attributes);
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
// What is left to see of a zone: the smaller side of its box, without the half of its line that covers it.
const TINY = shapesOf(['A', square(0, 0, 100_000)], ['B', square(30_000, 30_000, 20)]);
const seen = (drawing: SvgNode, fill: string) => {
  const group = nodesOf(drawing, 'g').find((g) => zonesOf(g).some((zone) => zone.attributes.fill === fill));
  const zone = zonesOf(group as SvgNode).find(({ attributes }) => attributes.fill === fill) as SvgNode;
  const { width, height } = box([zone]);
  return Math.min(width, height) - (group?.attributes.stroke ? (group.attributes['stroke-width'] ?? 1) : 0);
};
test('a zone that is tiny on the page is a dot that can be seen, whatever is around it', () => {
  const points: DataPoint[] = [
    { key: 'A', label: 'A', value: 1 },
    { key: 'B', label: 'B', value: 90 },
  ];
  const given = (point: DataPoint) =>
    input({ ...RATE, points: [points[0] as DataPoint, point] }, { shapes: TINY });
  const drawing = draw(given(points[1] as DataPoint));
  expect(seen(drawing, palettes.sequential[4] as string)).toBeGreaterThanOrEqual(0.8);
  // Over the zone that surrounds it.
  expect(fills(drawing).at(-1)).toBe(palettes.sequential[4]);
  for (const size of [60, 120]) {
    const located = draw(input(RATE, { shapes: TINY }, { highlight: 'B' }), size, size, 'locator-map');
    expect(seen(located, colors.accent)).toBeGreaterThanOrEqual(0.8);
    expect(fills(located).at(-1)).toBe(colors.accent);
  }
  // Without a value, it is large enough for its hatch or its cross to be read.
  for (const point of [masked('B'), { key: 'B', label: 'B', value: null }]) {
    const other = draw(given(point));
    expect(seen(other, neutrals[0] as string)).toBeGreaterThanOrEqual(1.5);
    const [mark] = other.children.filter(
      (node) => typeof node !== 'string' && node.attributes.stroke === colors.muted,
    ) as SvgNode[];
    expect(box([mark as SvgNode]).width).toBeGreaterThan(1);
  }
});
test('a thin zone that its line would hide is seen too', () => {
  const shapes = shapesOf(['A', square(0, 0, 1000)], ['B', square(1000, 0, 1, 1000)]);
  const points = [
    { key: 'A', label: 'A', value: 1 },
    { key: 'B', label: 'B', value: 90 },
  ];
  const drawing = draw(input({ ...RATE, points }, { shapes }));
  expect(seen(drawing, palettes.sequential[4] as string)).toBeGreaterThanOrEqual(0.8);
});
// Zones of 600 m, side by side, in a territory of 200 km.
const NEAR = (['B', 'C', 'D', 'E'] as const).map((code, i): [string, [number, number][]] => [
  code,
  square(90_000 + 600 * i, 90_000, 600),
]);
test('zones whose dots cover one another are counted, in the legend and in the text', () => {
  const shapes = shapesOf(['A', square(0, 0, 200_000)], ...NEAR);
  const value = (key: string, value: number | null): DataPoint => ({ key, label: key, value });
  const points = [value('A', 50), value('B', 20), masked('C'), value('D', null), value('E', 90)];
  // The circles are told by their edges: only the two zones without a value are lost under them.
  for (const [result, lost] of [
    [RATE, 3],
    [COUNT, 2],
  ] as const)
    for (const [width, height] of [
      [60, 60],
      [120, 90],
    ] as const) {
      const given = input({ ...result, points }, { shapes });
      const drawing = draw(given, width, height);
      expect(words(drawing)).toContain(`${lost} zones trop proches pour être distinguées`);
      expect(faults(drawing, width, height)).toEqual([]);
      expect(describeChart('schematic-map', given)).toContain(
        `Au moins ${lost} zones trop proches pour être distinguées`,
      );
    }
  // Two, one of them put forward: it is over the other.
  const two = shapesOf(['A', square(0, 0, 200_000)], ...NEAR.slice(0, 2));
  const both = input({ ...RATE, points: points.slice(0, 2) }, { shapes: two }, { highlight: 'B' });
  expect(words(draw(both))).toContain('1 zone trop proche d’une autre pour être distinguée');
  expect(fills(draw(both)).at(-1)).toBe(
    fills(draw(both)).find((fill) => fill !== neutrals[0] && fill !== fills(draw(both))[0]),
  );
  // Far enough from one another.
  for (const given of [input(RATE), input(COUNT), input(RATE, { shapes: TINY })])
    expect(words(draw(given)) + describeChart('schematic-map', given)).not.toContain('trop proche');
});
test('a dot in the middle of a large zone without data does not hide its cross', () => {
  const shapes = shapesOf(['A', square(0, 0, 100_000)], ['B', square(50_000, 50_000, 20)]);
  const points = [
    { key: 'A', label: 'A', value: null },
    { key: 'B', label: 'B', value: 90 },
  ];
  const drawing = draw(input({ ...RATE, points }, { shapes }));
  const dot = box([zonesOf(drawing).at(-1) as SvgNode]);
  const mark = nodesOf(drawing, 'path').find(({ attributes: a }) => a.stroke === colors.muted) as SvgNode;
  const crossed = box([mark]);
  expect(crossed.top > dot.bottom || crossed.bottom < dot.top).toBe(true);
});
test('zones smaller than their dots on the whole page: the frame is too small', () => {
  const zones = Array.from({ length: 900 }, (_, i) => [
    `C${i}`,
    square(10 * (i % 30), 10 * Math.floor(i / 30), 10),
  ]) as Parameters<typeof shapesOf>;
  expect(textsOf(draw(one(...zones), 24, 24)).join(' ')).toMatch(/Cadre trop petit/);
});
test('the entries of a zone given twice are one zone', () => {
  const twice = shapesOf(['A', square(0, 0, 100)], ['A', square(200, 0, 50)], ['B', square(100, 0, 90)]);
  const points = [
    { key: 'A', label: 'A', value: 8 },
    { key: 'B', label: 'B', value: 2 },
  ];
  const drawing = draw(input({ ...COUNT, points }, { shapes: twice }));
  expect(circlesOf(drawing)).toHaveLength(2);
  expect(zonesOf(drawing)).toHaveLength(2);
  expect(describeChart('schematic-map', input({ ...COUNT, points }, { shapes: twice }))).toContain(
    '2 valeurs',
  );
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
test('a small count is a dot that can be seen, and the legend tells it from no circle', () => {
  const values = [0, 5, 12, 40, 100_000, 60_000, -7, 30_000, 25_000, 9000, 40, 70_000];
  const given = input({ ...COUNT, points: values.map((value, i) => point(i, value)) });
  for (const [width, height] of [
    [60, 60],
    [120, 90],
  ] as const) {
    const drawing = draw(given, width, height);
    const circles = circlesOf(drawing);
    expect(circles).toHaveLength(11);
    for (const { r = 0, 'stroke-width': own = 0.2 } of circles) {
      expect(r).toBeGreaterThanOrEqual(0.4);
      expect(own).toBeLessThanOrEqual(r / 2);
    }
    // A negative one stays hollow, however small.
    expect(circles.filter(({ fill }) => fill === colors.background)).toHaveLength(1);
    const line = textsOf(drawing).find((text) => text.startsWith('Point : moins de ')) as string;
    const limit = Number(line.replace(/\D/g, ''));
    expect(limit).toBeGreaterThan(40);
    // What is written is true: the dots are those under this limit.
    const dots = values.filter((value) => value !== 0 && Math.abs(value) < limit);
    const smallest = Math.min(...circles.map(({ r = 0 }) => r));
    expect(circles.filter(({ r }) => r === smallest)).toHaveLength(dots.length);
    expect(words(drawing)).toContain('Sans cercle : 0');
  }
  expect(words(draw(input(COUNT)))).not.toContain('Point :');
});
test('many equal counts are still circles', () => {
  const zones = Array.from({ length: 600 }, (_, i) => [
    `C${i}`,
    square(10 * (i % 30), 10 * Math.floor(i / 30), 10),
  ]) as Parameters<typeof shapesOf>;
  const points = zones.map(([key]) => ({ key, label: key, value: 4 }));
  const drawing = draw(input({ ...COUNT, points }, { shapes: shapesOf(...zones) }), 60, 60);
  expect(circlesOf(drawing)).toHaveLength(600);
  expect(words(drawing)).not.toContain('Point :');
  expect(words(drawing)).toContain('Valeur : 4');
});
test('only a rate has flat colours: a distinct count has circles, and no reference', () => {
  const distinct = { ...COUNT, additivity: 'none' } as const;
  const given = input(distinct, { reference: { ...distinct, total: 40 } });
  const drawing = draw(given);
  expect(new Set(fills(drawing))).toEqual(new Set([neutrals[1]]));
  expect(circlesOf(drawing)).toHaveLength(12);
  expect(words(drawing) + describeChart('schematic-map', given)).not.toContain('Référence');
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
// The strip of colours, from left to right, with the texts under it.
const strip = (drawing: SvgNode) => {
  const swatches = nodesOf(drawing, 'rect').filter(({ attributes: { fill } }) => fill !== colors.background);
  const [first] = swatches.map(({ attributes }) => attributes);
  const key = nodesOf(drawing, 'g').findLast((g) => nodesOf(g, 'rect').some((one) => one === swatches[0]));
  const labels = nodesOf(key as SvgNode, 'text').map(({ attributes: { x = 0 }, children }) => ({
    ...{ at: x / (first?.width as number), text: children.join('') },
  }));
  return { fills: swatches.map(({ attributes }) => attributes.fill as string), labels, key: key as SvgNode };
};
test('the legend of a rate: the colours in order, and each limit is where the colour changes', () => {
  const drawing = draw(input(RATE));
  const { fills: swatches, labels } = strip(drawing);
  expect(swatches).toEqual(palettes.sequential);
  const limits = labels.map(({ text }) => Number.parseInt(text, 10));
  expect(labels.map(({ at }) => at)).toEqual([1, 2, 3, 4].map((at) => expect.closeTo(at, 2)));
  expect(limits).toHaveLength(4);
  VALUES.forEach((value, i) => {
    expect(fills(drawing)[i]).toBe(swatches[limits.filter((limit) => limit <= value).length]);
  });
  expect(words(drawing)).toContain('De 12\u202f% à 64\u202f%');
  // Around the reference too.
  const compared = draw(input(RATE, { reference: { ...RATE, total: 40 } }));
  const both = strip(compared);
  expect(both.fills).toEqual([0, 2, 4, 6].map((i) => palettes.diverging[i]));
  const [low, middle, high] = both.labels.map(({ text }) => Number.parseInt(text, 10)) as [
    number,
    number,
    number,
  ];
  expect(middle).toBe(40);
  VALUES.forEach((value, i) => {
    const place = value <= low ? 0 : value < middle ? 1 : value < high ? 2 : 3;
    expect(fills(compared)[i], `${value}`).toBe(both.fills[place]);
  });
});
test('the legend of a count: the area of its circles follows what is written beside them', () => {
  const values = VALUES.map((value, i) => (i % 2 ? -value : value));
  const drawing = draw(input({ ...COUNT, points: values.map((value, i) => point(i, value)) }));
  const circles = circlesOf(drawing);
  const sorted = values.toSorted((a, b) => Math.abs(b) - Math.abs(a));
  const area = (circles[0]?.r as number) ** 2 / 64;
  circles.forEach(({ r = 0, fill }, i) => {
    expect(r ** 2 / Math.abs(sorted[i] as number)).toBeCloseTo(area, 2);
    expect(fill).toBe((sorted[i] as number) < 0 ? colors.background : series[0]);
  });
  const key = nodesOf(drawing, 'circle').filter(({ attributes }) => attributes.fill === 'none');
  expect(key).toHaveLength(2);
  for (const [i, value] of [60, 10].entries()) {
    expect((key[i]?.attributes.r as number) ** 2 / value).toBeCloseTo(area, 2);
    expect(textsOf(drawing)).toContain(`${value}`);
  }
  expect(words(drawing)).toContain('De \u221264 à 37');
});
test('the legend says the lowest and the highest value shown, never a protected one or one outside', () => {
  for (const result of [RATE, COUNT]) {
    const hidden = [masked('Z01'), ...POINTS.slice(1, 7), masked('Z08'), ...POINTS.slice(8)];
    const points = [...hidden, { key: 'Z99', label: 'Ailleurs', value: 99 }];
    const text = words(draw(input({ ...result, points })));
    expect(text).toMatch(/De 18(\u202f%)? à 57/);
    expect(text).not.toMatch(/\b(12|64|99)\b/);
  }
});
test('a value on a limit is in the class that the legend says, whatever the decimals', () => {
  // The next number, the same in every run.
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const check = (tenths: number[], pivot: number, decimals: number) => {
    const by = 10 ** decimals;
    const points = tenths.map((n, i) => point(i, n / by));
    const reference = { ...RATE, decimals, total: pivot / by };
    const drawing = draw(input({ ...RATE, decimals, points }, { reference }));
    const written = strip(drawing).labels.map(({ text }) =>
      Math.round(Number.parseFloat(text.replace('\u2212', '-').replace(',', '.')) * by),
    );
    // A value on a limit is in the class farther from the reference, on both sides.
    const above = written.find((limit) => limit > pivot);
    const below = written.find((limit) => limit < pivot);
    tenths.forEach((n, i) => {
      const strength = palettes.diverging.indexOf(fills(drawing)[i] as string) - 3;
      expect(Math.sign(strength)).toBe(Math.sign(n - pivot));
      const what = `${n} against ${pivot} in ${tenths}`;
      if (n > pivot && above !== undefined) expect(strength === 3, what).toBe(n >= above);
      if (n < pivot && below !== undefined) expect(strength === -3, what).toBe(n <= below);
    });
  };
  check([6, 3, 1, 0, 8, 4], 2, 1);
  for (let i = 0; i < 1500; i++)
    check(
      Array.from({ length: 12 }, () => random(60)),
      random(60),
      1 + (i % 2),
    );
});
test('values all on one side of the reference: the legend says which side', () => {
  const text = (values: number[], total: number) => {
    const points = values.map((value, i) => point(i, value));
    return strip(draw(input({ ...RATE, points }, { reference: { ...RATE, total } })));
  };
  expect(text([50, 50], 38).labels.map((one) => one.text)).toEqual(['plus de 38\u202f%']);
  expect(text([20, 20], 38).labels.map((one) => one.text)).toEqual(['moins de 38\u202f%']);
  expect(text([38, 50], 38).labels.map((one) => one.text)).toEqual(['38\u202f%', 'plus de 38\u202f%']);
  expect(text([50, 60, 70, 80], 38).fills).toEqual([palettes.diverging[4], palettes.diverging[6]]);
});
test('printed in grey, a minus tells the zones under the reference, and their colours in the legend', () => {
  // Of a known colour: those of the text.
  const minuses = (node: SvgNode) =>
    nodesOf(node, 'path')
      .filter(({ attributes: a }) => a.stroke === colors.text || a.stroke === colors.background)
      .flatMap(({ attributes }) => [...(attributes.d ?? '').matchAll(/M([\d.]+),([\d.]+)H([\d.]+)/g)])
      .map(([, from, y, to]) => [(Number(from) + Number(to)) / 2, Number(y)] as const);
  const given = input(RATE, { reference: { ...RATE, total: 40 } });
  const drawing = draw(given, 180, 120);
  const { key } = strip(drawing);
  expect(minuses(key)).toHaveLength(2);
  const inMap = minuses({
    ...drawing,
    children: drawing.children.filter(
      (child) => typeof child !== 'string' && !nodesOf(child, 'g').includes(key),
    ),
  });
  const below = VALUES.flatMap((value, i) => (value < 40 ? [box([zonesOf(drawing)[i] as SvgNode])] : []));
  expect(inMap).toHaveLength(below.length);
  for (const zone of below)
    expect(
      inMap.filter(([x, y]) => x > zone.left && x < zone.right && y > zone.top && y < zone.bottom).length,
    ).toBeGreaterThan(0);
  expect(minuses(draw(input(RATE)))).toEqual([]);
  // On each small map too, where no name is written.
  const small = draw(
    input(quarters(RATE), { reference: { ...RATE, total: 40 } }, { multiples: true }),
    180,
    120,
  );
  expect(minuses(small).length).toBeGreaterThan(10);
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
  expect(words(drawing)).toContain('2 données hors de la carte');
  expect(words(drawing)).toContain('Non disponible');
  const said = describeChart('schematic-map', input({ ...RATE, points }));
  expect(said).toContain('2 données hors de la carte');
  expect(said).toContain('2 zones non disponibles');
  // Their data may be there, among the others.
  const others = [...POINTS.slice(0, 10), { key: '__others__', label: 'Autres', value: 9 }];
  expect(words(draw(input({ ...COUNT, points: others })))).toContain('Non disponible ou dans « Autres »');
});
test('a contour that cannot be read is said, and its value is not counted as outside', () => {
  const broken = { code: 'Z01', name: 'Amber', rings: [[[0, 0] as const, [1, 1] as const]] };
  const shapes = { ...TERRITORY, zones: [broken, ...TERRITORY.zones.slice(1)] };
  const given = input(RATE, { shapes });
  for (const text of [words(draw(given)), describeChart('schematic-map', given)]) {
    expect(text).toContain('1 contour illisible');
    expect(text).not.toContain('hors de la carte');
  }
});
test('without contours, or without any that can be read, it says so', () => {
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
  ];
  for (const one of shapes) {
    expect(chartProblems('schematic-map', input(RATE, { shapes: one }))).toEqual(['needs-zones']);
    expect(words(draw(input(RATE, { shapes: one })))).toMatch(/Il faut le contour/);
  }
  expect(chartProblems('locator-map', input(RATE, { shapes: null }))).toEqual(['needs-zones']);
  expect(chartProblems('schematic-map', input(RATE))).toEqual([]);
});
const PAIR = shapesOf(['01', square(0, 0, 100)], ['02', square(100, 0, 100)]);
const NOWHERE = { key: '__none__', label: 'Non renseigné', value: 7 };
const valued = (key: string, value: number | null): DataPoint => ({ key, label: `Zone ${key}`, value });
const onPair = (points: DataPoint[], shapes = PAIR, options = {}) =>
  input({ ...RATE, points }, { shapes }, options);
test('the spaces around a code are ignored, on both sides', () => {
  const plain = onPair([valued('01', 10), valued('02', 20)]);
  const spaced = shapesOf([' 01', square(0, 0, 100)], ['02  ', square(100, 0, 100)]);
  const names = { ...spaced, zones: spaced.zones.map((zone, i) => ({ ...zone, name: `Zone 0${i + 1}` })) };
  for (const given of [
    onPair([valued('01 ', 10), valued(' 02', 20)]),
    onPair([valued('01', 10), valued('02', 20)], names),
    onPair([valued('01  ', 10), valued('02', 20)], names),
  ]) {
    expect(chartProblems('schematic-map', given)).toEqual([]);
    expect(draw(given)).toEqual(draw(plain));
    expect(describeChart('schematic-map', given)).toBe(describeChart('schematic-map', plain));
  }
  // Put forward by the key of its group.
  const forward = (key: string) =>
    draw(onPair([valued(key, 10), valued('02', 20)], PAIR, { highlight: key }));
  expect(forward('01 ')).toEqual(forward('01'));
  const located = onPair([valued('01 ', 10)], names, { highlight: '01' });
  expect(chartProblems('locator-map', located)).toEqual([]);
});
test('of two groups whose codes differ by spaces only, one is on the map and the other is said', () => {
  for (const points of [
    [valued('01', 10), valued('01 ', 90)],
    [valued('01 ', 90), valued('01', 10)],
  ]) {
    const said = describeChart('schematic-map', onPair(points));
    expect(said).toContain('1 donnée hors de la carte');
    expect(said).toContain('Maximum affiché : Zone 01, 10');
  }
});
test('codes that differ are told, with one of each side, and no zero is guessed', () => {
  const given = onPair([valued('1', 10), valued('2', 20), NOWHERE]);
  expect(chartProblems('schematic-map', given)).toEqual(['codes-differ']);
  const sentence = 'Aucune donnée n’a le code d’une zone de la carte. Données : « 1 ». Carte : « 01 ».';
  expect(describeChart('schematic-map', given)).toContain(sentence);
  expect(textsOf(draw(given)).join(' ')).toContain('« 1 »');
  // The contour is there, and cannot be read.
  const lost = shapesOf(['01', []], ['02', square(0, 0, 10)]);
  for (const kind of ['schematic-map', 'locator-map'] as const)
    expect(chartProblems(kind, onPair([valued('01', 10)], lost))).toEqual(['needs-zones']);
  const alone = onPair([valued('1', 10)]);
  expect(chartProblems('locator-map', alone)).toEqual(['codes-differ']);
  expect(describeChart('locator-map', alone)).toContain(sentence);
});
test('every zone without a value beside what is out of the list: the codes differ, and none is given as an example', () => {
  const given = onPair([valued('01', null), valued('02', null), NOWHERE]);
  expect(chartProblems('schematic-map', given)).toEqual(['codes-differ']);
  const said = describeChart('schematic-map', given);
  expect(said).toContain('Aucune donnée n’a le code d’une zone de la carte.');
  expect(said).not.toContain('«');
  // Nothing at all is only a lack of data.
  const empty = onPair([valued('01', null), valued('02', null), { ...NOWHERE, value: null }]);
  expect(chartProblems('schematic-map', empty)).toEqual(['no-data']);
});
test('the example of a code never names a protected group, nor a zone without a code', () => {
  const said = (given: ChartInput) => describeChart('schematic-map', given);
  const hidden = said(onPair([NOWHERE, masked('1'), masked('2')]));
  expect(hidden).toContain('Aucune donnée n’a le code d’une zone de la carte.');
  expect(hidden).not.toContain('«');
  expect(said(onPair([masked('1'), valued('2', 20)]))).toContain('Données : « 2 »');
  // Protected in one of the maps only.
  const points = [valued('1', 10), valued('2', 20)];
  const series = [
    { key: 'a', label: 'A', points },
    { key: 'b', label: 'B', points: [masked('1'), valued('2', 5)] },
  ];
  const split = { kind: 'dimension' as const, dimension: 'type', name: 'Type' };
  const crossed = input(
    { ...RATE, points, series, split } as DataResult,
    { shapes: PAIR },
    { multiples: true },
  );
  expect(said(crossed)).toContain('Données : « 2 »');
  const nameless = said(onPair(points, shapesOf(['__zone 4__', square(0, 0, 100)])));
  expect(nameless).toContain('Aucune donnée');
  expect(nameless).not.toContain('«');
});
test('zones that are all protected are told as such, beside a value without a zone', () => {
  const given = onPair([NOWHERE, masked('01'), masked('02')]);
  expect(chartProblems('schematic-map', given)).toEqual(['all-masked']);
  expect(words(draw(given))).toContain('Donnée protégée');
});
test('a zone in two rows, one of which cannot be read, is told as drawn in part', () => {
  const [first, second] = PAIR.zones;
  const zones = [first, second, { ...first, rings: [] }] as ZoneShapes['zones'];
  for (const given of [zones, zones.toReversed()]) {
    const map = onPair([valued('01', 10), valued('02', 20)], { ...PAIR, zones: given });
    for (const text of [words(draw(map)), describeChart('schematic-map', map)]) {
      expect(text).toContain('1 zone dessinée en partie');
      expect(text).not.toContain('illisible');
    }
  }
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
test('the name of a zone too small for it is outside every zone, or joined to its own', () => {
  const inside = (ring: [number, number][], x: number, y: number) =>
    ring.filter(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length] as [number, number];
      return ay <= y !== by <= y && ax + ((y - ay) / (by - ay)) * (bx - ax) > x;
    }).length %
      2 ===
    1;
  const place = (drawing: SvgNode, name: string, own = '') => {
    const { left, right, top, bottom } = read(drawing).texts.find(({ text }) => text === name) as TextBox;
    const spots = [left, (left + right) / 2, right].flatMap((x) => [top, bottom].map((y) => [x, y] as const));
    const others = zonesOf(drawing).filter((_, i) => i !== Number(own.slice(1)) - 1);
    const covered = others
      .flatMap(({ attributes }) => (attributes.d ?? '').split('Z').filter(Boolean).map(pathPoints))
      .some((ring) => spots.some(([x, y]) => inside(ring, x, y)));
    // A line from the zone to the name.
    const joined = nodesOf(drawing, 'path').some(
      ({ attributes: { d = '', stroke } }) => stroke === colors.text && /^M\S+L\S+$/.test(d),
    );
    return { covered, joined };
  };
  // On the edge, with free room beside it.
  const shapes = shapesOf(['A', square(0, 0, 1000)], ['B', square(1000, 400, 30)]);
  const beside = draw(input(RATE, { shapes }, { highlight: 'B' }), 90, 60, 'locator-map');
  expect(place(beside, 'Zone B').covered).toBe(false);
  // In the middle of another one.
  const inner = draw(input(RATE, { shapes: TINY }, { highlight: 'B' }), 90, 60, 'locator-map');
  expect(place(inner, 'Zone B').joined).toBe(true);
  for (const [kind, highlight] of [
    ['schematic-map', 'Z12'],
    ['schematic-map', 'Z08'],
    ['locator-map', 'Z12'],
  ] as const) {
    const drawing = draw(input(COUNT, {}, { highlight }), 60, 60, kind);
    const { covered, joined } = place(drawing, NAMES[Number(highlight.slice(1)) - 1] as string, highlight);
    expect(!covered || joined, `${kind} ${highlight}`).toBe(true);
    expect(faults(drawing, 60, 60)).toEqual([]);
  }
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
test('the locator of an entity without any row says that there is no data, not that none was chosen', () => {
  const none = resultOf({ points: [], total: 0 });
  expect(chartProblems('locator-map', input(none))).toEqual(['no-data']);
  expect(describeChart('locator-map', input(none))).toContain('Aucune donnée');
  // The one put forward is not on the map: another one must be chosen.
  expect(chartProblems('locator-map', input(none, {}, { highlight: 'Z99' }))).toEqual(['needs-entity']);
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
test('one map for each series, all of them protected: the total says so, without their number', () => {
  const hidden = { ...COUNT, split: { kind: 'time' as const, unit: 'month' as const }, series: [] };
  const given = input({ ...hidden, seriesMasked: true }, {}, { multiples: true });
  const says = 'Séries protégées : carte de l’ensemble';
  expect(textsOf(draw(given))).toContain(says);
  expect(describeChart('schematic-map', given)).toContain(`${says}.`);
  // No series was asked for, or there is none.
  for (const other of [input({ ...hidden, seriesMasked: true }), input(hidden, {}, { multiples: true })]) {
    expect(words(draw(other))).not.toMatch(/Séries/);
    expect(describeChart('schematic-map', other)).not.toMatch(/Séries/);
  }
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
  expect(chartProblems('schematic-map', many)).toEqual(['too-many-maps']);
  expect(words(draw(many))).toMatch(/Il faut moins de petites cartes/);
  const crowd = Array.from({ length: 3001 }, (_, i) => ({
    ...(zones[i % 1200] as (typeof zones)[0]),
    code: `C${i}`,
  }));
  const all = input({ ...RATE, points }, { shapes: { zoning: 'areas', zones: crowd } }, { highlight: 'C1' });
  for (const kind of ['schematic-map', 'locator-map'] as const)
    expect(chartProblems(kind, all)).toEqual(['too-many-zones']);
});
test('too long to be written, a contour loses its smallest islands first', () => {
  const round = (cx: number, r: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const at = (2 * Math.PI * i) / count;
      return [cx + r * Math.cos(at), r * Math.sin(at)] as const;
    });
  const main = round(0, 1000, 9000);
  const islands = Array.from({ length: 6000 }, (_, i) =>
    square(1100 + 3 * (i % 100), 3 * Math.floor(i / 100), 1 + (i % 7) / 10),
  );
  const drawing = draw(one(['A', main, ...islands]), 400, 400);
  const d = zonesOf(drawing)[0]?.attributes.d ?? '';
  expect(d.length).toBeLessThanOrEqual(200_000);
  const rings = d.split('Z').filter(Boolean).map(pathPoints);
  // The main one keeps its points.
  expect(rings[0]?.length).toBeGreaterThan(8900);
  expect(rings.length).toBeGreaterThan(500);
  const areas = rings
    .slice(1)
    .map((ring) => box([{ tag: 'path', attributes: { d: `M${ring.join('L')}` }, children: [] }]).width);
  expect(Math.min(...areas)).toBeGreaterThan(0.2);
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

test('zones that share a value are all painted with it, and the map says so', () => {
  const [first, second, ...rest] = POINTS as [DataPoint, DataPoint];
  const shared = { ...first, value: 57, label: 'Amber et Cobalt ensemble', members: [first.key, second.key] };
  const none = { key: '__none__', label: 'Hors liste', value: 0 };
  const given = input({ ...COUNT, points: [shared, ...rest, none] });
  const said = describeChart('schematic-map', given);
  expect(said).toContain('2 zones regroupées, une valeur par groupe');
  // Nothing out of the list is not a figure out of the map.
  expect(said).not.toContain('hors de la carte');
  expect(said).toContain('12 valeurs');
  // Where an entity is: a group does not say which one.
  const located = input({ ...COUNT, points: [shared, none] });
  expect(chartProblems('locator-map', located)).not.toEqual([]);
  expect(chartProblems('locator-map', input({ ...COUNT, points: [second, none] }))).toEqual([]);
});
