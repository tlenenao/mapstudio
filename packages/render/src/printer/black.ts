import { inflateSync } from 'node:zlib';
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  type PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
} from 'pdf-lib';
import { failure } from '../failure.ts';

// Characters, for all the drawings of a file. The largest real page holds 1.9 million.
export const MAX_READ = 20_000_000;
export const tooLong = () =>
  failure(
    422,
    'The page and its maps hold more than 20 million characters of drawing in all: show fewer objects or layers',
  );

export type Operator = { name: string; operands: { text: string; at: number }[]; start: number; end: number };

// Tokens of a content stream: start of a string, hexadecimal string, dictionary, array bracket, name, comment, word.
// White space is that of PDF: a byte 0 is one, a no-break space is not.
const TOKEN =
  /\(|<<|>>|<[0-9A-Fa-f\0\t\n\f\r ]*>|[[\]]|\/[^\0\t\n\f\r /[\]()<>%]*|%[^\r\n]*|[^\0\t\n\f\r /[\]()<>%]+/g;
const OPERAND = /^(?:[(<>[\]/]|[-+.\d]|(?:true|false|null)$)/;

// After the opening parenthesis of a string: the position after the closing one. Parentheses nest.
function stringEnd(source: string, from: number): number {
  let depth = 1;
  let at = from;
  for (; depth > 0 && at < source.length; at++) {
    const char = source[at];
    if (char === '\\') at++;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
  }
  return at;
}
// The data of an inline image is binary. Its end is an `EI` followed by white space, then by plain text
// or by a string, whose bytes may be anything.
const IMAGE_END = /EI(?=$|\s[\t\n\r -~]{10}|\s[\t\n\r -~]*(?:\(|$))/g;

// Each open `q` keeps a state in memory. The most of any real file: 5 of them, and 103 operands.
const MAX_OPEN = 10_000;

/**
 * The operators of a content stream, one byte per character (latin1), as the data of inline images requires.
 * An inline image is `BI`, then an `ID` that holds its dictionary and ends after its data.
 */
export function* operators(source: string): Generator<Operator> {
  const tokens = new RegExp(TOKEN);
  let operands: Operator['operands'] = [];
  let open = 0;
  let packedEnd = 0;
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    let text = match[0];
    const at = match.index;
    if (text === '(') {
      tokens.lastIndex = stringEnd(source, at + 1);
      text = source.slice(at, tokens.lastIndex);
    }
    if (text.startsWith('%')) continue;
    if (OPERAND.test(text)) {
      operands.push({ text, at });
      if (operands.length > MAX_OPEN) throw failure(422, 'A drawing has too many operands');
      continue;
    }
    if (text === 'q') open++;
    if (text === 'Q') open = Math.max(open - 1, 0);
    if (open > MAX_OPEN) throw failure(422, 'A drawing has too many open states');
    if (text === 'ID') {
      // Plain text too when it is packed in ASCII: its own end comes first.
      const packed = operands.some(({ text }) => text === '/A85' || text === '/ASCII85Decode');
      // Not searched again once none is left: it would be read to the end for each image.
      if (packed && packedEnd >= 0) packedEnd = source.indexOf('~>', at);
      IMAGE_END.lastIndex = packed ? Math.max(packedEnd, at) : at;
      const last = IMAGE_END.exec(source);
      if (!last) throw new Error('Inline image without an end');
      tokens.lastIndex = last.index + 2;
    }
    yield { name: text, operands, start: operands[0]?.at ?? at, end: tokens.lastIndex };
    operands = [];
  }
}

type Side = { space: string | null; replaced: boolean };
type State = { fill: Side; stroke: Side };

/**
 * Pure black goes to the black ink alone. Greys stay as they are: moved to that ink, they would print lighter.
 * `isRgb` tells whether a colour space is RGB: a name of the ColorSpace resources, or DeviceRGB.
 * `isImage` tells whether `Do` draws an image: a stencil takes the colour, never its space.
 */
export function blackToK(
  source: string,
  isRgb: (name: string) => boolean,
  isImage: (name: string) => boolean = () => false,
): string {
  let out = '';
  let copied = 0;
  let state: State = { fill: { space: null, replaced: false }, stroke: { space: null, replaced: false } };
  const stack: State[] = [];
  const replace = (from: number, to: number, text: string) => {
    out += source.slice(copied, from) + text;
    if (out.length > MAX_READ) throw tooLong();
    copied = to;
  };
  for (const { name: operator, operands, start, end } of operators(source)) {
    const black = operands.length === 3 && operands.every((operand) => Number(operand.text) === 0);
    const stroking = operator === operator.toUpperCase();
    const side = stroking ? state.stroke : state.fill;
    const gray = stroking ? '0 G' : '0 g';
    const select = (which: Side, choice: 'cs' | 'CS') => `/${which.space} ${choice} `;
    switch (operator) {
      case 'q':
        stack.push({ fill: { ...state.fill }, stroke: { ...state.stroke } });
        break;
      case 'Q':
        state = stack.pop() ?? state;
        break;
      case 'rg':
      case 'RG':
        side.space = 'DeviceRGB';
        side.replaced = black;
        if (black) replace(start, end, gray);
        break;
      case 'g':
      case 'G':
      case 'k':
      case 'K':
        side.space = null;
        side.replaced = false;
        break;
      case 'cs':
      case 'CS':
        side.space = operands[0]?.text.slice(1) ?? null;
        side.replaced = false;
        // ponytail: a space used without a colour paints a black in four inks. No map of the trials does it.
        break;
      case 'sc':
      case 'SC':
      case 'scn':
      case 'SCN':
        if (side.space !== null && isRgb(side.space) && black) {
          replace(start, end, gray);
          side.replaced = true;
        } else if (side.replaced) {
          // The space was left by our own `g`: select it again before the next colour.
          replace(start, start, select(side, stroking ? 'CS' : 'cs'));
          side.replaced = false;
        }
        break;
      case 'Do': {
        if (isImage(operands[0]?.text.slice(1) ?? '')) break;
        // A form inherits the colours and their spaces: it must find the ones its author wrote.
        const { fill, stroke } = state;
        const original =
          (fill.replaced ? `${select(fill, 'cs')}0 0 0 scn ` : '') +
          (stroke.replaced ? `${select(stroke, 'CS')}0 0 0 SCN ` : '');
        if (original) replace(start, end, `q ${original}${source.slice(start, end)} Q`);
        break;
      }
    }
  }
  return out + source.slice(copied);
}

const name = PDFName.of;
export const dictOf = (object: PDFObject | undefined): PDFDict | undefined =>
  object instanceof PDFRawStream ? object.dict : object instanceof PDFDict ? object : undefined;
/** What the resources of a drawing call `key`, or undefined. */
export const resource = (resources: PDFDict | undefined, kind: string, key: string) =>
  dictOf(resources?.lookup(name(kind)))?.lookup(name(key));

/** `space`: a colour space, once looked up. */
export function isRgbSpace(space: PDFObject | undefined): boolean {
  if (!(space instanceof PDFArray)) return space === name('DeviceRGB');
  const family = space.size() > 0 ? space.lookup(0) : undefined;
  if (family !== name('ICCBased')) return family === name('DeviceRGB') || family === name('CalRGB');
  const components = dictOf(space.lookup(1))?.lookup(name('N'));
  return components instanceof PDFNumber && components.asNumber() === 3;
}

// Unpacked data is outside the heap, whose limit does not hold it: each stream is unpacked once, and never beyond
// what is left for its file.
const texts = new WeakMap<PDFRawStream, string>();
const used = new WeakMap<PDFContext, number>();
const read = (stream: PDFObject | undefined): string => {
  if (!(stream instanceof PDFRawStream)) throw new Error('A drawing is missing');
  const known = texts.get(stream);
  if (known !== undefined) return known;
  const { dict, contents } = stream;
  const [filter, parms] = ['Filter', 'DecodeParms'].map((key) => {
    const value = dict.lookup(name(key));
    return value instanceof PDFArray && value.size() < 2 ? value.asArray()[0] && value.lookup(0) : value;
  });
  // What Chromium, `overlay` and Ghostscript write.
  if ((filter && filter !== name('FlateDecode')) || dictOf(parms)?.has(name('Predictor')))
    throw failure(422, 'A drawing is compressed in a way that is not supported');
  const left = MAX_READ - (used.get(dict.context) ?? 0);
  let data = contents;
  try {
    if (filter) data = inflateSync(contents, { maxOutputLength: Math.max(left, 1) });
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? tooLong() : error;
  }
  if (data.length > left) throw tooLong();
  used.set(dict.context, MAX_READ - left + data.length);
  const text = Buffer.from(data).toString('latin1');
  texts.set(stream, text);
  return text;
};
export type Drawing = { source: string; resources: PDFDict | undefined };
/** `at`: a page, from 0. Its parts are read as if a space was between them. */
export function pageDrawing(pdf: PDFDocument, at = 0): Drawing {
  const { node } = pdf.getPage(at);
  const contents = node.Contents();
  const parts =
    contents instanceof PDFArray ? contents.asArray().map((_, i) => contents.lookup(i)) : [contents];
  return { source: contents ? parts.map(read).join('\n') : '', resources: node.Resources() };
}
/** The content of an object to draw. Without resources, it uses those of the page. */
export const drawingOf = (stream: PDFRawStream, page: Drawing): Drawing => ({
  source: read(stream),
  resources: dictOf(stream.dict.lookup(name('Resources'))) ?? page.resources,
});
/** A form or the tile of a pattern: they hold operators, as the page does. */
export const isDrawing = (object: PDFObject | undefined): object is PDFRawStream =>
  object instanceof PDFRawStream &&
  (object.dict.lookup(name('Subtype')) === name('Form') || object.dict.has(name('PatternType')));

/** Moves the pure black of the pages, and of all they draw, to the black ink. */
export function blackenPdf(pdf: PDFDocument): void {
  const { context } = pdf;
  const blacken = ({ source, resources }: Drawing) =>
    Buffer.from(
      blackToK(
        source,
        (key) => key === 'DeviceRGB' || isRgbSpace(resource(resources, 'ColorSpace', key)),
        (key) => dictOf(resource(resources, 'XObject', key))?.lookup(name('Subtype')) === name('Image'),
      ),
      'latin1',
    );
  const pages = pdf.getPages().map((_, i) => pageDrawing(pdf, i));
  const [first] = pages as [Drawing];
  // Each object once, however often it is drawn.
  // ponytail: a form of a later page, without resources, looks for its colours in those of the first one. Neither
  // Chromium nor `overlay` writes any.
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!isDrawing(object)) continue;
    const stream = context.flateStream(blacken(drawingOf(object, first)));
    for (const [key, value] of object.dict.entries())
      if (!['Length', 'Filter', 'DecodeParms'].some((own) => key === name(own))) stream.dict.set(key, value);
    context.assign(ref, stream);
  }
  for (const [i, { node }] of pdf.getPages().entries())
    node.set(name('Contents'), context.register(context.flateStream(blacken(pages[i] as Drawing))));
}
