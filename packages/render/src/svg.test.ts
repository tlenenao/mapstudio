import type { ComputedBlock, FontFamily, SvgNode } from '@mapstudio/core';
import { expect, test } from 'vitest';
import type { FontFiles } from './files.ts';
import { documentToSvg } from './svg.ts';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from './testing/documents.ts';

const FONTS: FontFiles = (['Source Sans 3', 'Source Serif 4'] as const).flatMap((family) =>
  ([400, 700] as const).flatMap((weight) =>
    [false, true].map((italic) => ({
      family,
      weight,
      italic,
      base64: Buffer.from(`${family}${weight}${italic}`).toString('base64'),
    })),
  ),
);

type Element = { tag: string; attributes: Record<string, string>; children: (Element | string)[] };
// Reads the XML that we write, and refuses what is not well formed.
function parse(xml: string): Element {
  const root: Element = { tag: '', attributes: {}, children: [] };
  const open = [root];
  const text = (value: string) => {
    expect(value).not.toMatch(/&(?!(?:amp|lt|gt|quot);)/);
    return value
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&');
  };
  let at = 0;
  for (const match of xml.matchAll(/<(\/?)([\w:-]+)((?: [\w:-]+="[^"<]*")*)(\/?)>|[^<]+/g)) {
    expect(match.index).toBe(at);
    at += match[0].length;
    const parent = open.at(-1) as Element;
    const [whole, closing, tag, attributes = '', empty] = match;
    if (tag === undefined) parent.children.push(text(whole));
    else if (closing) expect(open.pop()?.tag).toBe(tag);
    else {
      const pairs = [...attributes.matchAll(/ ([\w:-]+)="([^"]*)"/g)].map(
        ([, name, value]) => [name as string, text(value as string)] as const,
      );
      const element = { tag, attributes: Object.fromEntries(pairs), children: [] };
      expect(pairs).toHaveLength(Object.keys(element.attributes).length);
      parent.children.push(element);
      if (!empty) open.push(element);
    }
  }
  expect([at, open.length, root.children.length]).toEqual([xml.length, 1, 1]);
  return root.children[0] as Element;
}
function all(element: Element, tag: string): Element[] {
  const nested = element.children.flatMap((child) => (typeof child === 'string' ? [] : all(child, tag)));
  return element.tag === tag ? [element, ...nested] : nested;
}
const content = (element: Element | undefined): string =>
  (element?.children ?? []).map((child) => (typeof child === 'string' ? child : content(child))).join('');

const svgOf = (blocks: ComputedBlock[], changes?: Parameters<typeof documentOf>[1]) =>
  parse(documentToSvg(documentOf(blocks, changes), FONTS));
const facesOf = (svg: Element) =>
  [
    ...content(all(svg, 'style')[0]).matchAll(
      /font-family:'(.*?)';font-weight:(\d+);font-style:(\w+);src:url\(data:font\/woff2;base64,([\w+/=]+)\) format\('woff2'\)/g,
    ),
  ].map(([, family, weight, style]) => `${family} ${weight} ${style}`);
const numbers = (element: Element | undefined, ...names: string[]) =>
  names.map((name) => Number(element?.attributes[name]));

test('a file of its own, at the size of the page, painted with its background', () => {
  const svg = svgOf([], { format: 'square' });
  expect(svg.attributes).toMatchObject({
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 285.75 285.75',
    width: '285.75mm',
    height: '285.75mm',
    lang: 'fr',
    'text-rendering': 'geometricPrecision',
  });
  expect(all(svg, 'rect')[0]?.attributes).toEqual({ width: '285.75', height: '285.75', fill: '#ffffff' });
});
test('tells its title, author, date and revision', () => {
  const svg = svgOf([]);
  const { title, metadata } = documentOf();
  expect(svg.children[0]).toMatchObject({ tag: 'title', children: [title] });
  const [found] = all(svg, 'metadata');
  expect(content(all(found as Element, 'dc:creator')[0])).toBe(metadata.author);
  expect(content(all(found as Element, 'dc:date')[0])).toBe(metadata.date);
  expect(content(all(found as Element, 'xmpMM:VersionID')[0])).toBe('7');
});

test('draws each line where it was frozen, with its spaces', () => {
  const paragraph = paragraphOf({
    y: 3,
    lines: [
      lineOf({ x: 1.5, baseline: 4, wordSpacing: 0.25, runs: [{ text: 'a  « b » <c> & ' }] }),
      lineOf({ baseline: 9 }),
    ],
  });
  const svg = svgOf([blockOf(textOf(paragraph))]);
  const [first, second] = all(svg, 'text');
  expect(all(svg, 'g')[0]?.attributes.transform).toBe('translate(10 20)');
  // Written a hundred times larger, then reduced: Chromium rounds the advance of each letter to 1/64 of a unit,
  // and a line of 78 mm in units of one millimetre ended 0.26 mm too early.
  expect([first, second].map((line) => line?.attributes.transform)).toEqual([
    'translate(1.5 7) scale(0.01)',
    'translate(0 12) scale(0.01)',
  ]);
  expect(numbers(first, 'word-spacing')).toEqual([25]);
  expect(first?.attributes).toMatchObject({
    'xml:space': 'preserve',
    'font-family': "'Source Sans 3'",
    'font-weight': '400',
    fill: '#112233',
  });
  // Ten points, in hundredths of a millimetre.
  expect(Number(first?.attributes['font-size'])).toBeCloseTo(352.7778, 4);
  expect([content(first), content(second)]).toEqual(['a  « b » <c> & ', 'Été à l’atelier']);
});
test('draws bold, italic, superscript and subscript, and comes back to the baseline', () => {
  const runs = [
    { text: 'm' },
    { text: '2', position: 'super' as const },
    { text: 'gras', bold: true },
    { text: 'i', position: 'sub' as const, italic: true },
    { text: 'x' },
  ];
  const [line] = all(svgOf([blockOf(textOf(paragraphOf({ lines: [lineOf({ runs })] })))]), 'text');
  const spans = all(line as Element, 'tspan');
  expect(content(line)).toBe('m2grasix');
  expect(spans[2]?.attributes['font-weight']).toBe('700');
  expect(spans[3]?.attributes['font-style']).toBe('italic');
  const em = 352.7778;
  let y = 0;
  const heights = spans.map(({ attributes }) => {
    y += Number(attributes.dy ?? 0);
    return y / em;
  });
  [0, -0.55 * 0.65, 0, 0.2 * 0.65, 0].forEach((height, i) => void expect(heights[i]).toBeCloseTo(height, 5));
  expect(Number(spans[1]?.attributes['font-size']) / em).toBeCloseTo(0.65, 5);
  expect(spans[2]?.attributes['font-size']).toBeUndefined();
});
test('embeds the fonts that the page uses, and no other', () => {
  expect(facesOf(svgOf([]))).toEqual([]);
  const serif: FontFamily = 'Source Serif 4';
  const title = paragraphOf({
    style: { ...paragraphOf().style, family: serif, weight: 700 },
    lines: [lineOf({ runs: [{ text: 'a' }, { text: 'b', italic: true }] })],
  });
  const body = paragraphOf({ lines: [lineOf({ runs: [{ text: 'a', bold: true }] })] });
  expect(facesOf(svgOf([blockOf(textOf(title, body))]))).toEqual([
    'Source Sans 3 700 normal',
    'Source Serif 4 700 normal',
    'Source Serif 4 700 italic',
  ]);
});

const drawingOf = (drawing: SvgNode, caption: ReturnType<typeof paragraphOf>[] = []) =>
  blockOf(
    { kind: 'drawing', caption, drawing, drawingRect: { x: 1, y: 2, width: 98, height: 40 } },
    { alt: 'Barres "2025"' },
  );
const text = (attributes: SvgNode['attributes'], ...children: SvgNode['children']): SvgNode => ({
  tag: 'text',
  attributes,
  children,
});
test('a drawing keeps its own scale, its colours and its fonts, below its caption', () => {
  const drawing: SvgNode = {
    tag: 'svg',
    attributes: { viewBox: '0 0 196 80', 'font-size': 4, fill: '#445566' },
    children: [
      text({ x: 1, 'font-weight': 700 }, 'Zone & co'),
      text({ 'font-family': "'Source Serif 4'" }, 'b'),
    ],
  };
  const svg = svgOf([drawingOf(drawing, [paragraphOf()])]);
  const [group] = all(svg, 'g');
  expect(group?.attributes).toMatchObject({ role: 'img', 'aria-label': 'Barres "2025"' });
  const nested = all(svg, 'svg')[1];
  expect(nested?.attributes).toMatchObject({
    viewBox: '0 0 196 80',
    x: '1',
    y: '2',
    width: '98',
    height: '40',
    fill: '#445566',
  });
  expect(content(nested)).toBe('Zone & cob');
  expect(all(nested as Element, 'text')[1]?.attributes['font-family']).toBe("'Source Serif 4'");
  // The caption, then the text without a font of its own, in the font of the theme.
  expect(facesOf(svg)).toEqual([
    'Source Sans 3 400 normal',
    'Source Sans 3 700 normal',
    'Source Serif 4 400 normal',
  ]);
  expect(svg.attributes['font-family']).toBe("'Source Sans 3'");
});
test('a caption is painted over its drawing, which may hold the band behind it', () => {
  const drawing: SvgNode = { tag: 'svg', attributes: {}, children: [] };
  const [group] = all(svgOf([drawingOf(drawing, [paragraphOf()])]), 'g');
  expect(group?.children.map((child) => (typeof child === 'string' ? child : child.tag))).toEqual([
    'svg',
    ...paragraphOf().lines.map(() => 'text'),
  ]);
});
test('a text of a drawing that has its own weight brings the font of that weight', () => {
  const drawing: SvgNode = { tag: 'svg', attributes: {}, children: [text({ 'font-weight': 700 }, 'a')] };
  expect(facesOf(svgOf([drawingOf(drawing)]))).toEqual(['Source Sans 3 700 normal']);
});
test('a rectangle fills its block, a line is a bar one point thick in the middle of the longer side', () => {
  const shape = (kind: 'rectangle' | 'line', width: number, height: number, id: string) =>
    blockOf({ kind: 'shape', shape: kind, fill: '#c3cad1' }, { id, rect: { x: 0, y: 0, width, height } });
  const svg = svgOf([shape('rectangle', 9, 8, 'a'), shape('line', 90, 5, 'b'), shape('line', 5, 90, 'c')]);
  const [, full, across, down] = all(svg, 'rect');
  const point = 25.4 / 72;
  expect(full?.attributes).toEqual({ x: '0', y: '0', width: '9', height: '8', fill: '#c3cad1' });
  expect(numbers(across, 'x', 'y', 'width', 'height')).toEqual([0, (5 - point) / 2, 90, point]);
  expect(numbers(down, 'x', 'y', 'width', 'height')).toEqual([(5 - point) / 2, 0, point, 90]);
  // Decorative.
  expect(all(svg, 'g').map(({ attributes }) => attributes['aria-hidden'])).toEqual(['true', 'true', 'true']);
});
test('turns a block around its centre', () => {
  const block = blockOf({ kind: 'shape', shape: 'rectangle', fill: '#c3cad1' }, { rotation: -30 });
  expect(all(svgOf([block]), 'g')[0]?.attributes.transform).toBe('translate(10 20) rotate(-30 50 25)');
});
test('a map is an image over its frame, and an empty frame without its file', () => {
  const script = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>').toString('base64');
  const map = (svg: string | null, id: string) =>
    blockOf({ kind: 'map', files: { pdf: null, svg }, background: '#eef0f2' }, { id });
  const svg = svgOf([map('plan', 'a'), map(null, 'b')], {
    files: [{ id: 'plan', type: 'image/svg+xml', base64: script }],
  });
  expect(all(svg, 'rect').slice(1)).toHaveLength(2);
  expect(all(svg, 'image').map(({ attributes }) => attributes)).toEqual([
    { width: '100', height: '50', href: `data:image/svg+xml;base64,${script}` },
  ]);
  expect(all(svg, 'script')).toEqual([]);
});
test('an image is inside the file, whole in its frame', () => {
  const svg = svgOf([blockOf({ kind: 'image', file: 'photo' }, { alt: 'Un atelier' })], {
    files: [{ id: 'photo', type: 'image/jpeg', base64: 'AAAA' }],
  });
  expect(all(svg, 'image').map(({ attributes }) => attributes)).toEqual([
    { width: '100', height: '50', href: 'data:image/jpeg;base64,AAAA' },
  ]);
  expect(all(svg, 'g')[0]?.attributes).toMatchObject({ role: 'img', 'aria-label': 'Un atelier' });
});
test('one block alone, straight, at its own size', () => {
  const blocks = [
    blockOf(textOf(paragraphOf()), { id: 'text', rotation: 30 }),
    blockOf({ kind: 'shape', shape: 'rectangle', fill: '#112233' }, { id: 'band' }),
  ];
  const svg = parse(documentToSvg(documentOf(blocks), FONTS, 'text'));
  expect(svg.attributes).toMatchObject({ viewBox: '0 0 100 50', width: '100mm', height: '50mm' });
  expect(all(svg, 'g').map(({ attributes }) => attributes.transform)).toEqual(['translate(0 0)']);
  expect(all(svg, 'text')).not.toEqual([]);
  expect(facesOf(svg)).not.toEqual([]);
});
test('holds no address and gives the same bytes twice', () => {
  const document = documentOf([blockOf(textOf(paragraphOf()))]);
  const svg = documentToSvg(document, FONTS);
  expect(documentToSvg(document, FONTS)).toBe(svg);
  const addresses = [...svg.matchAll(/(?:href="|url\()(.{0,10})/g)].map(([, start]) => start);
  expect(addresses).toEqual(['data:font/']);
});
