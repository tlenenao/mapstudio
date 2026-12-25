import { expect, test } from 'vitest';
import {
  type ComputedBlock,
  type ComputedDocument,
  DEFAULT_THEME,
  exportWarningsOf,
  remotePictureMap,
} from '../index.ts';

const mapOf = (id: string): ComputedBlock => ({
  ...{ id, rect: { x: 0, y: 0, width: 9, height: 9 }, rotation: 0, alt: null },
  content: { kind: 'map', files: { pdf: 'pdf', svg: id }, background: '#ffffff' },
});
const documentOf = (...drawings: string[]): ComputedDocument => ({
  ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME },
  pages: [{ title: 'Page 1', format: 'a4-portrait', blocks: drawings.map((_, i) => mapOf(`m${i}`)) }],
  files: drawings.map((svg, i) => ({
    id: `m${i}`,
    type: 'image/svg+xml' as const,
    base64: new Uint8Array(Array.from(svg, (char) => char.charCodeAt(0))).toBase64(),
  })),
  metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1, sources: [], dataDate: null },
});
const citing = (inside: string) =>
  remotePictureMap(documentOf('<svg/>', `<svg xmlns="http://www.w3.org/2000/svg">${inside}</svg>`));

test.each([
  '<image href="https://map.example/tile.png"/>',
  "<image width='9'\n xlink:href = '//map.example/tile.png'/>",
  '<image href="tile.png">\n</image>',
  '<image href=" /tile.png"/>',
  '<filter><feImage href="https://map.example/tile.png"/></filter>',
  '<svg:image xlink:href="https://map.example/tile.png"/>',
  // Either address can be the one that is read.
  '<image href="data:image/png;base64,AA==" xlink:href="https://map.example/tile.png"/>',
  '<image aria-label="a > b" href="https://map.example/tile.png"/>',
  `<image aria-label='href="#a"' href="https://map.example/tile.png"/>`,
  '<é:image xlink:href="https://map.example/tile.png"/>',
  '<!-- a --><image href="https://map.example/tile.png"/><!-- b -->',
  '<image href="data:image/png;base64,AA=="/><image href="https://map.example/tile.png"/>',
])('a map that takes a picture from elsewhere is named: %s', (inside) => {
  expect(citing(inside)).toBe('m1');
});
test.each([
  '<image href="data:image/png;base64,AA=="/>',
  '<image xlink:href="DATA:image/png;base64,AA=="/>',
  '<image href="\n data:image/png;base64,AA=="/>',
  '<filter><feImage href="#shape"/></filter>',
  '<image width="9"/>',
  // Nothing is asked for: no picture is missing.
  '<a href="https://map.example/"><text>href="https://map.example/"</text></a>',
  '<!-- <image href="https://map.example/tile.png"/> -->',
  '<style><![CDATA[ <image href="https://map.example/tile.png"/> ]]></style>',
  '<imageless href="https://map.example/"/>',
  `<image aria-label='href="https://map.example/"' href="#a"/>`,
])('a map that holds all its pictures is not: %s', (inside) => {
  expect(citing(inside)).toBeNull();
});
test('a page without a drawing has none', () => {
  expect(remotePictureMap(documentOf())).toBeNull();
});
test('the warnings of a file are read from its header, and no other word', () => {
  expect(exportWarningsOf(null)).toEqual([]);
  expect(exportWarningsOf('transparency-shift')).toEqual(['transparency-shift']);
  expect(exportWarningsOf('gradient-rasterized,transparency-shift')).toEqual([
    'gradient-rasterized',
    'transparency-shift',
  ]);
  expect(exportWarningsOf('hidden-content')).toEqual(['hidden-content']);
  expect(exportWarningsOf('secret detail, transparency-shift')).toEqual(['transparency-shift']);
});
// From outside, and as heavy as it can be: read in one pass.
test.each([
  ['a picture', `<image href="data:image/png;base64,${'A'.repeat(4_000_000)}"/>`],
  ['tags without an end', '<image '.repeat(500_000)],
  ['comments without an end', '<!--'.repeat(1_000_000)],
  ['spaces', `<image ${' '.repeat(4_000_000)}`],
  ['a name', `<image ${'a'.repeat(4_000_000)}`],
  ['a prefix', `<${'a'.repeat(4_000_000)}`],
  ['a value without an end', `<image href="${"'".repeat(4_000_000)}`],
])('a heavy file does not hold the page: %s', (_label, inside) => {
  const start = performance.now();
  expect(citing(inside)).toBeNull();
  expect(performance.now() - start).toBeLessThan(2000);
});
