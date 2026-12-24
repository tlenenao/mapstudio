import { expect, test } from 'vitest';
import type { SvgNode } from '../schema/index.ts';
import { svgToString } from './svg.ts';

const text = (content: string): SvgNode => ({
  tag: 'text',
  attributes: { x: 1, fill: '#000000' },
  children: [content],
});
test('writes elements, attributes and escaped text', () => {
  expect(svgToString(text('<a> & "b"'))).toBe('<text x="1" fill="#000000">&lt;a&gt; &amp; "b"</text>');
  expect(
    svgToString({
      tag: 'g',
      attributes: {},
      children: [{ tag: 'rect', attributes: { x: 0 }, children: [] }],
    }),
  ).toBe('<g><rect x="0"/></g>');
});
test('an attribute cannot be closed by its value', () => {
  const node = { tag: 'path', attributes: { d: '"/><script>&' }, children: [] } as SvgNode;
  expect(svgToString(node)).toBe('<path d="&quot;/&gt;&lt;script&gt;&amp;"/>');
});
test('removes what XML refuses, even escaped', () => {
  expect(svgToString(text('a\u0000\u0008\u001b\u0085b\uffff\ufffec\td'))).toContain('>abc\td<');
  expect(svgToString(text('x\ud800y')).isWellFormed()).toBe(true);
});
