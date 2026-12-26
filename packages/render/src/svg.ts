import {
  type ComputedBlock,
  type ComputedDocument,
  convert,
  FORMATS,
  type FontFamily,
  type FrozenParagraph,
  type Rect,
  type SvgNode,
  svgToString,
} from '@mapstudio/core';
import type { FontFiles } from './files.ts';
import { element, svgMetadata } from './metadata.ts';

// Shares of the font size, as the style sheet of the page draws them.
const SMALL = 0.65;
const SHIFT = { super: -0.55 * SMALL, sub: 0.2 * SMALL };
// Points: the thickness of a line, along the longer side of its block.
const LINE = 1;
// Chromium rounds the advance of each letter to 1/64 of a unit: with the millimetre, a line of 78 mm ended
// 0.26 mm too early. Lines are written in smaller units.
const FINE = 100;

// Without quotes, a name with a number is not valid CSS, and the browser ignores it.
const quoted = (family: FontFamily) => `'${family}'` as const;
type Quoted = ReturnType<typeof quoted>;
const styleKey = (family: Quoted, weight: number, italic: boolean) => `${family} ${weight} ${italic}`;

/**
 * Same picture as the page view. A file of its own: fonts and maps are inside, nothing is asked for. `only`: the
 * identifier of a block, alone, straight and at its size.
 */
export function documentToSvg(document: ComputedDocument, fonts: FontFiles, only?: string): string {
  // Exactly one: see `exportRequestSchema`.
  const page = document.pages[0] as ComputedDocument['pages'][0];
  const alone = page.blocks.find(({ id }) => id === only);
  const { width, height } = alone?.rect ?? FORMATS[page.format];
  const shown = alone ? [{ ...alone, rect: { ...alone.rect, x: 0, y: 0 }, rotation: 0 }] : page.blocks;
  const { theme, files } = document;
  const used = new Set<string>();

  function linesOf({ style, y, lines }: FrozenParagraph): SvgNode[] {
    const size = FINE * convert(style.size, 'pt', 'mm');
    return lines.map((line) => {
      let shift = 0;
      const runs = line.runs.map(({ text, bold, italic, position }) => {
        const weight = bold ? 700 : style.weight;
        used.add(styleKey(quoted(style.family), weight, italic === true));
        const move = (position ? SHIFT[position] * size : 0) - shift;
        shift += move;
        const attributes = {
          dy: move === 0 ? undefined : move,
          'font-size': position ? SMALL * size : undefined,
          'font-weight': weight === style.weight ? undefined : weight,
          'font-style': italic ? 'italic' : undefined,
        };
        return element('tspan', attributes, [text]);
      });
      const attributes = {
        transform: `translate(${line.x} ${y + line.baseline}) scale(${1 / FINE})`,
        'word-spacing': FINE * line.wordSpacing,
        'xml:space': 'preserve',
        'font-family': quoted(style.family),
        'font-size': size,
        'font-weight': style.weight,
        fill: style.color,
      };
      return element('text', attributes, runs);
    });
  }

  function useFonts({ attributes, children }: SvgNode, family: Quoted, weight: number): void {
    const { 'font-family': own = family, 'font-weight': ownWeight = weight } = attributes;
    for (const child of children) {
      if (typeof child === 'string') used.add(styleKey(own, ownWeight, false));
      else useFonts(child, own, ownWeight);
    }
  }

  function contentOf({ content, rect }: ComputedBlock): SvgNode[] {
    const frame = { width: rect.width, height: rect.height };
    switch (content.kind) {
      case 'text':
        return content.paragraphs.flatMap(linesOf);
      case 'drawing': {
        const { drawing, drawingRect, caption } = content;
        useFonts(drawing, quoted(theme.fonts.body), 400);
        const attributes = { ...drawing.attributes, ...drawingRect };
        // The band of a panel is behind its title.
        return [{ ...drawing, attributes }, ...caption.flatMap(linesOf)];
      }
      case 'map': {
        const file = files.find(({ id }) => id === content.files.svg);
        const background = element('rect', { ...frame, fill: content.background });
        if (!file) return [background];
        // Within an image, a script never runs and a link is never followed.
        return [background, element('image', { ...frame, href: `data:${file.type};base64,${file.base64}` })];
      }
      case 'image': {
        const file = files.find(({ id }) => id === content.file);
        return file ? [element('image', { ...frame, href: `data:${file.type};base64,${file.base64}` })] : [];
      }
      case 'shape':
        return [element('rect', { ...shapeOf(rect, content.shape), fill: content.fill })];
    }
  }

  const blocks = shown.map((block) => {
    const { x, y, width, height } = block.rect;
    const turn = block.rotation === 0 ? '' : ` rotate(${block.rotation} ${width / 2} ${height / 2})`;
    const named = block.alt === null ? { 'aria-hidden': true } : { role: 'img', 'aria-label': block.alt };
    const attributes = {
      transform: `translate(${x} ${y})${turn}`,
      // A text speaks for itself.
      ...(block.content.kind === 'text' ? {} : named),
    };
    return element('g', attributes, contentOf(block));
  });
  const faces = fonts
    .filter(({ family, weight, italic }) => used.has(styleKey(quoted(family), weight, italic)))
    .map(
      ({ family, weight, italic, base64 }) =>
        `@font-face{font-family:${quoted(family)};font-weight:${weight};font-style:${italic ? 'italic' : 'normal'};` +
        `src:url(data:font/woff2;base64,${base64}) format('woff2')}`,
    );
  const root = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: `0 0 ${width} ${height}`,
    width: `${width}mm`,
    height: `${height}mm`,
    lang: document.language,
    'font-family': quoted(theme.fonts.body),
    // Without it, the browser rounds the advances of the letters: lines would end elsewhere.
    'text-rendering': 'geometricPrecision',
  };
  return svgToString(
    element('svg', root, [
      ...svgMetadata(document),
      element('style', {}, [faces.join('')]),
      element('rect', { width, height, fill: theme.colors.background }),
      ...blocks,
    ]),
  );
}

function shapeOf({ width, height }: Rect, shape: 'rectangle' | 'line'): Rect {
  if (shape === 'rectangle') return { x: 0, y: 0, width, height };
  const thickness = convert(LINE, 'pt', 'mm');
  return width >= height
    ? { x: 0, y: (height - thickness) / 2, width, height: thickness }
    : { x: (width - thickness) / 2, y: 0, width: thickness, height };
}
