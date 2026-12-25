import { describe, expect, test } from 'vitest';
import {
  computedDocumentSchema,
  DEFAULT_THEME,
  type SvgNode,
  svgNodeSchema,
  withinLimits,
} from '../schema/index.ts';
import { cleanSvg, type RawNode, type SvgProblem } from './index.ts';

const raw = (
  tag: string,
  attributes: Record<string, string> = {},
  children: (RawNode | string)[] = [],
): RawNode => ({ tag, attributes, children });
const SVG = 'http://www.w3.org/2000/svg';
const svg = (...children: (RawNode | string)[]) => raw('svg', { viewBox: '0 0 10 10' }, children);
const path = (attributes: Record<string, string> = {}) => raw('path', { d: 'M0 0h1', ...attributes });
const nested = (levels: number, inside: RawNode): RawNode =>
  levels === 0 ? inside : raw('g', {}, [nested(levels - 1, inside)]);

function read(root: RawNode) {
  const result = cleanSvg(root);
  if ('problem' in result) throw new Error(result.problem);
  expect(svgNodeSchema.safeParse(result.drawing).success).toBe(true);
  return result;
}
const childrenOf = (...children: (RawNode | string)[]) => read(svg(...children)).drawing.children;
const first = (...children: (RawNode | string)[]) => childrenOf(...children)[0] as SvgNode;
const problemOf = (...children: (RawNode | string)[]) => cleanSvg(svg(...children));

test('nothing unknown comes through', () => {
  const { drawing } = cleanSvg(
    raw('svg', { onload: 'alert(1)' }, [raw('path', { d: 'M0 0h1', onclick: 'x', fill: 'red' })]),
  ) as { drawing: SvgNode };
  expect(drawing.attributes).not.toHaveProperty('onload');
  expect(drawing.children).toEqual([
    { tag: 'path', attributes: { d: 'M0 0h1', fill: '#ff0000' }, children: [] },
  ]);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
});
test('says what it left out, once', () => {
  const left = read(
    svg(
      raw('title', {}, ['A']),
      raw('desc', {}, ['B']),
      raw('metadata', {}, [raw('rdf:RDF', { 'rdf:href': 'https://data.example/' })]),
      raw('sodipodi:namedview'),
      path({ onclick: 'x', id: 'a', 'data-name': 'b' }),
    ),
  );
  expect(left.ignored).toEqual(['text', 'script']);
  expect(left.drawing.children).toEqual([path()]);
  expect(read(svg('\n  ', path(), '\n')).ignored).toEqual([]);
});

