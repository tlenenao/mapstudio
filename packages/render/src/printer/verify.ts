import {
  PDFArray,
  type PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
} from 'pdf-lib';
import {
  type Drawing,
  dictOf,
  drawingOf,
  isDrawing,
  isRgbSpace,
  operators,
  pageDrawing,
  resource,
} from './black.ts';
import type { Box } from './boxes.ts';

const name = PDFName.of;
const LOAD = { updateMetadata: false, ignoreEncryption: true };

/** Every dictionary of the file, those inside others included, and every colour space written as a list. */
export function* everything(pdf: PDFDocument): Generator<PDFDict | PDFArray> {
  // Without recursion: a file may nest as deep as it likes.
  const left: PDFObject[] = pdf.context.enumerateIndirectObjects().map(([, object]) => object);
  for (let object = left.pop(); object; object = left.pop()) {
    const dict = dictOf(object);
    if (dict) {
      yield dict;
      for (const value of dict.values()) left.push(value);
    } else if (object instanceof PDFArray) {
      yield object;
      for (const value of object.asArray()) left.push(value);
    }
  }
}

const KINDS = ['fills', 'lines', 'pictures', 'glyphs'] as const;
type Counts = Record<(typeof KINDS)[number], number>;
const FILLS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const LINES = new Set(['S', 's', 'B', 'B*', 'b', 'b*']);
const TEXTS = new Set(['Tj', 'TJ', "'", '"']);

// Bytes of a string as it is written. A line cut by a backslash counts for nothing.
const byteLength = (text: string): number =>
  text.startsWith('(')
    ? text
        .slice(1, -1)
        .replace(/\\(\r\n|[0-7]{1,3}|[\s\S])/g, (_, escaped) => (/[\r\n]/.test(escaped) ? '' : '.')).length
    : Math.ceil(text.replace(/[^0-9A-Fa-f]/g, '').length / 2);

