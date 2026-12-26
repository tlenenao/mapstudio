import {
  PDFArray,
  type PDFDict,
  type PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
} from 'pdf-lib';
import { failure } from '../failure.ts';
import { loadPdf } from '../pdf.ts';
import {
  type Drawing,
  dictOf,
  drawingOf,
  isDrawing,
  isRgbSpace,
  MAX_READ,
  operators,
  pageDrawing,
  resource,
  tooLong,
} from './black.ts';
import type { Box } from './boxes.ts';

const name = PDFName.of;
const LOAD = { ignoreEncryption: true };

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
// `isHidden`: something is there that nobody sees: a text without paint, or what a layer that is off holds.
type Counts = Record<(typeof KINDS)[number], number> & { isHidden?: true };
const FILLS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const LINES = new Set(['S', 's', 'B', 'B*', 'b', 'b*']);
const PAINTS = new Set([...FILLS, ...LINES, 'n']);

// Bytes of a string as it is written. A line cut by a backslash counts for nothing.
const byteLength = (text: string): number =>
  text.startsWith('(')
    ? text
        .slice(1, -1)
        .replace(/\\(\r\n|[0-7]{1,3}|[\s\S])/g, (_, escaped) => (/[\r\n]/.test(escaped) ? '' : '.')).length
    : Math.ceil(text.replace(/[^0-9A-Fa-f]/g, '').length / 2);

// A space, or nothing. Of two bytes: the space of Unicode, or the glyph that has this place in most fonts.
function isBlank(text: string, codeSize: number): boolean {
  const written = text.startsWith('(')
    ? text.slice(1, -1).replace(/\\(\r\n|[0-7]{1,3}|[\s\S])/g, (_, escaped) => {
        if (/^[0-7]/.test(escaped)) return String.fromCharCode(Number.parseInt(escaped, 8));
        return /[\r\n]/.test(escaped) ? '' : /[nrtbf]/.test(escaped) ? ' ' : escaped;
      })
    : text
        .replace(/[^0-9A-Fa-f]/g, '')
        .replace(/..?/g, (pair) => String.fromCharCode(Number.parseInt(pair.padEnd(2, '0'), 16)));
  return codeSize === 2
    ? written.replaceAll('\0 ', '').replaceAll('\0\u0003', '') === ''
    : written.trim() === '';
}

type Matrix = [number, number, number, number, number, number];
type Place = { matrix: Matrix; clip: Box; mode: number; isOff: boolean; cut: Cut | null };
// The texts that cut what comes next, where they are, and whether something was painted through them.
type Cut = { box: Box; isUsed: boolean };
const PLAIN: Matrix = [1, 0, 0, 1, 0, 0];
// First `inner`, then `outer`.
const compose = (inner: Matrix, outer: Matrix): Matrix => {
  const [a, b, c, d, e, f] = inner;
  const [A, B, C, D, E, F] = outer;
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
};
// Nothing drawn through it has an area.
const isFlat = ([a, b, c, d]: Matrix) => a * d === b * c;
const moved = (matrix: Matrix, x: number, y: number) => compose([1, 0, 0, 1, x, y], matrix);

// The box around some points, in the space of the sheet.
const NOWHERE: Box = [Infinity, Infinity, -Infinity, -Infinity];
const around = (box: Box, matrix: Matrix, x: number, y: number): Box => {
  const [, , , , e, f] = moved(matrix, x, y);
  return [Math.min(box[0], e), Math.min(box[1], f), Math.max(box[2], e), Math.max(box[3], f)];
};
const aroundBox = (box: Box, matrix: Matrix, [x0, y0, x1, y1]: Box): Box =>
  [x0, x1].reduce((all, x) => around(around(all, matrix, x, y0), matrix, x, y1), box);
const joined = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];
const shared = (a: Box, b: Box): Box => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
];
// A line that lies flat has no area; a clip needs one. What cannot be compared, for lack of a number, is seen.
const seen = (box: Box, clip: Box, margin = 0) =>
  !(clip[0] >= clip[2] || clip[1] >= clip[3]) &&
  !(box[0] - margin > clip[2] || box[2] + margin < clip[0]) &&
  !(box[1] - margin > clip[3] || box[3] + margin < clip[1]);
const numbersOf = <T extends number[]>(list: PDFObject | undefined, size: number): T | null =>
  list instanceof PDFArray && list.size() === size
    ? (list.asArray().map((_, i) => list.lookup(i, PDFNumber).asNumber()) as T)
    : null;

