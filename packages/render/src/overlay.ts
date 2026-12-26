// Lays printed maps, as vectors, between two prints of the same pages (ADR-11).
// Map files come from outside. They are read in a process of their own, with limits on its time and memory.
import { deflateSync, inflateSync } from 'node:zlib';
import { convert, type Rect } from '@mapstudio/core';
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { failure } from './failure.ts';
import { loadPdf, WholeParser } from './pdf.ts';
import { runThread } from './thread.ts';

export type MapFrame = {
  // Of the block: names the map in the errors.
  id: string;
  // From 0.
  page: number;
  // Millimetres from the top left corner of the trimmed page, and degrees clockwise: those of the block.
  rect: Rect;
  rotation: number;
  // Painted here too: under a map laid over another one, the frame of the page is hidden.
  background: string;
  pdf: Uint8Array;
};
export type OverlayInput = {
  // Two prints of the same pages, on sheets of the same size. `above` has a transparent background.
  below: Uint8Array;
  above: Uint8Array | null;
  // In painting order, page after page.
  maps: readonly MapFrame[];
  // Millimetres between the edge of the sheet and that of the trimmed page: the bleed and the band, or 0.
  offset: number;
  // Millimetres along the edges of the sheet, for the crop marks: no map goes there.
  band?: number;
};

const MM = convert(1, 'mm', 'pt');
// Millimetres. Beyond, the map was not asked at the size of its frame.
const SIZE_TOLERANCE = 0.5;
// Hides the noise of the computations, and joins two prints of the same page.
const NOISE = 0.01;
// The largest map of the trials, an A3 page with a background in pictures: 3 MB, 18 MB once unpacked.
const MAX_FILE = 32 * 1024 * 1024;
const MAX_UNPACKED = 128 * 1024 * 1024;
// Operators, for each drawing: the page, and every object it is made of.
const MAX_DRAWING = 32 * 1024 * 1024;

const name = PDFName.of;
const nameSet = (...names: string[]) => new Set<unknown>(names.map(name));

// Written for whoever reads the message. Any other error means that the file is damaged.
class MapError extends Error {}

