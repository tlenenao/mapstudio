import type { ComputedBlock, ComputedPage, Rect } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { type Layer, layersOf } from './layers.ts';

const CONTENT = {
  map: { kind: 'map', files: { pdf: 'file', svg: null }, background: '#eeeeee' },
  missing: { kind: 'map', files: { pdf: null, svg: null }, background: '#eeeeee' },
  text: { kind: 'text', paragraphs: [] },
  rectangle: { kind: 'shape', shape: 'rectangle', fill: '#112233' },
  line: { kind: 'shape', shape: 'line', fill: '#112233' },
} satisfies Record<string, ComputedBlock['content']>;
type Kind = keyof typeof CONTENT;
type Box = [x: number, y: number, width: number, height: number];

const block = (id: string, kind: Kind, [x, y, width, height]: Box, rotation = 0): ComputedBlock => ({
  id,
  rect: { x, y, width, height },
  rotation,
  alt: null,
  content: CONTENT[kind],
});
const pageOf = (...blocks: ComputedBlock[]): ComputedPage => ({
  title: 'Page 1',
  format: 'a4-portrait',
  blocks,
});
const above = (...blocks: ComputedBlock[]) => {
  const { layer, conflicts } = layersOf(pageOf(...blocks));
  expect([...layer.keys()]).toEqual(blocks.map(({ id }) => id));
  return { above: [...layer].filter(([, layer]) => layer === 'above').map(([id]) => id), conflicts };
};

const M1 = block('m1', 'map', [10, 10, 50, 50]);
const M2 = block('m2', 'map', [70, 10, 50, 50]);

test('a block over a map, or over a block that is over a map, goes above', () => {
  const title = block('title', 'text', [20, 20, 60, 10]);
  const badge = block('badge', 'rectangle', [62, 22, 5, 5]);
  const far = block('far', 'text', [10, 100, 60, 10]);
  expect(above(M1, title, badge, far)).toEqual({ above: ['title', 'badge'], conflicts: [] });
  expect(above(title, badge, far, M1)).toEqual({ above: [], conflicts: [] });
});
test.each<[string, Box, string[], string[]]>([
  ['the second', [65, 20, 20, 5], [], []],
  ['the first', [40, 20, 25, 5], ['between'], []],
  ['both', [40, 20, 40, 5], ['between'], ['between']],
])('a block between two maps that touches %s', (_, box, expected, conflicts) => {
  expect(above(M1, block('between', 'text', box), M2)).toEqual({ above: expected, conflicts });
});
test('a map over a block that is above only through another block is a conflict too', () => {
  const first = block('first', 'text', [40, 20, 25, 5]);
  const second = block('second', 'text', [62, 20, 20, 5]);
  expect(above(M1, first, second, M2)).toEqual({ above: ['first', 'second'], conflicts: ['second'] });
});
test('two maps, one over the other, are in their order', () => {
  expect(above(M1, block('inset', 'map', [40, 40, 30, 30]))).toEqual({ above: [], conflicts: [] });
});
test('a map without a file is an ordinary block', () => {
  const missing = block('missing', 'missing', [40, 20, 40, 5]);
  expect(above(missing, block('t', 'text', [42, 21, 5, 2]))).toEqual({ above: [], conflicts: [] });
  expect(above(M1, missing)).toEqual({ above: ['missing'], conflicts: [] });
});
test('blocks that share an edge do not cover each other, whatever the rounding', () => {
  expect(above(M1, block('snapped', 'text', [60, 10, 10, 50]), M2)).toEqual({ above: [], conflicts: [] });
  const map = block('map', 'map', [0.1, 0, 0.2, 5]);
  expect(0.1 + 0.2).not.toBe(0.3);
  expect(above(map, block('t', 'text', [0.3, 0, 5, 5]))).toEqual({ above: [], conflicts: [] });
  expect(above(map, block('t', 'text', [0.28, 0, 5, 5]))).toEqual({ above: ['t'], conflicts: [] });
  // Less than what can be seen, on both sides.
  expect(above(M1, block('t', 'text', [59.995, 10, 10.01, 50]), M2)).toEqual({ above: [], conflicts: [] });
});
test('a line is as thick as it is painted, whatever its block', () => {
  // 1 pt, in the middle of its block and along its longer side.
  expect(above(M1, block('t', 'line', [10, 55, 60, 12]))).toEqual({ above: [], conflicts: [] });
  expect(above(M1, block('t', 'line', [55, 10, 12, 60]))).toEqual({ above: [], conflicts: [] });
  expect(above(M1, block('t', 'line', [10, 53.7, 60, 12]))).toEqual({ above: ['t'], conflicts: [] });
  // Also in a block that is thinner: it is not cut.
  expect(above(M1, block('t', 'line', [10, 60, 60, 0.1]))).toEqual({ above: ['t'], conflicts: [] });
  expect(above(M1, block('t', 'line', [10, 60.2, 60, 0.1]))).toEqual({ above: [], conflicts: [] });
  expect(above(M1, block('t', 'line', [59.9, 10, 0.3, 60]))).toEqual({ above: ['t'], conflicts: [] });
});
test('a turned block is compared as it is painted', () => {
  // Across the first map once turned, beside it before.
  expect(above(M1, block('t', 'text', [61, 30, 60, 4], 90)).above).toEqual([]);
  expect(above(M1, block('t', 'line', [40, 64, 60, 4], 90)).above).toEqual([]);
  expect(above(M1, block('t', 'line', [20, 64, 60, 4], 90)).above).toEqual(['t']);
  // Its bounding box covers the corner of the map, not the block itself.
  expect(above(M1, block('t', 'text', [43, 59, 40, 4], -45)).above).toEqual([]);
  expect(above(block('m', 'map', [10, 10, 50, 50], 45), block('t', 'text', [11, 11, 5, 5])).above).toEqual(
    [],
  );
});