/** Whether a layer, or a group of layers, is not shown. `overlay` lists each layer that is off. */
function layersOff(pdf: PDFDocument): (layer: PDFObject | undefined) => boolean {
  const state = dictOf(dictOf(pdf.catalog.lookup(name('OCProperties')))?.lookup(name('D')));
  const listOf = (list: PDFObject | undefined) =>
    list instanceof PDFArray ? list.asArray().map((_, i) => list.lookup(i)) : [list];
  const off = new Set(listOf(state?.lookup(name('OFF'))).filter(Boolean));
  return (layer) => {
    if (off.size === 0 || !layer) return false;
    // ponytail: a group is shown with any of its layers, its usual rule. The others (P, VE) are not read.
    const group = dictOf(layer)?.lookup(name('OCGs'));
    return group ? listOf(group).every((one) => off.has(one)) : off.has(layer);
  };
}

/**
 * What a page paints, `at` from 0, forms included, as often as they are drawn, except what is wholly outside the sheet or its
 * clip: Ghostscript leaves it out. A gradient counts as the picture it becomes. `allGlyphs` counts the hidden ones too:
 * Ghostscript may join several texts into one, which starts outside.
 * ponytail: a text is known by where it starts, as widths are not read; one that comes in from outside is not counted.
 */
export function countObjects(pdf: PDFDocument, allGlyphs = false, at = 0): Counts {
  const page = pageDrawing(pdf, at);
  const total: Counts = { fills: 0, lines: 0, pictures: 0, glyphs: 0 };
  const isOff = layersOff(pdf);
  const cuts = new Set<Cut>();
  let read = 0;

  const draw = ({ source, resources }: Drawing, place: Place, depth: number): void => {
    // Forms count each time they are drawn: hostile ones may be drawn more often than there are atoms. Each costs
    // something, even an empty one.
    read += source.length + 1000;
    if (read > MAX_READ) throw tooLong(at);
    if (depth > 100) throw failure(422, 'Drawings nested without end');
    // `fill` and `stroke`: the kind of pattern they paint with, 0 for none. `codeSize`: bytes of a glyph.
    let state = { ...place, width: 1, fill: 0, stroke: 0, size: 0, codeSize: 1, leading: 0 };
    const stack: (typeof state)[] = [];
    let path = NOWHERE;
    // Where the next segment starts: alone, it paints nothing.
    let from: [number, number] | null = null;
    let clips = false;
    let line = PLAIN;
    // Letters written since the line started, in font sizes: each is taken as wide as it is high.
    let written = 0;
    // For each mark that is open, whether it is that of a layer that is off.
    const marks: boolean[] = [];
    const isUnseen = () => place.isOff || marks.includes(true);
    const paint = (box: Box) => {
      if (isUnseen()) total.isHidden = true;
      else if (state.cut && seen(box, state.cut.box)) state.cut.isUsed = true;
    };
    const patternOf = (operand: string) => {
      if (!operand.startsWith('/')) return 0;
      const kind = dictOf(resource(resources, 'Pattern', operand.slice(1)))?.lookup(name('PatternType'));
      return kind instanceof PDFNumber ? kind.asNumber() : 0;
    };
    const add = (kind: (typeof KINDS)[number], box: Box, count = 1, margin = 0) => {
      if ((allGlyphs && kind === 'glyphs') || seen(box, state.clip, margin)) total[kind] += count;
    };
    const addPicture = () => {
      const box = aroundBox(NOWHERE, state.matrix, [0, 0, 1, 1]);
      paint(box);
      if (!isFlat(state.matrix)) add('pictures', box);
    };
    const newLine = (x: number, y: number) => {
      line = moved(line, x, y);
      written = 0;
    };

    for (const { name: operator, operands } of operators(source)) {
      const last = operands.at(-1)?.text ?? '';
      const number = (i: number) => Number(operands[i]?.text);
      switch (operator) {
        case 'q':
          stack.push({ ...state });
          break;
        case 'Q':
          state = stack.pop() ?? state;
          break;
        case 'BMC':
        case 'BDC':
          marks.push(operands[0]?.text === '/OC' && isOff(resource(resources, 'Properties', last.slice(1))));
          break;
        case 'EMC':
          marks.pop();
          break;
        case 'cm':
          state.matrix = compose([0, 1, 2, 3, 4, 5].map(number) as Matrix, state.matrix);
          break;
        case 'w':
          state.width = number(0);
          break;
        case 'm':
          from = [number(0), number(1)];
          break;
        case 'l':
        case 'c':
        case 'v':
        case 'y':
          if (from) path = around(path, state.matrix, ...from);
          from = null;
          for (let i = 0; i < operands.length; i += 2)
            path = around(path, state.matrix, number(i), number(i + 1));
          break;
        case 're':
          path = aroundBox(path, state.matrix, [
            number(0),
            number(1),
            number(0) + number(2),
            number(1) + number(3),
          ]);
          break;
        case 'W':
        case 'W*':
          clips = true;
          break;
        case 'g':
        case 'rg':
        case 'k':
        case 'cs':
        case 'sc':
        case 'scn':
          state.fill = patternOf(operator === 'scn' ? last : '');
          break;
        case 'G':
        case 'RG':
        case 'K':
        case 'CS':
        case 'SC':
        case 'SCN':
          state.stroke = patternOf(operator === 'SCN' ? last : '');
          break;
        case 'BT':
          line = PLAIN;
          written = 0;
          break;
        case 'Tm':
          line = [0, 1, 2, 3, 4, 5].map(number) as Matrix;
          written = 0;
          break;
        case 'Tr':
          state.mode = number(0);
          break;
        case 'TL':
          state.leading = number(0);
          break;
        case 'TD':
          state.leading = -number(1);
          newLine(number(0), number(1));
          break;
        case 'Td':
          newLine(number(0), number(1));
          break;
        case 'T*':
          newLine(0, -state.leading);
          break;
        case 'Tf': {
          const font = dictOf(resource(resources, 'Font', operands[0]?.text.slice(1) ?? ''));
          state.size = Math.abs(number(1));
          // ponytail: every composite font seen has codes of two bytes.
          state.codeSize = font?.lookup(name('Subtype')) === name('Type0') ? 2 : 1;
          break;
        }
        case "'":
        case '"':
        case 'Tj':
        case 'TJ': {
          if (operator === "'" || operator === '"') newLine(0, -state.leading);
          const isWritten = operands.some(({ text }) => /^[(<]/.test(text) && !isBlank(text, state.codeSize));
          const matrix = compose(line, state.matrix);
          // A number moves what follows, in thousandths.
          for (const { text } of operands)
            written += /^[(<]/.test(text)
              ? Math.floor(byteLength(text) / state.codeSize)
              : Math.max(0, -Number(text) / 1000 || 0);
          // ponytail: wider than the text, as widths are not read: what is painted just beside a cut counts.
          const { size } = state;
          const box = aroundBox(NOWHERE, matrix, [0, -size, written * size, size]);
          // 3: neither filled nor drawn. 7: it only cuts what comes next.
          if (isWritten && (state.mode === 3 || isUnseen())) total.isHidden = true;
          else if (isWritten && state.mode === 7) {
            state.cut ??= { box, isUsed: false };
            state.cut.box = joined(state.cut.box, box);
            cuts.add(state.cut);
          } else if (isWritten) paint(box);
          // Ghostscript draws the letters of a gradient in another way.
          if (state.fill === 2) break;
          if (isFlat(matrix)) break;
          const start = around(NOWHERE, matrix, 0, 0);
          for (const { text } of operands)
            if (/^[(<]/.test(text)) add('glyphs', start, Math.floor(byteLength(text) / state.codeSize));
          break;
        }
        case 'sh':
          paint(state.clip);
          add('pictures', state.clip);
          break;
        case 'ID':
          addPicture();
          break;
        case 'Do': {
          const object = resource(resources, 'XObject', last.slice(1));
          const isLeftOut = object instanceof PDFRawStream && isOff(object.dict.lookup(name('OC')));
          if (!(object instanceof PDFRawStream && isDrawing(object))) {
            if (isLeftOut) total.isHidden = true;
            addPicture();
            break;
          }
          const matrix = compose(
            numbersOf<Matrix>(object.dict.lookup(name('Matrix')), 6) ?? PLAIN,
            state.matrix,
          );
          const box = numbersOf<Box>(object.dict.lookup(name('BBox')), 4);
          const clip = box ? shared(state.clip, aroundBox(NOWHERE, matrix, box)) : state.clip;
          draw(
            drawingOf(object, page),
            { matrix, clip, mode: state.mode, isOff: isUnseen() || isLeftOut, cut: state.cut },
            depth + 1,
          );
          break;
        }
      }
      if (!PAINTS.has(operator)) continue;
      // Half of the width, in the longest direction.
      const [a, b, c, d] = state.matrix;
      const margin = (state.width / 2) * Math.max(Math.hypot(a, b), Math.hypot(c, d));
      if (path !== NOWHERE) {
        if (operator !== 'n') paint(path);
        if (FILLS.has(operator)) add(state.fill === 2 ? 'pictures' : 'fills', path);
        if (LINES.has(operator) && state.stroke !== 2) add('lines', path, 1, margin);
      }
      if (clips) state.clip = shared(state.clip, path);
      clips = false;
      path = NOWHERE;
      from = null;
    }
  };
  draw(
    page,
    { matrix: PLAIN, clip: boxOf(pdf, 'MediaBox', at) ?? NOWHERE, mode: 0, isOff: false, cut: null },
    0,
  );
  if ([...cuts].some(({ isUsed }) => !isUsed)) total.isHidden = true;
  return total;
}

const boxOf = (pdf: PDFDocument, key: string, at: number): Box | null => {
  const { node } = pdf.getPage(at);
  // The only one that a page may take from its parent.
  return numbersOf<Box>(key === 'MediaBox' ? node.MediaBox() : node.lookup(name(key)), 4);
};
// Points: 0.007 mm.
const NOISE = 0.02;

function boxProblems(before: PDFDocument, after: PDFDocument, at: number): string[] {
  const media = boxOf(after, 'MediaBox', at);
  const sheet = boxOf(before, 'MediaBox', at);
  if (!media || !sheet) return ['MediaBox is missing'];
  const problems: string[] = [];
  let parent = media;
  for (const key of ['MediaBox', 'BleedBox', 'TrimBox']) {
    const box = boxOf(after, key, at);
    const asked = boxOf(before, key, at);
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
  // They would change what the boxes say. Ghostscript writes none of them.
  const { node } = after.getPage(at);
  const others = { Rotate: node.Rotate(), UserUnit: node.get(name('UserUnit')), CropBox: node.CropBox() };
  for (const [key, value] of Object.entries(others)) if (value) problems.push(`${key} is set`);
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

/** The four of a printer, and none at all. */
export const INKS = new Set<unknown>(['Cyan', 'Magenta', 'Yellow', 'Black', 'None'].map(name));
// A colour space that asks for another ink.
function isSpot(space: PDFArray): boolean {
  if (space.size() < 4) return false;
  const [family, inks] = [space.lookup(0), space.lookup(1)];
  if (family === name('Separation')) return !INKS.has(inks);
  return (
    family === name('DeviceN') && !(inks instanceof PDFArray && inks.asArray().every((ink) => INKS.has(ink)))
  );
}
const RGB_IMAGE = new Set(['/RGB', '/DeviceRGB']);
function contentProblems(pdf: PDFDocument): string[] {
  const problems = new Set<string>();
  const drawings = pdf.getPages().map((_, i) => pageDrawing(pdf, i));
  // Only the operators are read below: it does not matter whose resources go with them.
  const [page] = drawings as [Drawing];
  for (const object of everything(pdf)) {
    const values = object instanceof PDFArray ? object.asArray() : object.values();
    if (values.includes(name('DeviceRGB')) || (object instanceof PDFArray && isRgbSpace(object)))
      problems.add('A colour space is still RGB');
    if (object instanceof PDFArray) {
      if (isSpot(object)) problems.add('A colour has an ink of its own');
      continue;
    }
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

/** The result alone went over a limit: the page did not. */
export const resultTooLong = () =>
  failure(
    422,
    'Once converted for a printer, the page is too long to check: remove the gradients along the lines of the maps, or show fewer objects',
  );

/**
 * What went wrong in a conversion, in words for the log; empty when nothing was found.
 * This is not a validation of PDF/X-4: only what is read here is known.
 */
export async function verifyPrinterPdf(before: Uint8Array, after: Uint8Array): Promise<string[]> {
  const source = await loadPdf(before, LOAD);
  const had = source.getPages().map((_, i) => countObjects(source, false, i));
  const result = await loadPdf(after, LOAD);
  // Its texts and streams cannot be read.
  if (result.isEncrypted) return ['The file is encrypted'];
  const pages = result.getPageCount();
  if (pages !== had.length) return [`${pages} pages instead of ${had.length}`];
  try {
    // Page by page: what one has more would hide what another one lost.
    const ofPages = had.flatMap((before, i) => {
      const has = countObjects(result, true, i);
      const problems = [
        ...KINDS.filter((kind) => has[kind] < before[kind]).map(
          (kind) => `${before[kind] - has[kind]} ${kind} lost`,
        ),
        ...boxProblems(source, result, i),
      ];
      return pages > 1 ? problems.map((problem) => `page ${i + 1}: ${problem}`) : problems;
    });
    return [...ofPages, ...intentProblems(result), ...contentProblems(result)];
  } catch (error) {
    // Any limit of what is read.
    throw (error as { statusCode?: number }).statusCode === 422
      ? Object.assign(resultTooLong(), { cause: error })
      : error;
  }
}