// The names and the operators of a drawing: do they paint, do they stay inside, is all they use there?
// Everything else is left to whoever draws the result.
const USED: Record<string, string> = {
  Do: 'XObject',
  Tf: 'Font',
  gs: 'ExtGState',
  sh: 'Shading',
  cs: 'ColorSpace',
  CS: 'ColorSpace',
  scn: 'Pattern',
  SCN: 'Pattern',
  BDC: 'Properties',
};
const BUILT_IN = nameSet('DeviceGray', 'DeviceRGB', 'DeviceCMYK', 'Pattern');
const PAINTS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'Do', 'sh', 'Tj', 'TJ', "'", '"']);
// All there are, with the three words of a dictionary. A reader cuts any other word in two: `fQ` holds a Q.
export const OPERATORS = new Set(
  `b B b* B* BDC BMC BT BX c cm cs CS d d0 d1 Do DP EMC ET EX f F f* g G gs h i j J k K l m M MP n q Q re rg RG ri s S
  sc SC scn SCN sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' " true false null`.split(/\s+/),
);
const [PERCENT, OPEN, CLOSE, BACKSLASH, LESS, MORE, SLASH] = Buffer.from('%()\\<>/');
const ENDS = new Set(Buffer.from('\0\t\n\f\r ()<>[]{}/%'));
function paints(bytes: Uint8Array, resources: PDFDict | undefined): boolean {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  let [at, depth, painted] = [0, 0, false];
  // Before the next operator.
  let names: string[] = [];
  while (at < text.length) {
    const start = at++;
    const first = text[start] as number;
    if (first === PERCENT) while (at < text.length && text[at] !== 10 && text[at] !== 13) at++;
    else if (first === OPEN) {
      for (let nested = 1; nested > 0; at++) {
        if (at >= text.length) throw new Error('A text without an end');
        if (text[at] === BACKSLASH) at++;
        else if (text[at] === OPEN) nested++;
        else if (text[at] === CLOSE) nested--;
      }
    } else if (first === LESS && text[at] === LESS) at++;
    else if (first === LESS) while (at < text.length && text[at++] !== MORE);
    else if (first === SLASH || !ENDS.has(first)) {
      while (at < text.length && !ENDS.has(text[at] as number)) at++;
      const word = text.toString('latin1', start, at);
      if (first === SLASH) {
        names.push(word.slice(1));
        continue;
      }
      if (first >= 43 && first <= 57 && /^[-+.\d]+$/.test(word)) continue;
      // ponytail: refused, as its data can hold anything. No map of the trials has one.
      if (word === 'BI') throw new MapError('a picture is written inside its drawing');
      if (!OPERATORS.has(word)) throw new Error('An operator that is not one');
      if (word === 'q') depth++;
      // It would undo the clip of the frame.
      if (word === 'Q' && --depth < 0) throw new Error('A state closed once too often');
      if (PAINTS.has(word)) painted = true;
      const [kind, used] = [Object.hasOwn(USED, word) ? USED[word] : undefined, names.at(-1)];
      const needed =
        word === 'BDC' ? names[0] === 'OC' : kind !== 'ColorSpace' || !BUILT_IN.has(name(used ?? ''));
      if (kind && used !== undefined && needed) {
        const object = resources?.lookupMaybe(name(kind), PDFDict)?.lookup(name(used));
        // Readers go on without it, and without a word.
        if (!object) throw new Error(`${kind} ${used} is missing`);
        if (word === 'Do' && !DRAWN.has(dictOf(object)?.lookup(name('Subtype'))))
          throw new Error(`${used} cannot be drawn`);
      }
      names = [];
    }
  }
  if (depth !== 0) throw new Error('A state left open');
  return painted;
}
const DRAWN = nameSet('Form', 'Image');
const dictOf = (object: PDFObject | undefined) =>
  object instanceof PDFRawStream ? object.dict : object instanceof PDFDict ? object : null;

class Parser extends WholeParser {
  private left = MAX_UNPACKED;
  private refusal: MapError | null = null;

