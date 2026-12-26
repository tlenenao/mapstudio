import {
  type BlockOf,
  type ComputedBlock,
  DEFAULT_THEME,
  gridOf,
  neutralRequest,
  type Rect,
  SKINS,
  type SvgNode,
  themeOf,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { resultOf } from '../../../core/src/charts/testing/index.ts';
import { bleedOf } from './bleed.ts';
import { contentOf } from './content.ts';
import { stopsAtEdge } from './stops.ts';
import { fakeMeasurer, ready } from './testing.ts';

// A page of 210 by 297.
const FORMAT = 'a4-portrait';
const RED = '#ff0000';
const blockOf = (rect: Rect, content: ComputedBlock['content'], rotation = 0): ComputedBlock => ({
  ...{ id: 'one', rect, rotation, alt: null, group: null, content },
});
const plain = (x: number, y: number, width: number, height: number, rotation = 0) =>
  blockOf({ x, y, width, height }, { kind: 'shape', shape: 'rectangle', fill: RED }, rotation);
const grown = (block: ComputedBlock) =>
  bleedOf(block, FORMAT, 3).map(({ x, y, width, height }) => [x, y, width, height]);

test.each<[string, ComputedBlock, number[][]]>([
  ['the left', plain(0, 50, 40, 20), [[-3, 0, 43, 20]]],
  ['the right', plain(170, 50, 40, 20), [[0, 0, 43, 20]]],
  ['the top', plain(50, 0, 40, 20), [[0, -3, 40, 23]]],
  ['the bottom', plain(50, 277, 40, 20), [[0, 0, 40, 23]]],
  ['a corner', plain(0, 0, 40, 20), [[-3, -3, 43, 23]]],
  ['the whole page', plain(0, 0, 210, 297), [[-3, -3, 216, 303]]],
  ['almost the edge', plain(0.05, 50, 40, 20), [[-3.05, 0, 43.05, 20]]],
  ['a little more than the edge', plain(-1, 50, 40, 20), [[-2, 0, 42, 20]]],
])('a plain block that touches %s goes on to the end of the bleed', (_label, block, expected) => {
  expect(grown(block)).toEqual([expected[0]?.map((value) => expect.closeTo(value, 6))]);
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(false);
});
test.each<[string, ComputedBlock]>([
  ['is away from the edges', plain(1, 50, 40, 20)],
  ['already covers the bleed', plain(-3, 50, 40, 20)],
  ['is outside the page', plain(-40, 50, 40, 20)],
  ['is askew', plain(0, 50, 40, 20, 10)],
])('nothing is added to a block that %s', (_label, block) => {
  expect(grown(block)).toEqual([]);
});
test('no bleed, nothing to add nor to tell', () => {
  expect(bleedOf(plain(0, 0, 40, 20), FORMAT, 0)).toEqual([]);
  expect(stopsAtEdge(blockOf({ x: 0, y: 0, width: 9, height: 9 }, MAP), FORMAT, 0)).toBe(false);
});
test.each([
  // Its own top is on the right of the page, then at the bottom, then on the left.
  [90, plain(180, 50, 40, 20, 90), [0, -3, 40, 23]],
  [180, plain(50, 277, 40, 20, 180), [0, -3, 40, 23]],
  [270, plain(-10, 50, 40, 20, 270), [0, -3, 40, 23]],
])('a block turned by %i degrees grows on the side that is at the edge', (_angle, block, expected) => {
  expect(grown(block)).toEqual([expected.map((value) => expect.closeTo(value, 6))]);
});
test('a line goes on by its ends', () => {
  const line = blockOf({ x: 0, y: 50, width: 210, height: 10 }, { kind: 'shape', shape: 'line', fill: RED });
  const [box] = bleedOf(line, FORMAT, 3);
  expect([box?.x, box?.width]).toEqual([-3, 216]);
  expect(box?.height).toBeLessThan(0.4);
});

const kpi: BlockOf<'kpi'> = {
  ...{
    id: 'k',
    type: 'kpi',
    kind: 'figure',
    target: null,
    label: null,
    mode: 'auto',
    alt: null,
    group: null,
  },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
};
async function figure(skin: string, rect: Rect) {
  const theme = themeOf(skin, SKINS) ?? DEFAULT_THEME;
  const content = await contentOf(kpi, {
    ...{ rect, theme, grid: gridOf(FORMAT, 'standard'), measurer: fakeMeasurer().measurer },
    data: ready(resultOf({ grouping: { kind: 'none' }, points: [] })),
  });
  return { theme, block: blockOf(rect, content) };
}
// As `contentOf` draws them: a change of the panels that is not followed here fails.
const FULL = { x: 0, y: 0, width: 210, height: 297 };
test('the panel of the sober look grows on every side', async () => {
  const { theme, block } = await figure('sober@1', FULL);
  expect(bleedOf(block, FORMAT, 3)).toEqual([
    { x: -3, y: -3, width: 216, height: 303, fill: theme.colors.surface },
  ]);
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(false);
});
test('the panel and the band of the institutional look grow in their own colours, not at their round corners', async () => {
  const { theme, block } = await figure('institutional@1', FULL);
  const { surface, primary } = theme.colors;
  const [across, down, band, ...others] = bleedOf(block, FORMAT, 3);
  expect(others).toEqual([]);
  expect(across).toEqual({ x: -3, y: 1.5, width: 216, height: 294, fill: surface });
  expect(down).toEqual({ x: 1.5, y: -3, width: 207, height: 303, fill: surface });
  // Its corners are as high as it is: it only goes up, between them.
  expect(band).toMatchObject({ y: expect.closeTo(-3, 6), fill: primary });
  const { x = 0, width = 0, height = 0 } = band ?? {};
  expect([x + width / 2, height]).toEqual([expect.closeTo(105, 6), expect.closeTo(3 + x, 6)]);
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(false);
});
test('the rule of the editorial look goes up; at the sides, its words are at the edge, which is told', async () => {
  const top = await figure('editorial@1', { x: 20, y: 0, width: 80, height: 50 });
  expect(bleedOf(top.block, FORMAT, 3)).toEqual([
    {
      x: 0,
      y: expect.closeTo(-3, 6),
      width: 80,
      height: expect.closeTo(3.7, 1),
      fill: top.theme.colors.text,
    },
  ]);
  expect(stopsAtEdge(top.block, FORMAT, 3)).toBe(false);
  const left = await figure('editorial@1', { x: 0, y: 20, width: 80, height: 50 });
  expect(stopsAtEdge(left.block, FORMAT, 3)).toBe(true);
});
test('a plain part inside a drawing grows from its own place, cut by the drawing', () => {
  const rect = { x: 0, y: 0, width: 50, height: 40 };
  const cell = (x: number, y: number) => ({
    ...{ tag: 'rect' as const, attributes: { x, y, width: 20, height: 10, fill: RED }, children: [] },
  });
  const block = blockOf(rect, {
    ...{ kind: 'drawing', caption: [], drawingRect: { x: 0, y: 5, width: 50, height: 35 } },
    drawing: {
      tag: 'svg',
      attributes: { viewBox: '0 0 50 35' },
      children: [
        { tag: 'g', attributes: { transform: 'translate(-5 10)' }, children: [cell(0, 0), cell(30, 0)] },
        { tag: 'g', attributes: { transform: 'scale(2)' }, children: [cell(0, 0)] },
        { tag: 'rect', attributes: { x: 0, y: 0, width: 9, height: 9, fill: 'none' }, children: [] },
      ],
    },
  });
  expect(grown(block)).toEqual([[-3, 15, 18, 10]]);
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(true);
});

const shape = (tag: SvgNode['tag'], attributes: SvgNode['attributes'], ...children: SvgNode['children']) => ({
  ...{ tag, attributes, children },
});
test.each<[boolean, string, SvgNode]>([
  [true, 'a line', shape('line', { x1: 0, y1: 9, x2: 30, y2: 9, stroke: RED })],
  [
    true,
    'half of a thick line',
    shape('line', { x1: 1, y1: 9, x2: 1, y2: 19, stroke: RED, 'stroke-width': 2 }),
  ],
  [true, 'a circle', shape('circle', { cx: 4, cy: 9, r: 4, fill: RED })],
  [true, 'a curve', shape('path', { d: 'M9 1C-3 1 -3 9 9 9', fill: RED })],
  [true, 'a border', shape('rect', { x: 0, y: 9, width: 9, height: 9, fill: 'none', stroke: RED })],
  [
    true,
    'a scaled area',
    shape('g', { transform: 'scale(2)' }, shape('rect', { x: 0, y: 1, width: 9, height: 9 })),
  ],
  [true, 'a word', shape('text', { x: 0, y: 9, 'font-size': 3 }, 'Zone')],
  [false, 'a plain area, which goes on', shape('rect', { x: 0, y: 9, width: 9, height: 9, fill: RED })],
  [false, 'a line away from it', shape('line', { x1: 1, y1: 9, x2: 30, y2: 9, stroke: RED })],
  [false, 'what is not painted', shape('rect', { x: 0, y: 9, width: 9, height: 9, fill: 'none' })],
  [false, 'what the frame cuts whole', shape('circle', { cx: -9, cy: 9, r: 4, fill: RED })],
  [false, 'nothing', shape('g', {})],
])('%j: at the left edge, a drawing has %s', (expected, _label, node) => {
  const block = blockOf(
    { x: 0, y: 20, width: 50, height: 40 },
    {
      ...{ kind: 'drawing', caption: [], drawingRect: { x: 0, y: 0, width: 50, height: 40 } },
      drawing: shape('svg', { viewBox: '0 0 50 40' }, node),
    },
  );
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(expected);
});

const MAP: ComputedBlock['content'] = {
  ...{ kind: 'map', files: { pdf: 'map', svg: null }, background: '#dfe7ec' },
};
test.each<[boolean, string, Rect]>([
  [true, 'touches the edge', { x: 0, y: 50, width: 40, height: 20 }],
  [true, 'goes a little beyond', { x: -1, y: 50, width: 40, height: 20 }],
  [false, 'covers the bleed', { x: -3, y: 50, width: 40, height: 20 }],
  [false, 'is away from the edges', { x: 5, y: 50, width: 40, height: 20 }],
])('a map cannot grow: %s that it stops there when it %s', (expected, _label, rect) => {
  expect(bleedOf(blockOf(rect, MAP), FORMAT, 3)).toEqual([]);
  expect(stopsAtEdge(blockOf(rect, MAP), FORMAT, 3)).toBe(expected);
});
test.each<[boolean, number, Rect]>([
  [true, 5, { x: 0, y: 100, width: 120, height: 40 }],
  [true, -1, { x: -2, y: 100, width: 120, height: 40 }],
  [true, 45, { x: 187, y: 100, width: 20, height: 20 }],
  // Its top crosses the page within the bleed, its corners being further.
  [true, 0.3, { x: -10, y: -1, width: 230, height: 40 }],
  // Beyond the bleed, or away from the edge.
  [false, 5, { x: -6, y: 100, width: 120, height: 40 }],
  [false, 5, { x: 20, y: 100, width: 120, height: 40 }],
  // A ribbon across a corner of the page.
  [false, 45, { x: 130, y: 30, width: 120, height: 10 }],
])('%j: a plain area turned askew cannot go on, by %d degrees', (expected, rotation, rect) => {
  const block = { ...plain(0, 0, 0, 0), rect, rotation };
  expect(bleedOf(block, FORMAT, 3)).toEqual([]);
  expect(stopsAtEdge(block, FORMAT, 3)).toBe(expected);
});
test('a text has no background: nothing stops at the edge', () => {
  const text = blockOf({ x: 0, y: 0, width: 40, height: 20 }, { kind: 'text', paragraphs: [] });
  expect(bleedOf(text, FORMAT, 3)).toEqual([]);
  expect(stopsAtEdge(text, FORMAT, 3)).toBe(false);
});
