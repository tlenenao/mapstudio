import { expect, test } from 'vitest';
import { contextOf, faults, nodesOf, textsOf } from '../charts/testing/index.ts';
import { DEFAULT_THEME, type StyleSpec, type SvgNode, svgNodeSchema } from '../schema/index.ts';
import { drawHistogram, neutralSpec, resolve, type Statistics } from './index.ts';
import { POINTS, randomOf, ZONES } from './testing.ts';

const CLASSES: StyleSpec = { ...neutralSpec('classes'), field: 'rate', classes: 3 };
const THREE = resolve(CLASSES, { kind: 'classes', limits: [10, 25], min: 0, max: 40 }, ZONES, DEFAULT_THEME);
const PANEL = contextOf(70, 25);
const binsOf = (counts: readonly number[], from = 0, step = 2) =>
  counts.map((count, i) => ({ from: from + i * step, to: from + (i + 1) * step, count }));
const TWENTY = binsOf([1, 4, 9, 14, 20, 22, 19, 17, 12, 9, 8, 6, 5, 5, 3, 2, 1, 0, 0, 1]);
const bars = (root: SvgNode) => nodesOf(root, 'rect').map(({ attributes }) => attributes);
const lines = (root: SvgNode) => nodesOf(root, 'line').map(({ attributes }) => attributes);
const colors = (root: SvgNode) => new Set(bars(root).map(({ fill }) => fill)).size;

test('bars have the colour of their class, and limits are vertical lines at their place', () => {
  const root = drawHistogram(TWENTY, THREE, PANEL);
  expect(svgNodeSchema.parse(root)).toEqual(root);
  expect(faults(root, 70, 25)).toEqual([]);
  expect(colors(root)).toBe(3);
  // The whole width is for the values: a cursor at the same share is on the line.
  expect(lines(root).map(({ x1 }) => x1)).toEqual([17.5, 43.75]);
  expect(new Set(textsOf(root))).toEqual(new Set(['0', '10', '25', '40']));
});

test('a bar that holds limits has the colours of both sides', () => {
  const root = drawHistogram(binsOf([5], 0, 40), THREE, PANEL);
  expect(colors(root)).toBe(3);
  expect(new Set(bars(root).map(({ height }) => height)).size).toBe(1);
});

test('a thousand identical values make one bar that can be read', () => {
  const one = resolve(CLASSES, { kind: 'classes', limits: [7, 7], min: 7, max: 7 }, ZONES, DEFAULT_THEME);
  const empty = Array.from({ length: 19 }, () => ({ from: 7, to: 7, count: 0 }));
  for (const same of [[{ from: 7, to: 7, count: 1000 }], [{ from: 7, to: 7, count: 1000 }, ...empty]]) {
    const root = drawHistogram(same, one, PANEL);
    expect(faults(root, 70, 25)).toEqual([]);
    expect(bars(root)).toHaveLength(1);
    expect(bars(root)[0]?.width).toBeGreaterThan(2);
    expect(textsOf(root)).toEqual(['7']);
  }
});

test('a rare value is seen, an empty bin is not drawn', () => {
  const all = bars(drawHistogram(binsOf([100_000, 0, 1]), THREE, PANEL));
  expect(all).toHaveLength(2);
  expect(all[1]?.height).toBeGreaterThan(0.2);
});

test('a gradient colours its bars, and the other drawings have one colour', () => {
  const range: Statistics = { kind: 'range', min: 0, max: 40 };
  const count = (spec: StyleSpec, layer = ZONES) =>
    colors(drawHistogram(TWENTY, resolve(spec, range, layer, DEFAULT_THEME), PANEL));
  expect(count({ ...CLASSES, type: 'gradient' })).toBeGreaterThan(10);
  expect(count({ ...CLASSES, type: 'size' }, POINTS)).toBe(1);
  expect(count(neutralSpec('single'))).toBe(1);
});

test('no value: a sentence', () => {
  const without = [
    [],
    binsOf([0, 0]),
    [{ from: Number.NaN, to: Number.NaN, count: 3 }],
    // Its width is more than a number can hold.
    [
      { from: -1e308, to: 0, count: 1 },
      { from: 0, to: 1.7e308, count: 3 },
    ],
  ];
  for (const none of without) {
    const root = drawHistogram(none, THREE, PANEL);
    expect(faults(root, 70, 25)).toEqual([]);
    expect(textsOf(root)).toEqual(['Aucune valeur']);
  }
});

test('whatever the values and the size of the panel, nothing overlaps or goes out', () => {
  const random = randomOf(7);
  for (let run = 0; run < 500; run++) {
    const [width, height] = [30 + random() * 80, 12 + random() * 30];
    const step = 10 ** (random() * 18 - 8);
    const from = (random() - 0.5) * step * 40;
    const counts = Array.from({ length: 1 + Math.floor(random() * 40) }, () => 1 + Math.floor(random() * 50));
    const bins = binsOf(counts, from, step);
    const max = bins.at(-1)?.to as number;
    const limits = [0.1, 0.3, 0.6, 0.9].map((at) => from + (at + random() * 0.08) * (max - from));
    const spec = { ...CLASSES, classes: 5 };
    const renderer = resolve(spec, { kind: 'classes', limits, min: from, max }, ZONES, DEFAULT_THEME);
    const root = drawHistogram(bins, renderer, contextOf(width, height));
    expect(faults(root, width, height), JSON.stringify({ step, from, limits, width, height })).toEqual([]);
    expect(lines(root)).toHaveLength(4);
  }
});