  private refuse(reason: string): MapError {
    this.refusal = new MapError(reason);
    return this.refusal;
  }
  private spend(size: number): void {
    this.left -= size;
    if (this.left < 0) throw this.refuse('too large once unpacked');
  }
  // The only filter of a stream, or undefined.
  private filterOf({ dict }: PDFRawStream): PDFObject | undefined {
    if (dict.has(name('F'))) throw this.refuse('a part of it is outside the file');
    const filter = dict.lookup(name('Filter'));
    if (!(filter instanceof PDFArray)) return filter;
    if (filter.size() > 1) throw this.refuse('compressed in a way that is not supported');
    return filter.size() === 1 ? filter.lookup(0) : undefined;
  }
  unpack(stream: PDFRawStream, limit = MAX_UNPACKED): Uint8Array {
    const filter = this.filterOf(stream);
    if (filter && filter !== PDFName.FlateDecode)
      throw this.refuse('compressed in a way that is not supported');
    const most = Math.min(limit, this.left);
    let bytes = stream.contents;
    try {
      // In one piece, as zlib holds the result twice to join its pieces. Flate packs at most 1032 to 1.
      const chunkSize = Math.min(most, bytes.length * 1032 + 64) + 1;
      if (filter) bytes = inflateSync(bytes, { maxOutputLength: most + 1, chunkSize });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_BUFFER_TOO_LARGE') throw error;
      throw this.refuse('too large once unpacked');
    }
    if (bytes.length > most) throw this.refuse('too large once unpacked');
    this.spend(bytes.length);
    return bytes;
  }
  // For what is read here, or by pdf-lib, which knows no predictor: the result would be noise.
  unpackPlain(stream: PDFRawStream, limit?: number): Uint8Array {
    const found = stream.dict.lookup(name('DecodeParms'));
    const parms = found instanceof PDFArray ? found.lookup(0) : found;
    const predictor = parms instanceof PDFDict ? parms.lookup(name('Predictor')) : undefined;
    if (predictor && !(predictor instanceof PDFNumber && predictor.asNumber() === 1))
      throw this.refuse('compressed in a way that is not supported');
    return this.unpack(stream, limit);
  }
  // `owner`: holds the resources of the drawing, if it has its own.
  private checkDrawing(stream: PDFRawStream, owner: PDFDict, resources: PDFDict | undefined): void {
    const own = owner.lookupMaybe(name('Resources'), PDFDict);
    paints(this.unpackPlain(stream, MAX_DRAWING), own ?? resources);
  }
  // The characters of a Type 3 font are drawings.
  checkFont(font: PDFDict, resources: PDFDict | undefined): void {
    const characters = font.lookupMaybe(name('CharProcs'), PDFDict);
    for (const key of characters?.keys() ?? []) {
      const stream = characters?.lookup(key);
      if (!(stream instanceof PDFRawStream)) throw new Error('A character is missing');
      this.checkDrawing(stream, font, resources);
    }
  }
  // Checks a stream that is copied as it is. `resources`: those of the page.
  check(stream: PDFRawStream, resources: PDFDict | undefined): void {
    const { dict, contents } = stream;
    const subtype = dict.lookup(name('Subtype'));
    if (subtype === name('PS')) throw this.refuse('it holds a PostScript program');
    if (subtype === name('Form') || dict.has(name('PatternType'))) {
      this.checkDrawing(stream, dict, resources);
      return;
    }
    const photograph = this.filterOf(stream) === name('DCTDecode');
    const { length } = photograph ? contents : this.unpack(stream);
    if (subtype !== name('Image')) return;
    const [width, height] = ['Width', 'Height'].map((key) =>
      dict.lookup(name(key), PDFNumber).asNumber(),
    ) as [number, number];
    if (!(width > 0 && height > 0)) throw new Error('A picture without a size');
    // What a reader unpacks, even from little data.
    // ponytail: the size written in the file. A photograph can say another one in its own data.
    if (photograph) {
      if (contents[0] !== 0xff || contents[1] !== 0xd8) throw new Error('Not a photograph');
      this.spend(width * height * 3);
    } else {
      const bits = dict.lookupMaybe(name('BitsPerComponent'), PDFNumber)?.asNumber() ?? 1;
      // At least one component. Readers leave the rest blank.
      if (length < Math.ceil((width * bits) / 8) * height) throw new Error('A picture without all its data');
    }
  }
  // Readers cannot hold it, and pdf-lib writes a line in the log for each.
  checkNumber(object: PDFObject): void {
    if (object instanceof PDFNumber && Math.abs(object.asNumber()) > Number.MAX_SAFE_INTEGER)
      throw this.refuse('a number is too large');
  }
  override parseObject(): PDFObject {
    const object = super.parseObject();
    if (object instanceof PDFRawStream) {
      const type = object.dict.lookup(PDFName.Type);
      // pdf-lib unpacks these as soon as they are read, without a limit. It makes no use of the places in XRef.
      if (type === name('ObjStm')) this.unpackPlain(object);
      if (type === name('XRef')) this.unpack(object);
    }
    return object;
  }
  override async parseDocument(): Promise<PDFContext> {
    try {
      return await super.parseDocument();
    } catch (error) {
      // pdf-lib replaces the errors met inside an object.
      throw this.refusal ?? error;
    }
  }
}