describe('refuses, with the reason', () => {
  const cases: [string, SvgProblem, RawNode[]][] = [
    ['a script', 'script', [raw('script', {}, ['alert(1)'])]],
    ['a script in the definitions', 'script', [raw('defs', {}, [raw('script')])]],
    ['a script with a prefix', 'script', [raw('x:script')]],
    ['a javascript address', 'script', [raw('a', { href: 'javascript:alert(1)' })]],
    ['a hidden javascript address', 'script', [raw('use', { 'xlink:href': ' java\n\tScript:alert(1)' })]],
    ['a foreign object', 'external', [raw('foreignObject')]],
    ['a link', 'external', [raw('a', { href: '#a' }, [path()])]],
    ['an external use', 'external', [raw('use', { href: 'https://data.example/a.svg#b' })]],
    ['a use of data', 'external', [raw('use', { href: 'data:image/svg+xml,x' })]],
    ['a use of nothing', 'external', [raw('use', { href: '#constructor' })]],
    ['a use without an address', 'external', [raw('use')]],
    ['an external paint', 'external', [path({ fill: 'url(https://data.example/a#b)' })]],
    ['an external background', 'external', [path({ style: 'background:url(https://data.example/a.png)' })]],
    [
      'an external background image',
      'external',
      [path({ style: "background-image: url( 'https://data.example/a.png')" })],
    ],
    ['an external filter', 'external', [path({ filter: 'url(https://data.example/a.svg#b)' })]],
    ['an external sheet', 'external', [raw('style', {}, ['@import url(https://data.example/a.css);'])]],
    ['a gradient', 'gradient', [raw('linearGradient', { id: 'a' }), path({ fill: 'url(#a)' })]],
    [
      'a gradient in a style',
      'gradient',
      [raw('radialGradient', { id: 'A' }), path({ style: "stroke:url('#A')" })],
    ],
    ['a pattern', 'too-complex', [raw('pattern', { id: 'a' }), path({ fill: 'url("#a")' })]],
    ['a clip', 'clip', [raw('g', { 'clip-path': 'url(#a)' }, [path()])]],
    ['a mask', 'clip', [path({ style: 'mask:url(#a)' })]],
    ['an image', 'image', [raw('image', { href: 'https://data.example/a.png' })]],
    ['an embedded image', 'image', [raw('image', { href: 'data:image/png;base64,x' })]],
    ['partial opacity', 'opacity', [path({ style: 'fill:#0a0;opacity:.5' })]],
    ['partial fill opacity', 'opacity', [path({ 'fill-opacity': '50%' })]],
    ['a translucent colour', 'opacity', [path({ fill: 'rgba(0, 0, 0, 0.5)' })]],
    ['an opacity that is not a number', 'opacity', [path({ fill: 'rgba(0,0,0,x)' })]],
    ['a translucent hexadecimal colour', 'opacity', [path({ fill: '#0008' })]],
    ['a text', 'text', [raw('text', {}, ['A'])]],
    ['a filter', 'too-complex', [path({ filter: 'url(#a)' })]],
    ['a marker', 'too-complex', [path({ 'marker-end': 'url(#a)' })]],
    ['an animation', 'too-complex', [raw('circle', { r: '1' }, [raw('animate')])]],
    ['an unknown element', 'too-complex', [raw('constructor')]],
    ['a shape with a prefix', 'too-complex', [raw('x:path', { d: 'M0 0' })]],
    ['a sheet with the prefix of SVG', 'too-complex', [raw('svg:style', {}, ['.a{fill:red}'])]],
    ['a choice with the prefix of SVG', 'too-complex', [raw('svg:switch')]],
    ['another prefix of SVG', 'too-complex', [raw('g', { 'xmlns:v': SVG }, [raw('v:switch')])]],
    ['another prefix of SVG, on the element', 'too-complex', [raw('v:style', { 'xmlns:v': SVG })]],
    ['a blend', 'too-complex', [path({ style: 'mix-blend-mode:multiply' })]],
    ['a stroke that does not scale', 'too-complex', [path({ 'vector-effect': 'non-scaling-stroke' })]],
    ['another origin', 'too-complex', [path({ 'transform-origin': '1 1' })]],
    ['a part for some languages', 'too-complex', [path({ systemLanguage: 'fr' })]],
    ['a background', 'too-complex', [path({ style: 'background:red' })]],
    ['a background image', 'too-complex', [path({ style: 'background-image:url(#a)' })]],
    [
      'an opacity inherited by a painted shape',
      'opacity',
      [raw('g', { fill: 'none', 'fill-opacity': '.5' }, [path({ fill: 'red' })])],
    ],
    ['a translucent stroke', 'opacity', [path({ stroke: 'red', 'stroke-opacity': '.5' })]],
    ['a compound selector', 'too-complex', [raw('style', {}, ['.a .b{fill:red}'])]],
    ['a selector of elements', 'too-complex', [raw('style', {}, ['path{fill:red}'])]],
    ['a rule for some screens', 'too-complex', [raw('style', {}, ['@media print{.a{fill:red}}'])]],
    ['a sheet for some screens', 'too-complex', [raw('style', { media: 'print' }, ['.a{fill:red}'])]],
    ['an escape in a style', 'too-complex', [path({ style: 'fi\\6cl:red' })]],
    ['a priority in a style', 'too-complex', [path({ style: 'fill:red!important' })]],
    ['a transform in a style', 'too-complex', [path({ style: 'transform:scale(2)' })]],
    ['a colour of the system', 'too-complex', [path({ fill: 'ButtonText' })]],
    ['a percentage', 'too-complex', [raw('rect', { width: '100%', height: '1' })]],
    ['a relative unit', 'too-complex', [raw('rect', { width: '1em', height: '1' })]],
    ['an unknown rule for holes', 'not-svg', [path({ 'fill-rule': 'odd' })]],
    ['corners without a limit', 'not-svg', [path({ stroke: 'red', 'stroke-miterlimit': 'a' })]],
    ['a limit of corners under 1', 'not-svg', [path({ stroke: 'red', 'stroke-miterlimit': '0.5' })]],
    [
      'a limit of corners beyond the schema',
      'too-complex',
      [path({ stroke: 'red', 'stroke-miterlimit': '101' })],
    ],
    [
      'shifted dashes',
      'too-complex',
      [path({ stroke: 'red', 'stroke-dasharray': '1', 'stroke-dashoffset': '1' })],
    ],
    ['scaled dashes', 'too-complex', [path({ stroke: 'red', 'stroke-dasharray': '1', pathLength: '1' })]],
    ['a stroke under the fill', 'too-complex', [path({ stroke: 'red', 'paint-order': 'stroke' })]],
    ['a drawing in the drawing', 'too-complex', [raw('svg')]],
    ['a use of a symbol', 'too-complex', [raw('symbol', { id: 'a' }), raw('use', { href: '#a' })]],
    ['NaN in a path', 'not-svg', [path({ d: 'M0 0L1 NaN' })]],
    ['unknown letters in a path', 'not-svg', [path({ d: 'M0 0 k1' })]],
    ['NaN in a length', 'not-svg', [raw('circle', { r: 'NaN' })]],
    ['a negative radius', 'not-svg', [raw('circle', { r: '-1' })]],
    ['a huge number', 'not-svg', [raw('circle', { cx: '1e999', r: '1' })]],
    ['half a point', 'not-svg', [raw('polygon', { points: '0,0 1' })]],
    ['letters in points', 'not-svg', [raw('polygon', { points: '0,0 a,1' })]],
    ['an unknown transform', 'not-svg', [path({ transform: 'spin(3)' })]],
    ['a transform that lacks a number', 'not-svg', [path({ transform: 'matrix(1 0 0 1 0)' })]],
    ['an unclosed transform', 'not-svg', [path({ transform: 'scale(2' })]],
  ];
  test.each(cases)('%s: %s', (_, problem, children) => {
    expect(problemOf(...children)).toEqual({ problem });
  });
  test('a root that is not a drawing', () => {
    expect(cleanSvg(raw('svg:svg', { 'xmlns:svg': SVG }))).toEqual({ problem: 'too-complex' });
    expect(cleanSvg(raw('svg', { viewBox: '0 0 1 1', preserveAspectRatio: 'none' }))).toEqual({
      problem: 'too-complex',
    });
    expect(cleanSvg(raw('html'))).toEqual({ problem: 'not-svg' });
    expect(cleanSvg(raw('svg', { xmlns: 'https://data.example/' }))).toEqual({ problem: 'not-svg' });
    expect(cleanSvg(raw('svg', { viewBox: '0 0 0 10' }))).toEqual({ problem: 'not-svg' });
    expect(cleanSvg(raw('svg', { viewBox: '0 0 10' }))).toEqual({ problem: 'not-svg' });
    expect(cleanSvg(raw('svg', { transform: 'scale(2)' }))).toEqual({ problem: 'too-complex' });
    expect(cleanSvg(raw('svg', { viewBox: '0 0 1 1', preserveAspectRatio: 'xMidYMid slice' }))).toEqual({
      problem: 'too-complex',
    });
  });
});