// Numbers of a fixed sequence (mulberry32).
function randomOf(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below;
  };
}
type Point = [x: number, y: number];
// 1 pt.
const lineIn = ({ x, y, width, height }: Rect): Rect => {
  const [w, h] = width >= height ? [width, 25.4 / 72] : [25.4 / 72, height];
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h };
};
// The model: is this point of the page painted by this block?
function covers({ rect: whole, rotation, content }: ComputedBlock, [px, py]: Point): boolean {
  const rect = content.kind === 'shape' && content.shape === 'line' ? lineIn(whole) : whole;
  const angle = (-rotation * Math.PI) / 180;
  const dx = px - (rect.x + rect.width / 2);
  const dy = py - (rect.y + rect.height / 2);
  const x = dx * Math.cos(angle) - dy * Math.sin(angle);
  const y = dx * Math.sin(angle) + dy * Math.cos(angle);
  return Math.abs(x) < rect.width / 2 && Math.abs(y) < rect.height / 2;
}
const PASS = { below: 0, map: 1, above: 2 };
// Three passes, one after the other, show at this point the same blocks in the same order as the page.
function sameAt(page: ComputedPage, layer: ReadonlyMap<string, Layer>, point: Point): boolean {
  const passes = page.blocks
    .filter((block) => covers(block, point))
    .map(({ id, content }) =>
      content.kind === 'map' && content.files.pdf !== null ? PASS.map : PASS[layer.get(id) as Layer],
    );
  return passes.every((pass, i) => i === 0 || pass >= (passes[i - 1] as number));
}
const KINDS: Kind[] = ['map', 'map', 'text', 'rectangle', 'missing', 'text'];

test('says there is a conflict exactly when no choice of layers shows the page', () => {
  const random = randomOf(1);
  const SIZE = 8;
  // Rectangles on whole numbers, without lines: the centres of the cells tell everything, and many edges are shared.
  const points = Array.from(
    { length: SIZE * SIZE },
    (_, i): Point => [(i % SIZE) + 0.5, Math.floor(i / SIZE) + 0.5],
  );
  const seen = { conflict: 0, above: 0 };
  for (let run = 0; run < 2000; run++) {
    const page = pageOf(
      ...Array.from({ length: 3 + Math.floor(random(5)) }, (_, i) => {
        const [x, y] = [Math.floor(random(SIZE - 1)), Math.floor(random(SIZE - 1))];
        const size = (from: number) => 1 + Math.floor(random(Math.min(5, SIZE - from)));
        return block(`b${i}`, KINDS[Math.floor(random(KINDS.length))] as Kind, [x, y, size(x), size(y)]);
      }),
    );
    const same = (layer: ReadonlyMap<string, Layer>) => points.every((point) => sameAt(page, layer, point));
    const { layer, conflicts } = layersOf(page);
    const possible = Array.from({ length: 2 ** page.blocks.length }, (_, choice) =>
      same(new Map(page.blocks.map(({ id }, i) => [id, (choice >> i) & 1 ? 'above' : 'below']))),
    ).includes(true);
    expect(conflicts.length === 0, JSON.stringify(page)).toBe(possible);
    if (possible) expect(same(layer), JSON.stringify(page)).toBe(true);
    if (!possible) seen.conflict++;
    if ([...layer.values()].includes('above')) seen.above++;
  }
  expect(seen.conflict).toBeGreaterThan(100);
  expect(seen.above).toBeGreaterThan(300);
});
test('shows the same page with blocks turned at any angle', () => {
  const random = randomOf(2);
  let checked = 0;
  for (let run = 0; run < 300; run++) {
    const page = pageOf(
      ...Array.from({ length: 2 + Math.floor(random(6)) }, (_, i) =>
        block(
          `b${i}`,
          [...KINDS, 'line' as const][Math.floor(random(KINDS.length + 1))] as Kind,
          [random(80), random(80), 1 + random(50), 1 + random(50)],
          random(3) < 1 ? 0 : random(360) - 180,
        ),
      ),
    );
    const { layer, conflicts } = layersOf(page);
    // Without the blocks in conflict, which stop the export.
    const rest = { ...page, blocks: page.blocks.filter(({ id }) => !conflicts.includes(id)) };
    for (let p = 0; p < 200; p++)
      if (!sameAt(rest, layer, [random(130), random(130)])) throw new Error(JSON.stringify(page));
    if ([...layer.values()].includes('above')) checked++;
  }
  expect(checked).toBeGreaterThan(50);
});