type Sheet = {
  context: PDFContext;
  node: PDFDict;
  get: (key: string) => PDFObject | undefined;
  // In the units of the page, before it is turned.
  box: { x: number; y: number; width: number; height: number };
  // Degrees clockwise.
  rotate: number;
  // Points.
  unit: number;
  size: { width: number; height: number };
};

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
function sheetsOf(context: PDFContext): Sheet[] {
  const found: { node: PDFDict; inherited: Map<string, PDFObject> }[] = [];
  const seen = new Set<PDFDict>();
  const walk = (node: PDFDict, above: Map<string, PDFObject>) => {
    // Levels that each name the next one twice would take for ever.
    if (seen.has(node)) throw new Error('A page in two places');
    seen.add(node);
    const inherited = new Map(above);
    for (const key of INHERITED) {
      const value = node.lookup(name(key));
      if (value) inherited.set(key, value);
    }
    const kids = node.lookupMaybe(name('Kids'), PDFArray);
    if (!kids) found.push({ node, inherited });
    else for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i, PDFDict), inherited);
  };
  walk(context.lookup(context.trailerInfo.Root, PDFDict).lookup(name('Pages'), PDFDict), new Map());
  return found.map(({ node, inherited }) => sheetOf(context, node, inherited));
}
function onlySheet(context: PDFContext): Sheet {
  const [sheet, ...others] = sheetsOf(context);
  if (!sheet || others.length > 0)
    throw new MapError(`${sheet ? 1 + others.length : 0} pages instead of one`);
  return sheet;
}
function sheetOf(context: PDFContext, node: PDFDict, inherited: Map<string, PDFObject>): Sheet {
  const get = (key: string) => (INHERITED.includes(key) ? inherited.get(key) : node.lookup(name(key)));
  const number = (key: string, otherwise: number) => {
    const value = get(key) ?? PDFNumber.of(otherwise);
    if (!(value instanceof PDFNumber)) throw new Error(`${key} is not a number`);
    return value.asNumber();
  };
  const corners = (key: string): [number, number, number, number] | null => {
    const value = get(key);
    if (!value) return null;
    if (!(value instanceof PDFArray) || value.size() !== 4) throw new Error(`${key} is not a box`);
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => value.lookup(i, PDFNumber).asNumber()) as [
      number,
      number,
      number,
      number,
    ];
    return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  };
  const media = corners('MediaBox');
  if (!media) throw new Error('No MediaBox');
  // Cut by the sheet.
  const crop = corners('CropBox') ?? media;
  const [x, y] = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1])];
  const [width, height] = [Math.min(media[2], crop[2]) - x, Math.min(media[3], crop[3]) - y];
  const [rotate, unit] = [number('Rotate', 0), number('UserUnit', 1)];
  if (!(width > 0 && height > 0 && unit > 0) || rotate % 90 !== 0) throw new Error('Impossible page');
  const seenSize = rotate % 180 === 0 ? { width, height } : { width: height, height: width };
  return {
    context,
    node,
    get,
    box: { x, y, width, height },
    rotate,
    unit,
    size: { width: seenSize.width * unit, height: seenSize.height * unit },
  };
}

const ACTIONS = nameSet(
  ...['GoTo', 'GoToR', 'GoToE', 'GoToDp', 'Launch', 'Thread', 'URI', 'Sound', 'Movie', 'Hide', 'Named'],
  ...[
    'SubmitForm',
    'ResetForm',
    'ImportData',
    'JavaScript',
    'SetOCGState',
    'Rendition',
    'Trans',
    'GoTo3DView',
  ],
  'RichMediaExecute',
);
// Not needed to draw a page. The page itself, reached from one of its resources, would bring its actions.
const LEFT_BEHIND = nameSet(
  ...['Action', 'Annot', 'Page', 'Pages', 'Catalog', 'Filespec', 'EmbeddedFile', 'Metadata'],
);
const LEFT_BEHIND_IN_STREAMS = nameSet(
  ...['Length', 'AF', 'Metadata', 'OPI', 'Ref', 'Alternates', 'PieceInfo', 'StructParent', 'StructParents'],
);
function leftBehind(object: PDFObject | undefined): boolean {
  const dict = dictOf(object);
  if (!dict) return false;
  return (
    ACTIONS.has(dict.lookup(name('S'))) || LEFT_BEHIND.has(dict.lookup(PDFName.Type)) || dict.has(name('EF'))
  );
}