describe('limits', () => {
  const complex = { problem: 'too-complex' };
  test('characters of paths, over the whole drawing', () => {
    const half = `M0 0h${'1'.padStart(99_995)}`;
    expect(problemOf(path({ d: half }), path({ d: half }))).toHaveProperty('drawing');
    expect(problemOf(path({ d: half }), path({ d: `${half}1` }))).toEqual(complex);
    expect(problemOf(path({ d: `M0 0h${'1'.padStart(199_996)}` }))).toEqual(complex);
  });
  test('nodes, levels and text', () => {
    const many = (count: number) => Array.from({ length: count }, () => path());
    expect(problemOf(...many(4_999))).toHaveProperty('drawing');
    expect(problemOf(...many(5_000))).toEqual(complex);
    expect(problemOf(nested(500, path()))).toEqual(complex);
    expect(problemOf(path({ 'data-a': 'x'.repeat(1_000_001) }))).toEqual(complex);
  });
  test('as many levels as a page can hold', () => {
    const documentOf = (drawing: SvgNode) => ({
      ...{ version: 2, title: 'A', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
      metadata: { author: '', date: '2025-01-15T10:20:30.000Z', revision: 1, sources: [], dataDate: null },
      pages: [
        {
          title: 'Page 1',
          format: 'a4-portrait',
          blocks: [
            {
              ...{ id: 'a', rect: { x: 0, y: 0, width: 1, height: 1 }, rotation: 0, alt: null },
              content: {
                ...{ kind: 'drawing', caption: [], drawing },
                drawingRect: { x: 0, y: 0, width: 1, height: 1 },
              },
            },
          ],
        },
      ],
    });
    // The root and the path are levels too.
    const { drawing } = read(svg(nested(15, path())));
    expect(computedDocumentSchema.safeParse(documentOf(drawing)).success).toBe(true);
    const deeper: SvgNode = { tag: 'svg', attributes: {}, children: [{ ...drawing, tag: 'g' }] };
    expect(computedDocumentSchema.safeParse(documentOf(deeper)).success).toBe(false);
    expect(problemOf(nested(16, path()))).toEqual(complex);
  });
  test('more values than a page can hold', () => {
    const shape = raw('path', {
      ...{ d: 'M0 0', fill: 'red', stroke: 'red', 'stroke-width': '1', transform: 'scale(2)' },
      ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    });
    expect(problemOf(...Array.from({ length: 4_990 }, () => shape))).toEqual(complex);
  });
  test('a long value or a crowd of classes is not copied to every element', () => {
    const start = performance.now();
    const shapes = Array.from({ length: 1_000 }, () => path({ class: 'a' }));
    const dashes = raw('style', {}, [`.a{stroke-dasharray:${'1 '.repeat(95_000)}}`]);
    expect(problemOf(dashes, ...shapes)).toEqual(complex);
    expect(problemOf(path({ 'stroke-dasharray': '1 '.repeat(101) }))).toEqual(complex);
    expect(problemOf(path({ 'stroke-dasharray': `${'1 '.repeat(99)}1` }))).toHaveProperty('drawing');
    const names = Array.from({ length: 5_001 }, (_, i) => `.c${i}`);
    expect(problemOf(raw('style', {}, [`${names.join()}{fill:red}`]))).toEqual(complex);
    expect(problemOf(raw('style', {}, [`${names.slice(1).join()}{fill:red}`]))).toHaveProperty('drawing');
    expect(performance.now() - start).toBeLessThan(2_000);
  });
  test('a use that holds itself, or too many copies, without a loop', () => {
    const use = (id: string) => raw('use', { href: `#${id}` });
    expect(problemOf(raw('g', { id: 'a' }, [use('a')]))).toEqual(complex);
    expect(problemOf(raw('g', { id: 'a' }, [use('b')]), raw('g', { id: 'b' }, [use('a')]))).toEqual(complex);
    const ten = (id: string, of: string) =>
      raw(
        'g',
        { id },
        Array.from({ length: 11 }, () => use(of)),
      );
    const bomb = raw('defs', {}, [raw('path', { id: 'a', d: 'M0 0' }), ten('b', 'a'), ten('c', 'b')]);
    expect(problemOf(bomb, use('b'))).toHaveProperty('drawing');
    expect(problemOf(bomb, ...Array.from({ length: 11 }, () => use('c')))).toEqual(complex);
    // Three levels, and no more.
    const chain = raw('defs', {}, [
      raw('path', { id: 'a', d: 'M0 0' }),
      raw('g', { id: 'b' }, [use('a')]),
      raw('g', { id: 'c' }, [use('b')]),
      raw('g', { id: 'd' }, [use('c')]),
    ]);
    expect(problemOf(chain, use('c'))).toHaveProperty('drawing');
    expect(problemOf(chain, use('d'))).toEqual(complex);
  });
  // Each of these takes minutes with an expression that goes back on its steps, or a loop in a loop.
  test.each([
    ['digits', { d: 'M0 0', 'stroke-width': `${'1'.repeat(900_000)}!` }],
    ['spaces in a transform', { d: 'M0 0', transform: `${' '.repeat(900_000)}!` }],
    ['spaces in a colour', { d: 'M0 0', fill: `rgb(${' '.repeat(900_000)}!` }],
    ['open comments', { d: 'M0 0', style: '/*'.repeat(450_000) }],
    ['classes', { d: 'M0 0', class: 'a '.repeat(450_000) }],
  ])('a long run of %s is read at once', (_, attributes) => {
    const start = performance.now();
    cleanSvg(svg(raw('style', {}, ['.a{fill:red}']), raw('path', attributes)));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
  test('a long colour is not read again for each element', () => {
    const color = `rgb(0 0 0${' '.repeat(900_000)})`;
    expect(problemOf(raw('g', { color }, [path({ fill: 'currentColor' })]))).toEqual(complex);
  });
  test('a long sheet used by every element is read at once', () => {
    const sheet = '.a,.a{fill:red}'.repeat(50_000);
    const shapes = Array.from({ length: 4_000 }, () => path({ class: 'a' }));
    const start = performance.now();
    expect(problemOf(raw('style', {}, [sheet]), ...shapes)).toHaveProperty('drawing');
    expect(performance.now() - start).toBeLessThan(4_000);
  });
});

describe('size of the drawing', () => {
  test.each([
    [{ viewBox: ' 0,0\n24 24 ' }, '0 0 24 24'],
    [{ viewBox: '0 0 24 24', width: '100%', height: '2em', style: 'width:100%' }, '0 0 24 24'],
    [{ width: '40', height: '20px' }, '0 0 40 20'],
    [{ width: '1in', height: '72pt' }, '0 0 96 96'],
    [{ width: '2.54cm', height: '25.4mm' }, '0 0 96 96'],
    // What a browser does without a size.
    [{ width: '100%' }, '0 0 300 150'],
    [{}, '0 0 300 150'],
  ])('%o gives %s', (attributes, viewBox) => {
    expect(read(raw('svg', attributes as Record<string, string>)).drawing.attributes).toEqual({ viewBox });
  });
});

const NAMED =
  'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc ' +
  'bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a ' +
  'burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 ' +
  'cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b ' +
  'darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkkhaki bdb76b darkmagenta 8b008b ' +
  'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a ' +
  'darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkturquoise 00ced1 ' +
  'darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dodgerblue 1e90ff ' +
  'firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
  'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f ' +
  'honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c ' +
  'lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 ' +
  'lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 ' +
  'lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 ' +
  'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff ' +
  'maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db ' +
  'mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc ' +
  'mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 ' +
  'navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 ' +
  'orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee ' +
  'palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
  'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 ' +
  'saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d ' +
  'silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 snow fffafa springgreen 00ff7f ' +
  'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee ' +
  'wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32';
describe('colours', () => {
  test.each([
    ['#ABC', '#aabbcc'],
    ['#A1B2C3', '#a1b2c3'],
    ['#abcf', '#aabbcc'],
    ['#a1b2c3ff', '#a1b2c3'],
    ['rgb(255, 128,0)', '#ff8000'],
    ['RGB(100% 0% 50% / 100%)', '#ff0080'],
    ['rgba(255,0,0,1)', '#ff0000'],
    [' RebeccaPurple ', '#663399'],
    ['none', 'none'],
    ['transparent', 'none'],
  ])('%s is written %s', (from, to) => {
    expect(first(path({ fill: from })).attributes.fill).toBe(to);
  });
  test.each(['rgb(1,2)', '#12', '#ggg', 'constructor', 'hsl(1 2% 3%)'])('refuses %s', (fill) => {
    expect(problemOf(path({ fill }))).toEqual({ problem: 'too-complex' });
  });
  test.each(['rgb(300,0,0)', 'rgb(-5,0,0)', 'rgb(a,b,c)', 'rgb(0x10,0,0)', 'rgb(0,0b1,0)'])(
    'refuses the values of %s',
    (fill) => {
      expect(problemOf(path({ fill }))).toEqual({ problem: 'not-svg' });
    },
  );
  test('knows every name of CSS', () => {
    const pairs = [...NAMED.matchAll(/(\w+) (\w+)/g)];
    expect(pairs).toHaveLength(141);
    const { drawing } = read(svg(...pairs.map(([, fill = '']) => path({ fill }))));
    expect(drawing.children).toEqual(pairs.map(([, , value]) => path({ fill: `#${value}` })));
    expect(first(path({ fill: 'grey' })).attributes.fill).toBe('#808080');
    expect(first(path({ fill: 'DarkSlateGrey' })).attributes.fill).toBe('#2f4f4f');
  });
  test('currentColor follows the colour of the element itself', () => {
    const drawn = first(raw('g', { color: 'red', fill: 'currentColor' }, [path(), path({ color: 'blue' })]));
    expect(drawn.attributes).toEqual({ fill: '#ff0000' });
    expect(drawn.children).toEqual([path(), path({ fill: '#0000ff' })]);
    expect(first(path({ stroke: 'currentColor' })).attributes.stroke).toBe('#000000');
    expect(first(path({ color: 'currentColor', stroke: 'currentColor' })).attributes.stroke).toBe('#000000');
  });
});

describe('styles', () => {
  test('a simple class is applied', () => {
    expect(childrenOf(raw('style', {}, ['.a{fill:#123456}']), path({ class: 'a' }))).toEqual([
      path({ fill: '#123456' }),
    ]);
  });
  test('the attribute, then the classes in the order of the sheet, then the style', () => {
    const sheet = raw('defs', {}, [
      raw('style', { type: 'text/css' }, [
        '/* fill { */ .b, .c { fill: blue; stroke : red } .a{fill:lime;}\n.b{ stroke:navy }',
      ]),
    ]);
    const { fill, stroke } = first(sheet, path({ class: ' a  b constructor', fill: 'red' })).attributes;
    expect([fill, stroke]).toEqual(['#00ff00', '#000080']);
    expect(first(sheet, path({ class: 'a', style: 'FILL:red' })).attributes.fill).toBe('#ff0000');
    expect(first(sheet, path({ class: 'a', style: 'fill:inherit;font-family:x;a' })).attributes).toEqual({
      d: 'M0 0h1',
    });
  });
  test('strokes keep what the output can say', () => {
    const stroke = {
      stroke: '#ff0000',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-miterlimit': '10',
      'stroke-dashoffset': '3',
      opacity: '1',
      'fill-opacity': '100%',
      'clip-path': 'none',
    };
    expect(first(path({ ...stroke, 'stroke-width': '2px', 'stroke-dasharray': 'none' })).attributes).toEqual({
      d: 'M0 0h1',
      stroke: '#ff0000',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-width': 2,
    });
    const dashed = raw('g', { 'stroke-dasharray': '1px, 2' }, [path({ 'stroke-dasharray': 'none' })]);
    expect(first(dashed)).toMatchObject({
      attributes: { 'stroke-dasharray': '1 2' },
      children: [{ attributes: { 'stroke-dasharray': '0' } }],
    });
  });
  test('holes and sharp corners are written on the shape that shows them', () => {
    const holes = { 'fill-rule': 'evenodd' };
    const corners = { stroke: '#ff0000', 'stroke-miterlimit': '10' };
    expect(first(path(holes)).attributes).toEqual({ d: 'M0 0h1', 'fill-rule': 'evenodd' });
    expect(first(raw('polygon', { points: '0 0 1 1', ...holes })).attributes['fill-rule']).toBe('evenodd');
    expect(first(path(corners)).attributes).toEqual({
      ...{ d: 'M0 0h1', stroke: '#ff0000', 'stroke-miterlimit': 10 },
    });
    // Inherited: written once, by the shape.
    expect(first(raw('g', { ...holes, ...corners }, [path()]))).toEqual({
      tag: 'g',
      attributes: { stroke: '#ff0000' },
      children: [
        {
          tag: 'path',
          attributes: { d: 'M0 0h1', 'fill-rule': 'evenodd', 'stroke-miterlimit': 10 },
          children: [],
        },
      ],
    });
    // Without effect, not written.
    expect(first(path({ ...holes, fill: 'none' })).attributes).toEqual({ d: 'M0 0h1', fill: 'none' });
    expect(first(path({ 'stroke-miterlimit': '10' })).attributes).toEqual({ d: 'M0 0h1' });
    expect(first(path({ ...corners, 'stroke-miterlimit': '4' })).attributes).toEqual({
      ...{ d: 'M0 0h1', stroke: '#ff0000' },
    });
    // A rectangle cut at its corners.
    expect(
      first(raw('rect', { width: '1', height: '1', ...corners, 'stroke-miterlimit': '1' })),
    ).toMatchObject({
      attributes: { 'stroke-miterlimit': 1 },
    });
  });
  test('what cannot be seen does not refuse a drawing', () => {
    expect(first(path({ 'fill-rule': 'evenodd', fill: 'none' })).attributes.fill).toBe('none');
    expect(first(raw('rect', { width: '1', height: '1', 'fill-rule': 'evenodd' })).tag).toBe('rect');
    const outline = { fill: 'none', 'fill-opacity': '.5', stroke: 'red' };
    expect(first(path(outline)).attributes).toEqual({ d: 'M0 0h1', fill: 'none', stroke: '#ff0000' });
    expect(first(path({ 'stroke-opacity': '.5' })).attributes).toEqual({ d: 'M0 0h1' });
    const square = { width: '1', height: '1', stroke: 'red', 'stroke-miterlimit': '10' };
    expect(first(raw('rect', square)).tag).toBe('rect');
    // Written as paths, but without a corner or a hole.
    for (const tag of ['rect', 'ellipse'])
      expect(first(raw(tag, { ...square, rx: '.2', 'fill-rule': 'evenodd' })).tag).toBe('path');
  });
  test('hidden elements are left out, but a visible part of a hidden group stays', () => {
    const group = raw('g', { visibility: 'hidden' }, [path(), path({ visibility: 'visible', fill: 'red' })]);
    expect(childrenOf(path({ style: 'display:none' }), group)).toEqual([
      { tag: 'g', attributes: {}, children: [path({ fill: '#ff0000' })] },
    ]);
    expect(childrenOf(raw('g', { display: 'none' }, [raw('image')]))).toEqual([]);
    expect(childrenOf(path({ visibility: 'VISIBLE' }), path({ style: 'display:None' }))).toEqual([path()]);
  });
});

describe('shapes', () => {
  test('keeps the attributes of each', () => {
    expect(childrenOf(raw('rect', { x: '1', y: '2mm', width: '3', height: '4', r: '5' }))).toEqual([
      { tag: 'rect', attributes: { x: 1, y: (2 * 96) / 25.4, width: 3, height: 4 }, children: [] },
    ]);
    expect(first(raw('circle', { cx: '-1.5', cy: '.5', r: '1e1' })).attributes).toEqual({
      cx: -1.5,
      cy: 0.5,
      r: 10,
    });
    expect(first(raw('line', { x1: '1', y1: '2', x2: '3', y2: '4' })).attributes).toEqual({
      x1: 1,
      y1: 2,
      x2: 3,
      y2: 4,
    });
  });
  test('the others become paths', () => {
    const d = (tag: string, attributes: Record<string, string>) => first(raw(tag, attributes)).attributes.d;
    expect(d('path', { d: 'M0\n0\th1' })).toBe('M0 0 h1');
    expect(d('polyline', { points: '0,0 1-2\n3 4' })).toBe('M0 0 1 -2 3 4');
    expect(d('polygon', { points: '0 0 1 0 1 1' })).toBe('M0 0 1 0 1 1Z');
    expect(d('polygon', {})).toBe('');
    expect(d('ellipse', { cx: '5', cy: '5', rx: '4', ry: '2' })).toBe('M9 5a4 2 0 0 1 -8 0a4 2 0 0 1 8 0Z');
    expect(d('rect', { x: '1', y: '1', width: '8', height: '6', rx: '2' })).toBe(
      'M3 1h4a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-4a2 2 0 0 1 -2 -2v-2a2 2 0 0 1 2 -2Z',
    );
    // No radius is larger than half a side.
    expect(d('rect', { width: '2', height: '2', rx: '9', ry: '1' })).toContain('a1 1 ');
    expect(d('rect', { width: '4', height: '10', rx: '9', ry: '1' })).toBe(
      'M2 0h0a2 1 0 0 1 2 1v8a2 1 0 0 1 -2 1h0a2 1 0 0 1 -2 -1v-8a2 1 0 0 1 2 -1Z',
    );
    expect(first(raw('rect', { width: '2', height: '2', rx: '0', ry: '1' })).tag).toBe('rect');
    expect(childrenOf(raw('ellipse', { rx: '0', ry: '2', stroke: 'red' }))).toEqual([]);
  });
  test('writes the transforms that the output knows', () => {
    const written = (transform: string) => first(path({ transform })).attributes.transform;
    expect(written(' translate( 1,2 ),scale(2)\n rotate(45 1 1)matrix(1 0 0 1 0 0)')).toBe(
      'translate(1 2) scale(2) rotate(45 1 1) matrix(1 0 0 1 0 0)',
    );
    expect(written('skewX(45)')).toMatch(/^matrix\(1 0 (1|0\.9+\d*) 1 0 0\)$/);
    expect(written('skewY(45)')).toMatch(/^matrix\(1 (1|0\.9+\d*) 0 1 0 0\)$/);
    expect(written('')).toBeUndefined();
  });
  test('a use becomes a group, in its place, with its colours', () => {
    const shape = raw('defs', {}, [path({ id: 'a' })]);
    const use = raw('use', { href: '#a', x: '1', y: '2', transform: 'scale(2)', fill: 'red' });
    expect(childrenOf(use, shape)).toEqual([
      { tag: 'g', attributes: { fill: '#ff0000', transform: 'scale(2) translate(1 2)' }, children: [path()] },
    ]);
    expect(first(shape, raw('use', { 'xlink:href': '#a' })).attributes).toEqual({});
  });
});

function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  return { next, pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)] as T };
}
const TAGS = [
  ...['g', 'g', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'use', 'use'],
  ...['defs', 'style', 'title', 'x:y'],
];
const RARE_TAGS = [
  'svg',
  'script',
  'image',
  'text',
  'a',
  '__proto__',
  'constructor',
  '',
  'x:script',
  'clipPath',
];
const NAMES = [
  ...['d', 'points', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y2', 'viewBox'],
  ...['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'transform', 'class', 'style', 'id'],
  ...['href', 'onclick', 'visibility', 'display', '__proto__', 'constructor', 'toString', 'font-family'],
];
const VALUES = [
  ...[
    '',
    ' ',
    '0',
    '1',
    '-1',
    '1e5',
    '1e-40',
    '5px',
    '50%',
    'NaN',
    'Infinity',
    '1e999',
    '0 0 10 10',
    '1 2 3',
  ],
  ...['M0 0L1 1', 'red', 'none', '#abc', 'currentColor', 'inherit', 'url(#a)', '#a', '#b', 'a', 'b', 'a b'],
  ...[
    'fill:red',
    'fill:red;stroke:#a',
    'scale(2)',
    'rotate(1,2)',
    'skewX(90)',
    'hidden',
    '"><script>',
    '\u0000',
  ],
  ...['constructor', '__proto__', '\ud800', '((((', ')))', '/*', 'javascript:x'],
];
function hostile(seed: number): RawNode {
  const { next, pick } = random(seed);
  // Half of the trees are only made of values that fit, or nearly all would be refused at once.
  const fitting: Record<string, string[]> = {
    ...{
      d: ['M0 0L1 1', ''],
      points: ['0 0 1 1', ''],
      viewBox: ['0 0 10 10'],
      id: ['a', 'b'],
      class: ['a', 'a b'],
    },
    ...{
      fill: ['red', 'none'],
      stroke: ['#abc', 'inherit'],
      color: ['red'],
      transform: ['scale(2)', 'skewX(9)'],
    },
    ...{ style: ['fill:red', 'stroke:blue;x:y'], href: ['#a', '#b'], display: ['none', 'block'] },
    ...{ visibility: ['hidden', 'visible'], onclick: ['x'], 'font-family': ['x'] },
  };
  const wild = seed % 2 === 0;
  const node = (depth: number): RawNode => ({
    tag: wild && next() < 0.1 ? pick(RARE_TAGS) : pick(TAGS),
    attributes: Object.fromEntries(
      Array.from({ length: Math.floor(next() * 6) }, () => {
        const name = pick(NAMES);
        const known = Object.hasOwn(fitting, name) ? fitting[name] : undefined;
        return [name, pick(wild ? VALUES : (known ?? ['1', '2px']))];
      }),
    ),
    children: Array.from({ length: depth > 6 ? 0 : Math.floor(next() * 4) }, () =>
      next() < 0.1 ? pick(['.a{fill:red}', '.a .b{}', '{', '}', ' ', '@import']) : node(depth + 1),
    ),
  });
  return { ...node(0), tag: wild && next() < 0.05 ? pick(RARE_TAGS) : 'svg' };
}
test('2,000 hostile trees: no exception, and only what the schema knows', () => {
  let drawn = 0;
  for (let seed = 1; seed <= 2_000; seed++) {
    const result = cleanSvg(hostile(seed));
    if ('problem' in result) continue;
    if (result.drawing.children.length > 0) drawn++;
    expect(svgNodeSchema.safeParse(result.drawing).success, `seed ${seed}`).toBe(true);
    expect(withinLimits(result.drawing), `seed ${seed}`).toBe(true);
    expect(JSON.stringify(result.drawing)).not.toMatch(/script|onclick|url|href|NaN|null/i);
  }
  // Otherwise the test would only see refusals.
  expect(drawn).toBeGreaterThan(100);
});
