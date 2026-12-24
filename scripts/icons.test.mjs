import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync } from 'node:zlib';
import { filesOf, iconsOf } from './icons.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const json = (path) => JSON.parse(read(path));
const wheel = { name: 'Roue', keywords: ['vélo'] };
const path = ['path', { d: 'M4 6a.5.5 0 0 1 .053-.754l3.1 2.3' }];

test('keeps each drawing as it is, sorted by id, without the root or a colour', () => {
  const circle = ['circle', { cx: '18.5', cy: '17.5', r: '3.5' }];
  const icons = iconsOf({ wheel, arc: { name: 'Arc', keywords: [] } }, { wheel: [circle], arc: [path] });
  assert.deepEqual(icons, [
    { id: 'arc', name: 'Arc', keywords: [], nodes: [{ tag: 'path', attributes: path[1], children: [] }] },
    {
      ...{ id: 'wheel', ...wheel },
      nodes: [{ tag: 'circle', attributes: { cx: 18.5, cy: 17.5, r: 3.5 }, children: [] }],
    },
  ]);
});
test('draws a disc as its ring and a point, which a line of any colour fills', () => {
  const disc = ['circle', { cx: '5', cy: '6.5', r: '1', fill: 'currentColor' }];
  const [{ nodes }] = iconsOf({ wheel }, { wheel: [disc] });
  assert.deepEqual(nodes, [
    { tag: 'circle', attributes: { cx: 5, cy: 6.5, r: 1 }, children: [] },
    { tag: 'path', attributes: { d: 'M5 6.5h.01' }, children: [] },
  ]);
});
test('takes the drawing written in the list before that of the package', () => {
  const [{ nodes }] = iconsOf({ wheel: { ...wheel, drawing: [path] } }, { wheel: [] });
  assert.equal(nodes[0].tag, 'path');
});
for (const [title, drawings] of [
  ['that the package does not hold', {}],
  ['without a line', { wheel: [] }],
  ['that cleanSvg refuses', { wheel: [['path', { ...path[1], opacity: '0.5' }]] }],
  ['with a colour of its own', { wheel: [['path', { ...path[1], stroke: '#ff0000' }]] }],
  ['with a filled shape', { wheel: [['path', { ...path[1], fill: 'currentColor' }]] }],
  ['with a disc too large for a line', { wheel: [['circle', { r: '4', fill: 'currentColor' }]] }],
]) {
  test(`refuses a drawing ${title}, and names it`, () => {
    assert.throws(() => iconsOf({ wheel }, drawings), /wheel/);
  });
}
test('gives the committed files', () => {
  for (const [file, content] of Object.entries(filesOf())) assert.equal(content, read(file), file);
});
test('chooses 300 pictograms at most, within 45 KB', () => {
  const { icons } = json('packages/app/src/icons/data.json');
  assert.ok(icons.length > 200 && icons.length <= 300);
  assert.ok(brotliCompressSync(read('packages/app/src/icons/data.json')).length <= 45_000);
});
test('carries the notices of the installed package with the drawings', () => {
  const { notice } = json('packages/app/src/icons/data.json');
  const { version } = json('node_modules/lucide-static/package.json');
  assert.ok(notice.includes(`lucide-static ${version}`));
  assert.ok(notice.endsWith(read('node_modules/lucide-static/LICENSE')));
  for (const text of ['ISC License', 'Lucide Icons and Contributors', 'The MIT License (MIT)', 'Cole Bemis'])
    assert.ok(notice.includes(text), text);
});
// The script draws from icon-nodes.json, which does not hold the root.
test('finds in each file of the package the root that the script gives', () => {
  for (const id of Object.keys(json('scripts/icons.json'))) {
    const [svg] = /<svg[^>]*>/.exec(read(`node_modules/lucide-static/icons/${id}.svg`));
    const attributes = [...svg.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => `${name}=${value}`);
    assert.deepEqual(attributes.slice(2), [
      ...['width=24', 'height=24', 'viewBox=0 0 24 24', 'fill=none', 'stroke=currentColor', 'stroke-width=2'],
      ...['stroke-linecap=round', 'stroke-linejoin=round'],
    ]);
  }
});