type Copy = (object: PDFObject) => PDFObject;
// Copies an object with all it refers to, without what is active. The same object is copied only once: `copied` is for
// all the pages of a file.
function copierOf(
  parser: Parser,
  { context: from, get }: Sheet,
  to: PDFContext,
  copied = new Map<PDFRef, PDFObject>(),
): Copy {
  const resources = get('Resources');
  const inherited = resources instanceof PDFDict ? resources : undefined;
  const copyDict = (dict: PDFDict, without: ReadonlySet<unknown>) => {
    const result = PDFDict.withContext(to);
    for (const [key, value] of dict.entries()) if (!without.has(key)) result.set(key, copy(value));
    return result;
  };
  const copyStream = (stream: PDFRawStream) => {
    parser.check(stream, inherited);
    return PDFRawStream.of(copyDict(stream.dict, LEFT_BEHIND_IN_STREAMS), stream.contents);
  };
  const copy: Copy = (object) => {
    if (object instanceof PDFRef) {
      const known = copied.get(object);
      if (known) return known;
      const target = from.lookup(object);
      // Readers take it for `null`, and draw the rest without a word.
      if (!target) throw new Error(`Object ${object} is missing`);
      const ref = to.nextRef();
      copied.set(object, ref);
      to.assign(ref, copy(target));
      return ref;
    }
    if (leftBehind(object)) return PDFNull;
    if (object instanceof PDFRawStream) return copyStream(object);
    if (object instanceof PDFDict) {
      parser.checkFont(object, inherited);
      return copyDict(object, new Set());
    }
    if (object instanceof PDFArray) {
      const result = PDFArray.withContext(to);
      for (const item of object.asArray()) result.push(copy(item));
      return result;
    }
    parser.checkNumber(object);
    return object;
  };
  return copy;
}

function contentOf(parser: Parser, { get, context }: Sheet): Uint8Array {
  const contents = get('Contents');
  const parts = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  let left = MAX_DRAWING;
  return Buffer.concat(
    parts.flatMap((part) => {
      const stream = context.lookup(part);
      if (!(stream instanceof PDFRawStream)) throw new Error('The content is missing');
      const bytes = parser.unpackPlain(stream, left);
      left -= bytes.length;
      // Two parts are read as if a space was between them.
      return [bytes, Buffer.from('\n')];
    }),
  );
}

const hasLayers = (context: PDFContext) =>
  context.lookup(context.trailerInfo.Root, PDFDict).has(name('OCProperties'));
type Layers = Record<'OCGs' | 'OFF' | 'Order' | 'Locked' | 'RBGroups' | 'AS', PDFObject[]>;
// Adds the layers of a map to those of the maps before. Without them, a reader shows every layer.
function addLayers(layers: Layers, { context }: Sheet, copy: Copy): void {
  const properties = context
    .lookup(context.trailerInfo.Root, PDFDict)
    .lookupMaybe(name('OCProperties'), PDFDict);
  if (!properties) return;
  const list = (dict: PDFDict | undefined, key: string) =>
    dict?.lookupMaybe(name(key), PDFArray)?.asArray() ?? [];
  const groups = list(properties, 'OCGs');
  const state = properties.lookupMaybe(name('D'), PDFDict);
  // One configuration for all the maps: each of its own `BaseState` becomes a list of hidden layers.
  const [on, off] = [new Set(list(state, 'ON')), new Set(list(state, 'OFF'))];
  const allOff = state?.lookup(name('BaseState')) === name('OFF');
  layers.OCGs.push(...groups.map(copy));
  layers.OFF.push(...groups.filter((group) => off.has(group) || (allOff && !on.has(group))).map(copy));
  for (const key of ['Order', 'Locked', 'RBGroups', 'AS'] as const)
    layers[key].push(...list(state, key).map(copy));
}