/** What the page paints, forms included, as often as they are drawn. */
export function countObjects(pdf: PDFDocument): Counts {
  const page = pageDrawing(pdf);
  // `null`: being counted. A form drawn many times over is counted once.
  const known = new Map<PDFRawStream, Counts | null>();
  const add = (total: Counts, more: Counts) => {
    for (const kind of KINDS) total[kind] += more[kind];
  };
  const formOf = (stream: PDFRawStream, depth: number): Counts => {
    const counted = known.get(stream);
    if (counted) return counted;
    if (counted === null || depth > 100) throw new Error('Drawings nested without end');
    known.set(stream, null);
    const counts = count(drawingOf(stream, page), depth);
    known.set(stream, counts);
    return counts;
  };
  const count = ({ source, resources }: Drawing, depth: number): Counts => {
    const total: Counts = { fills: 0, lines: 0, pictures: 0, glyphs: 0 };
    // `pattern`: Ghostscript paints a gradient as a picture. `codeSize`: bytes of a glyph.
    let state = { pattern: false, codeSize: 1 };
    const stack: (typeof state)[] = [];
    for (const { name: operator, operands } of operators(source)) {
      const last = operands.at(-1)?.text ?? '';
      if (operator === 'q') stack.push({ ...state });
      else if (operator === 'Q') state = stack.pop() ?? state;
      else if (['g', 'rg', 'k', 'cs', 'sc', 'scn'].includes(operator))
        state.pattern = operator === 'scn' && last.startsWith('/');
      else if (operator === 'Tf') {
        const font = dictOf(resource(resources, 'Font', operands[0]?.text.slice(1) ?? ''));
        // ponytail: every composite font seen has codes of two bytes.
        state.codeSize = font?.lookup(name('Subtype')) === name('Type0') ? 2 : 1;
      } else if (TEXTS.has(operator)) {
        for (const { text } of operands)
          if (/^[(<]/.test(text)) total.glyphs += Math.floor(byteLength(text) / state.codeSize);
      } else if (operator === 'ID') total.pictures++;
      else if (operator === 'Do') {
        const object = resource(resources, 'XObject', last.slice(1));
        if (object instanceof PDFRawStream && isDrawing(object)) add(total, formOf(object, depth + 1));
        else total.pictures++;
      }
      if (FILLS.has(operator) && !state.pattern) total.fills++;
      if (LINES.has(operator)) total.lines++;
    }
    return total;
  };
  return count(page, 0);
}

const boxOf = (pdf: PDFDocument, key: string): Box | null => {
  const { node } = pdf.getPage(0);
  const box = key === 'MediaBox' ? node.MediaBox() : node.lookup(name(key));
  if (!(box instanceof PDFArray) || box.size() !== 4) return null;
  return box.asArray().map((_, i) => box.lookup(i, PDFNumber).asNumber()) as Box;
};
// Points: 0.007 mm.
const NOISE = 0.02;

function boxProblems(before: PDFDocument, after: PDFDocument): string[] {
  const media = boxOf(after, 'MediaBox');
  const sheet = boxOf(before, 'MediaBox');
  if (!media || !sheet) return ['MediaBox is missing'];
  const problems: string[] = [];
  let parent = media;
  for (const key of ['MediaBox', 'BleedBox', 'TrimBox']) {
    const box = boxOf(after, key);
    const asked = boxOf(before, key);
    if (!box) {
      problems.push(`${key} is missing`);
      continue;
    }
    const [x0, y0, x1, y1] = box;
    const [left, bottom, right, top] = parent;
    if (
      x0 < left - NOISE ||
      y0 < bottom - NOISE ||
      x1 > right + NOISE ||
      y1 > top + NOISE ||
      x0 >= x1 ||
      y0 >= y1
    )
      problems.push(`${key} is outside the box around it`);
    // From the corner of the sheet, which may move.
    if (
      asked?.some(
        (at, i) => Math.abs(at - (sheet[i % 2] ?? 0) - ((box[i] ?? 0) - (media[i % 2] ?? 0))) > NOISE,
      )
    )
      problems.push(`${key} moved`);
    parent = box;
  }
  return problems;
}

function intentProblems(pdf: PDFDocument): string[] {
  const problems: string[] = [];
  const metadata = pdf.catalog.lookup(name('Metadata'));
  const xmp = metadata instanceof PDFRawStream ? textOf(metadata) : '';
  if (!/pdfxid:GTS_PDFXVersion(?:=['"]|>)PDF\/X-4['"<]/.test(xmp))
    problems.push('The version of PDF/X is missing');
  const intents = pdf.catalog.lookup(name('OutputIntents'));
  const found = (
    intents instanceof PDFArray ? intents.asArray().map((_, i) => dictOf(intents.lookup(i))) : []
  ).filter((intent) => intent?.lookup(name('S')) === name('GTS_PDFX'));
  if (found.length !== 1) problems.push(`${found.length} output intents instead of one`);
  for (const intent of found) {
    if (!intent?.lookup(name('OutputConditionIdentifier'))) problems.push('The output intent has no name');
    const profile = intent?.lookup(name('DestOutputProfile'));
    // An ICC header: the class of the device, then its colours.
    if (!(profile instanceof PDFRawStream) || textOf(profile).slice(12, 20) !== 'prtrCMYK')
      problems.push('The output intent has no CMYK profile');
  }
  return problems;
}
const textOf = (stream: PDFRawStream) => drawingOf(stream, { source: '', resources: undefined }).source;

const RGB_IMAGE = new Set(['/RGB', '/DeviceRGB']);
function contentProblems(pdf: PDFDocument): string[] {
  const problems = new Set<string>();
  const page = pageDrawing(pdf);
  const drawings = [page];
  for (const object of everything(pdf)) {
    const values = object instanceof PDFArray ? object.asArray() : object.values();
    if (values.includes(name('DeviceRGB')) || (object instanceof PDFArray && isRgbSpace(object)))
      problems.add('A colour space is still RGB');
    if (object instanceof PDFArray) continue;
    if (object.has(name('JS')) || object.lookup(name('S')) === name('JavaScript')) problems.add('A script');
    const subtype = object.lookup(name('Subtype'));
    if (object.lookup(name('Type')) !== name('Font') || subtype === name('Type0')) continue;
    if (subtype === name('Type3')) {
      const glyphs = dictOf(object.lookup(name('CharProcs')));
      const own = dictOf(object.lookup(name('Resources'))) ?? page.resources;
      for (const key of glyphs?.keys() ?? []) {
        const glyph = glyphs?.lookup(key);
        if (glyph instanceof PDFRawStream) drawings.push({ source: textOf(glyph), resources: own });
      }
      continue;
    }
    const descriptor = dictOf(object.lookup(name('FontDescriptor')));
    if (
      !['FontFile', 'FontFile2', 'FontFile3'].some(
        (key) => descriptor?.lookup(name(key)) instanceof PDFRawStream,
      )
    )
      problems.add(`The font ${object.lookup(name('BaseFont')) ?? 'without a name'} is not embedded`);
  }
  for (const [, object] of pdf.context.enumerateIndirectObjects())
    if (isDrawing(object)) drawings.push(drawingOf(object, page));
  for (const { source } of drawings)
    for (const { name: operator, operands } of operators(source))
      if (
        operator === 'rg' ||
        operator === 'RG' ||
        (/^(?:cs|CS|ID)$/.test(operator) && operands.some(({ text }) => RGB_IMAGE.has(text)))
      )
        problems.add('A colour is still RGB');
  return [...problems];
}

/**
 * What went wrong in a conversion, in words for the log; empty when nothing was found.
 * This is not a validation of PDF/X-4: only what is read here is known.
 */
export async function verifyPrinterPdf(before: Uint8Array, after: Uint8Array): Promise<string[]> {
  const [source, result] = await Promise.all([PDFDocument.load(before, LOAD), PDFDocument.load(after, LOAD)]);
  // Its texts and streams cannot be read.
  if (result.isEncrypted) return ['The file is encrypted'];
  if (result.getPageCount() !== 1) return [`${result.getPageCount()} pages instead of one`];
  const [had, has] = [countObjects(source), countObjects(result)];
  return [
    ...KINDS.filter((kind) => has[kind] < had[kind]).map((kind) => `${had[kind] - has[kind]} ${kind} lost`),
    ...boxProblems(source, result),
    ...intentProblems(result),
    ...contentProblems(result),
  ];
}
