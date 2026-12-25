import { expect, test } from 'vitest';
import { type SvgNode, svgNodeSchema } from '../schema/index.ts';
import { paintNodes } from './index.ts';

const BOX = { width: 100, height: 50 };
const valid = (nodes: SvgNode[]) => nodes.every((node) => svgNodeSchema.safeParse(node).success);

test('a solid colour is one rectangle', () => {
  expect(paintNodes({ kind: 'solid', color: '#1f5a96' }, BOX)).toEqual([
    { tag: 'rect', attributes: { x: 0, y: 0, width: 100, height: 50, fill: '#1f5a96' }, children: [] },
  ]);
});
test.each([
  ['down', 'y', 'height', 50],
  ['right', 'x', 'width', 100],
] as const)('a gradient %s is 48 solid bands without a gap', (direction, start, size, length) => {
  const nodes = paintNodes({ kind: 'gradient', from: '#000000', to: '#ff8000', direction }, BOX);
  expect(nodes).toHaveLength(48);
  expect(valid(nodes)).toBe(true);
  expect(nodes[0]?.attributes).toMatchObject({ x: 0, y: 0, fill: '#000000' });
  expect(nodes[47]?.attributes.fill).toBe('#ff8000');
  const end = (node: SvgNode) => Number(node.attributes[start]) + Number(node.attributes[size]);
  nodes.slice(1).forEach((node, i) => {
    // Its left edge has a whole band beneath it.
    expect(end(nodes[i] as SvgNode)).toBeCloseTo(
      end(nodes[i + 1] as SvgNode) - (i < 46 ? length / 48 : 0),
      9,
    );
    expect(end(nodes[i] as SvgNode)).toBeGreaterThan(Number(node.attributes[start]) + length / 96);
  });
  expect(end(nodes[47] as SvgNode)).toBeCloseTo(length, 9);
});
test('the bands of a tiny box stay inside it', () => {
  const paint = { kind: 'gradient', from: '#ffffff', to: '#000000', direction: 'right' } as const;
  for (const { attributes } of paintNodes(paint, { width: 0.1, height: 1 }))
    expect(Number(attributes.x) + Number(attributes.width)).toBeLessThanOrEqual(0.1 + 1e-9);
});
test.each(['lines', 'dots'] as const)('a pattern of %s is one path inside the box', (pattern) => {
  for (const box of [BOX, { width: 2000, height: 2000 }, { width: 1, height: 1 }]) {
    const nodes = paintNodes({ kind: 'pattern', pattern, color: '#b4470f' }, box);
    expect(nodes).toHaveLength(1);
    expect(valid(nodes)).toBe(true);
    const { d, stroke, 'stroke-width': thickness = 0 } = nodes[0]?.attributes ?? {};
    expect(stroke).toBe('#b4470f');
    const rows = [...String(d).matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)/g)].map((row) =>
      row.slice(1).map(Number),
    );
    expect(rows.length > 0).toBe(box.width > 1);
    for (const [x = 0, y = 0, length = 0] of rows) {
      expect(y - thickness / 2).toBeGreaterThanOrEqual(0);
      expect(y + thickness / 2).toBeLessThanOrEqual(box.height);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + length).toBeLessThanOrEqual(box.width + 1e-9);
    }
  }
});
test('each pattern, exactly', () => {
  const pattern = (kind: 'lines' | 'dots') =>
    paintNodes({ kind: 'pattern', pattern: kind, color: '#b4470f' }, { width: 7, height: 5 });
  const common = { fill: 'none', stroke: '#b4470f' };
  expect(pattern('lines')).toEqual([
    { tag: 'path', attributes: { ...common, d: 'M0 1.5h7M0 3.5h7', 'stroke-width': 0.4 }, children: [] },
  ]);
  // Without round caps, a dash that has no length draws nothing.
  const dots = { 'stroke-width': 1, 'stroke-linecap': 'round', 'stroke-dasharray': '0 3' };
  expect(pattern('dots')).toEqual([
    { tag: 'path', attributes: { ...common, ...dots, d: 'M2 2.5h4.5' }, children: [] },
  ]);
});