// `cm` operators, each written in the axes of the one before. Degrees clockwise.
const decimal = (value: number) => value.toFixed(6);
const move = (x: number, y: number) => `1 0 0 1 ${decimal(x)} ${decimal(y)} cm`;
function turn(degrees: number, scale = 1): string {
  const angle = (-degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  return `${[cos, sin, -sin, cos].map(decimal).join(' ')} 0 0 cm`;
}

async function read(bytes: Uint8Array): Promise<{ parser: Parser; context: PDFContext }> {
  if (bytes.length > MAX_FILE) throw new MapError('too large');
  // The end of a file that was cut is missing. Readers look for it in the last 1024 bytes.
  const end = Buffer.from(bytes.subarray(-1024)).includes('%%EOF');
  const parser = new Parser(bytes, Number.POSITIVE_INFINITY, true);
  const context = await parser.parseDocument();
  if (context.trailerInfo.Encrypt) throw new MapError('encrypted');
  if (!end) throw new Error('The end of the file is missing');
  return { parser, context };
}

// The drawing of a page, as an object to draw in another file.
function embed(parser: Parser, sheet: Sheet, copy: Copy, to: PDFContext): { ref: PDFRef; painted: boolean } {
  const { x, y, width, height } = sheet.box;
  const content = contentOf(parser, sheet);
  const resources = sheet.get('Resources') ?? to.obj({});
  if (!(resources instanceof PDFDict)) throw new Error('Resources are not a dictionary');
  const painted = paints(content, resources);
  // A page is always isolated from what is under it, an object only if it says so.
  const group = to.obj({ S: 'Transparency', I: true });
  for (const key of ['CS', 'K']) {
    const value = dictOf(sheet.get('Group'))?.get(name(key));
    if (value) group.set(name(key), copy(value));
  }
  const form = to.stream(deflateSync(content), {
    Type: 'XObject',
    Subtype: 'Form',
    Filter: 'FlateDecode',
    BBox: [x, y, x + width, y + height],
    Group: group,
    Resources: copy(resources),
  });
  return { ref: to.register(form), painted };
}
// Draws it around the origin, at its own size.
const draw = ({ box, rotate, unit }: Sheet, key: PDFName) => [
  turn(rotate, unit),
  move(-box.x - box.width / 2, -box.y - box.height / 2),
  `${key} Do`,
];

async function named<T>(
  statusCode: number,
  label: string,
  bytes: Uint8Array,
  action: () => T | Promise<T>,
  block?: string,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    // An encrypted file may fail before its trailer is read.
    const encrypted = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).includes('/Encrypt');
    const reason = error instanceof MapError ? error.message : encrypted ? 'encrypted' : 'damaged';
    throw Object.assign(failure(statusCode, `${label}: ${reason}`), { cause: error, block });
  }
}

