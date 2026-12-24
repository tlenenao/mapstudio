import { expect, test } from 'vitest';
import { faults, nodesOf } from '../charts/testing/index.ts';
import {
  DEFAULT_THEME,
  type MapSymbol,
  type Renderer,
  type StyleSpec,
  type SvgNode,
  svgNodeSchema,
} from '../schema/index.ts';
import { neutralSpec, resolve, sampleOf, suggest, thumbnail } from './index.ts';
import { isRatio, LINES, POINTS, ZONES } from './testing.ts';

const drawn = (spec: StyleSpec, layer = ZONES) =>
  thumbnail(resolve(spec, sampleOf(spec), layer, DEFAULT_THEME), layer, DEFAULT_THEME);
const hexOf = (color: readonly number[] | null | undefined) =>
  `#${(color ?? [])
    .slice(0, 3)
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
const fills = (root: SvgNode) =>
  new Set(
    [...nodesOf(root, 'path'), ...nodesOf(root, 'circle')].map(({ attributes }) => attributes.fill as string),
  );
const symbol = (red: number): MapSymbol => ({
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color: [red, 0, 0, 255],
});
function sound(root: SvgNode) {
  const [, , width, height] = (root.attributes.viewBox as string).split(' ').map(Number) as number[];
  expect(svgNodeSchema.parse(root)).toEqual(root);
  // The only thing to say of it: it has no text.
  expect(faults(root, width as number, height as number)).toEqual(['no text']);
}

test('every style that is offered has a sound example, that looks like no other', () => {
  const context = {
    ...{ theme: DEFAULT_THEME, freeColors: false, isRatio },
    ...{ policies: [], protectedLayers: [] },
  };
  for (const layer of [ZONES, POINTS, LINES])
    for (const field of ['repairs', 'rate', 'name', null]) {
      const pictures = suggest(layer, field, context).map((spec) => drawn(spec, layer));
      for (const picture of pictures) sound(picture);
      expect(new Set(pictures.map((picture) => JSON.stringify(picture))).size).toBe(pictures.length);
    }
});

test('twelve zones, twenty points, and the real colours', () => {
  const classes: StyleSpec = { ...neutralSpec('classes'), field: 'rate' };
  const renderer = resolve(classes, sampleOf(classes), ZONES, DEFAULT_THEME);
  const zones = thumbnail(renderer, ZONES, DEFAULT_THEME);
  expect(nodesOf(zones, 'path')).toHaveLength(12);
  const { classBreakInfos } = renderer as Extract<Renderer, { type: 'classBreaks' }>;
  expect(fills(zones)).toEqual(new Set(classBreakInfos.map((info) => hexOf(info.symbol.color))));
  expect(nodesOf(drawn(neutralSpec('single'), POINTS), 'circle')).toHaveLength(20);
});

test('all ten entries of a legend are seen', () => {
  const renderer: Renderer = {
    ...{ type: 'uniqueValue', field1: 'name', defaultSymbol: symbol(200) },
    uniqueValueInfos: Array.from({ length: 9 }, (_, i) => ({ value: `v${i}`, symbol: symbol(i * 10) })),
  };
  expect(fills(thumbnail(renderer, ZONES, DEFAULT_THEME)).size).toBe(10);
});

test('sizes and colours vary as the variables say', () => {
  const size: StyleSpec = { ...neutralSpec('size'), field: 'repairs' };
  const radii = (root: SvgNode) => nodesOf(root, 'circle').map(({ attributes }) => attributes.r as number);
  const proportional = drawn(size);
  expect(new Set(radii(proportional)).size).toBeGreaterThan(8);
  expect(nodesOf(proportional, 'path')).toHaveLength(12);
  // Not in order from one side to the other: it would look like a result.
  const rows = nodesOf(proportional, 'circle').map(({ attributes }) => attributes.cy as number);
  expect(new Set(rows.slice(0, 3).map((y) => Math.floor(y / 9.4))).size).toBe(3);
  // The largest are under the others.
  expect(radii(proportional)).toEqual(radii(proportional).toSorted((a, b) => b - a));
  expect(fills(drawn({ ...size, type: 'color-size', second: 'rate' })).size).toBeGreaterThan(8);
  const widths = nodesOf(drawn(size, LINES), 'path').map(({ attributes }) => attributes['stroke-width']);
  expect(new Set(widths).size).toBeGreaterThan(8);
});

test('what is transparent is mixed with the page', () => {
  const root = drawn({ ...neutralSpec('single'), opacity: 0 });
  expect(fills(root)).toEqual(new Set([DEFAULT_THEME.colors.background]));
});

test('dots are more or less close, and a density has its rings', () => {
  const dots = drawn({ ...neutralSpec('dot-density'), field: 'repairs' });
  sound(dots);
  const places = nodesOf(dots, 'circle').map(({ attributes: { cx = 0, cy = 0 } }) => [cx, cy] as const);
  expect(places.length).toBeGreaterThan(50);
  // Spread, without rows: none touches another.
  for (const [i, [x, y]] of places.entries())
    for (const [cx, cy] of places.slice(i + 1)) expect(Math.hypot(x - cx, y - cy)).toBeGreaterThan(0.8);
  const heat = drawn(neutralSpec('heatmap'), POINTS);
  sound(heat);
  expect(fills(heat).size).toBeGreaterThanOrEqual(5);
});

test('a layer without values, or of an unknown geometry, has a drawing', () => {
  const none = resolve({ ...neutralSpec('classes'), field: 'rate' }, { kind: 'none' }, ZONES, DEFAULT_THEME);
  sound(thumbnail(none, ZONES, DEFAULT_THEME));
  const empty: Renderer = { type: 'uniqueValue', field1: 'name', uniqueValueInfos: [] };
  sound(thumbnail(empty, { ...ZONES, geometry: null }, DEFAULT_THEME));
});