// Without limits on time and heap: exported for the tests only. Everything else calls `overlay`.
export async function compose({ below, above, maps, offset, band = 0 }: OverlayInput): Promise<Uint8Array> {
  const pdf = await loadPdf(below);
  const { context } = pdf;
  const pages = await named(500, 'Page', below, () => {
    const sheets = sheetsOf(context);
    if (hasLayers(context)) throw new MapError('it has layers of its own');
    if (sheets.some(({ rotate, unit }) => rotate !== 0 || unit !== 1))
      throw new MapError('turned, or in another unit');
    // From the top: Chromium rounds the height of the sheet.
    return sheets.map(({ box }, i) => {
      const content: string[] = [];
      if (band > 0 && maps.some(({ page }) => page === i)) {
        const [width, height] = [box.width, box.height].map((side) => side - 2 * band * MM);
        const inside = [box.x + band * MM, box.y + band * MM, width as number, height as number];
        content.push('q', `${inside.map(decimal).join(' ')} re W n`);
      }
      return { node: pdf.getPage(i).node, box, left: box.x, top: box.y + box.height, content };
    });
  });
  const layers: Layers = { OCGs: [], OFF: [], Order: [], Locked: [], RBGroups: [], AS: [] };

  // One after the other: only one map is unpacked at a time.
  for (const { id, page: at, rect, rotation, background, pdf: bytes } of maps) {
    const page = pages[at];
    if (!page) throw new Error(`Map ${id} is on page ${at + 1} of ${pages.length}`);
    const { node, left, top, content } = page;
    await named(
      422,
      `Map ${id}`,
      bytes,
      async () => {
        const { parser, context: from } = await read(bytes);
        const sheet = onlySheet(from);
        const [width, height] = [sheet.size.width / MM, sheet.size.height / MM];
        const limit = SIZE_TOLERANCE + 1e-6;
        if (!(Math.abs(width - rect.width) <= limit && Math.abs(height - rect.height) <= limit)) {
          const text = (w: number, h: number) => `${w.toFixed(2)} × ${h.toFixed(2)} mm`;
          throw new MapError(`${text(width, height)} in a frame of ${text(rect.width, rect.height)}`);
        }
        const copy = copierOf(parser, sheet, context);
        const { ref, painted } = embed(parser, sheet, copy, context);
        if (!painted) throw new MapError('empty');
        const key = node.newXObject('Map', ref);
        addLayers(layers, sheet, copy);
        const [w, h] = [rect.width * MM, rect.height * MM];
        const frame = [-w / 2, -h / 2, w, h].map(decimal).join(' ');
        const color = [1, 3, 5].map((at) => decimal(Number.parseInt(background.slice(at, at + 2), 16) / 255));
        content.push(
          'q',
          move(left + (offset + rect.x) * MM + w / 2, top - (offset + rect.y) * MM - h / 2),
          turn(rotation),
          `${frame} re W n`,
          // The colour stays out of the map, which starts with black.
          `q ${color.join(' ')} rg ${frame} re f Q`,
          ...draw(sheet, key),
          'Q',
        );
      },
      id,
    );
  }
  for (const { content } of pages) if (content.length > 0 && band > 0) content.push('Q');
  if (above)
    await named(500, 'Page above the maps', above, async () => {
      const { parser, context: from } = await read(above);
      const sheets = sheetsOf(from);
      if (sheets.length !== pages.length)
        throw new MapError(`${sheets.length} pages instead of ${pages.length}`);
      if (hasLayers(from)) throw new MapError('it has layers of its own');
      const copied = new Map<PDFRef, PDFObject>();
      for (const [i, { node, box, left, top, content }] of pages.entries()) {
        const sheet = sheets[i] as Sheet;
        const { width, height } = sheet.size;
        if (Math.max(Math.abs(width - box.width), Math.abs(height - box.height)) > NOISE * MM)
          throw new MapError('not the same size as the page below');
        const { ref, painted } = embed(parser, sheet, copierOf(parser, sheet, context, copied), context);
        // Nothing covers a map there.
        if (!painted && pages.length > 1) continue;
        const key = node.newXObject('Above', ref);
        content.push('q', move(left + width / 2, top - height / 2), ...draw(sheet, key), 'Q');
      }
    });

  const { OCGs, ...state } = layers;
  if (OCGs.length > 0) pdf.catalog.set(name('OCProperties'), context.obj({ OCGs, D: state }));
  for (const { node, content } of pages)
    if (content.length > 0) node.addContentStream(context.register(context.flateStream(content.join('\n'))));
  return pdf.save();
}

// Refuses a map that cannot be shown as it is, and names its block: "Map 4f: damaged", and `block`. `signal` is the
// only limit on its time: rejects with its reason, once the process has ended.
export async function overlay(input: OverlayInput, signal: AbortSignal): Promise<Uint8Array> {
  return runThread(import.meta.url, input, signal, {
    label: 'the maps',
    refuse: (code) =>
      code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? // Nobody knows which one, unless it is alone.
          Object.assign(failure(422, 'The maps need too much memory'), {
            block: input.maps.length === 1 ? input.maps[0]?.id : undefined,
          })
        : undefined,
  });
}
// For `runThread`.
export const apart = compose;
