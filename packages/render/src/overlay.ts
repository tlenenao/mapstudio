// Lays printed maps, as vectors, between two prints of a page (ADR-11).
// Map files come from outside. They are read in a thread of their own, with limits on its time and memory.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  decodePDFRawStream,
  PDFArray,
  PDFBool,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFHeader,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFObject,
  PDFParser,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';

export type MapFrame = {
  // Millimetres from the top left corner of the trimmed page, and degrees clockwise: those of the block.
  rect: { x: number; y: number; width: number; height: number };
  rotation: number;
  // Painted here too: under a map laid over another one, the frame of the page is hidden.
  background: string;
  pdf: Uint8Array;
};
export type OverlayInput = {
  // Two prints of the same page, on sheets of the same size. `above` has a transparent background.
  below: Uint8Array;
  above: Uint8Array | null;
  // In painting order.
  maps: readonly MapFrame[];
  // Millimetres between the edge of the sheet and that of the trimmed page: the bleed, or 0.
  offset: number;
};

// CSS definition, as `convert` in core.
const MM = 72 / 25.4;
// Millimetres. Beyond, the map was not asked at the size of its frame.
const SIZE_TOLERANCE = 0.5;
// Hides the noise of the computations, and joins two prints of the same page.
const NOISE = 0.01;
// A map of an A3 page with a background in pictures at 300 dpi: 3 MB, 53 MB once unpacked.
const MAX_FILE = 32 * 1024 * 1024;
const MAX_UNPACKED = 128 * 1024 * 1024;
const MAX_HEAP_MB = 256;

const name = PDFName.of;
const nameSet = (...names: string[]) => new Set<unknown>(names.map(name));

// Written for whoever reads the message. Any other error means that the file is damaged.
class MapError extends Error {}

class Parser extends PDFParser {
  private left = MAX_UNPACKED;
  private refusal: MapError | null = null;

  // Checks that a stream can be unpacked, and that it is not a bomb.
  // ponytail: only the first filter, and only Flate. The others are left to whoever draws the result.
  check(stream: PDFRawStream): void {
    const filter = stream.dict.lookup(name('Filter'));
    const first = filter instanceof PDFArray ? filter.lookup(0) : filter;
    if (first !== PDFName.FlateDecode) return;
    try {
      this.left -= inflateSync(stream.contents, { maxOutputLength: this.left }).length;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_BUFFER_TOO_LARGE') throw error;
      this.refusal = new MapError('too large once unpacked');
      throw this.refusal;
    }
  }
  // What pdf-lib unpacks by itself, without a limit: nothing but Flate.
  unpack(stream: PDFRawStream): Uint8Array {
    const filter = stream.dict.lookup(name('Filter'));
    const filters = filter instanceof PDFArray ? filter.asArray() : filter ? [filter] : [];
    if (filters.length > 1 || filters.some((filter) => filter !== PDFName.FlateDecode)) {
      this.refusal = new MapError('compressed in a way that is not supported');
      throw this.refusal;
    }
    this.check(stream);
    return stream.contents;
  }
  override parseObject(): PDFObject {
    const object = super.parseObject();
    if (object instanceof PDFRawStream) {
      const type = object.dict.lookup(PDFName.Type);
      // Unpacked as soon as it is read.
      if (type === name('ObjStm') || type === name('XRef')) this.unpack(object);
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
function sheetOf(context: PDFContext): Sheet {
  const found: { node: PDFDict; inherited: Map<string, PDFObject> }[] = [];
  const seen = new Set<PDFDict>();
  const walk = (node: PDFDict, above: Map<string, PDFObject>) => {
    if (seen.has(node)) throw new Error('A page inside itself');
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
  const [page] = found;
  if (!page || found.length > 1) throw new MapError(`${found.length} pages instead of one`);

  const { node, inherited } = page;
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
const dictOf = (object: PDFObject | undefined) =>
  object instanceof PDFRawStream ? object.dict : object instanceof PDFDict ? object : null;
function leftBehind(object: PDFObject | undefined): boolean {
  const dict = dictOf(object);
  if (!dict) return false;
  return (
    ACTIONS.has(dict.lookup(name('S'))) || LEFT_BEHIND.has(dict.lookup(PDFName.Type)) || dict.has(name('EF'))
  );
}

type Copy = (object: PDFObject) => PDFObject;
// Copies an object with all it refers to, without what is active. The same object is copied only once.
function copierOf(parser: Parser, from: PDFContext, to: PDFContext): Copy {
  const copied = new Map<PDFRef, PDFObject>();
  const copyDict = (dict: PDFDict, without: ReadonlySet<unknown>) => {
    const result = PDFDict.withContext(to);
    for (const [key, value] of dict.entries()) if (!without.has(key)) result.set(key, copy(value));
    return result;
  };
  const copyStream = (stream: PDFRawStream) => {
    const { dict, contents } = stream;
    if (dict.has(name('F'))) throw new MapError('a part of it is outside the file');
    if (dict.lookup(name('Subtype')) === name('PS')) throw new MapError('it holds a PostScript program');
    parser.check(stream);
    return PDFRawStream.of(copyDict(dict, LEFT_BEHIND_IN_STREAMS), contents);
  };
  const copy: Copy = (object) => {
    if (object instanceof PDFRef) {
      const known = copied.get(object);
      if (known) return known;
      const target = from.lookup(object);
      // Readers take it for `null`, and draw the rest without a word.
      if (!target) throw new Error(`Object ${object} is missing`);
      if (leftBehind(target)) return PDFNull;
      const ref = to.nextRef();
      copied.set(object, ref);
      to.assign(ref, copy(target));
      return ref;
    }
    if (leftBehind(object)) return PDFNull;
    if (object instanceof PDFRawStream) return copyStream(object);
    if (object instanceof PDFDict) return copyDict(object, new Set());
    if (object instanceof PDFArray) {
      const result = PDFArray.withContext(to);
      for (const item of object.asArray()) result.push(copy(item));
      return result;
    }
    return object;
  };
  return copy;
}

function contentOf(parser: Parser, { get, context }: Sheet): Uint8Array {
  const contents = get('Contents');
  const parts = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  const bytes = Buffer.concat(
    parts.flatMap((part) => {
      const stream = context.lookup(part);
      if (!(stream instanceof PDFRawStream)) throw new Error('The content is missing');
      if (stream.dict.has(name('F'))) throw new MapError('a part of it is outside the file');
      parser.unpack(stream);
      // Two parts are read as if a space was between them.
      return [decodePDFRawStream(stream).decode(), Buffer.from('\n')];
    }),
  );
  if (!/\S/.test(bytes.toString('latin1'))) throw new MapError('empty');
  return bytes;
}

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

async function read(bytes: Uint8Array): Promise<{ parser: Parser; sheet: Sheet }> {
  if (bytes.length > MAX_FILE) throw new MapError('too large');
  // The end of a file that was cut is missing. Readers look for it in the last 1024 bytes.
  const end = Buffer.from(bytes.subarray(-1024)).includes('%%EOF');
  const parser = new Parser(bytes, Number.POSITIVE_INFINITY, true);
  const context = await parser.parseDocument();
  if (context.trailerInfo.Encrypt) throw new MapError('encrypted');
  if (!end) throw new Error('The end of the file is missing');
  return { parser, sheet: sheetOf(context) };
}

// The drawing of a page, as an object to draw in another file.
function embed(parser: Parser, sheet: Sheet, copy: Copy, to: PDFContext): PDFRef {
  const { x, y, width, height } = sheet.box;
  const content = contentOf(parser, sheet);
  const form = to.stream(deflateSync(content), {
    Type: 'XObject',
    Subtype: 'Form',
    Filter: 'FlateDecode',
    BBox: [x, y, x + width, y + height],
    Resources: copy(sheet.get('Resources') ?? to.obj({})),
  });
  const group = sheet.get('Group');
  if (group) {
    // A page is always isolated from what is under it, an object only if it says so.
    const isolated = copy(group);
    if (isolated instanceof PDFDict) {
      isolated.set(name('I'), PDFBool.True);
      form.dict.set(name('Group'), isolated);
    }
  }
  return to.register(form);
}
// Draws it around the origin, at its own size.
const draw = ({ box, rotate, unit }: Sheet, key: PDFName) => [
  turn(rotate, unit),
  move(-box.x - box.width / 2, -box.y - box.height / 2),
  `${key} Do`,
];

async function named<T>(label: string, bytes: Uint8Array, action: () => T | Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    // An encrypted file may fail before its trailer is read.
    const encrypted = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).includes('/Encrypt');
    const reason = error instanceof MapError ? error.message : encrypted ? 'encrypted' : 'damaged';
    throw new Error(`${label}: ${reason}`, { cause: error });
  }
}

// Without limits on time and memory: only for `overlay` and for its tests, which it makes ten times faster.
export async function compose({ below, above, maps, offset }: OverlayInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(below, { updateMetadata: false });
  const { context } = pdf;
  const page = await named('Page', below, () => {
    const sheet = sheetOf(context);
    if (sheet.rotate !== 0 || sheet.unit !== 1) throw new MapError('turned, or in another unit');
    return sheet;
  });
  const { node } = pdf.getPage(0);
  // From the top: Chromium rounds the height of the sheet.
  const [left, top] = [page.box.x, page.box.y + page.box.height];
  const layers: Layers = { OCGs: [], OFF: [], Order: [], Locked: [], RBGroups: [], AS: [] };
  const content: string[] = [];

  // One after the other: only one map is unpacked at a time.
  for (const [i, { rect, rotation, background, pdf: bytes }] of maps.entries())
    await named(`Map ${i + 1}`, bytes, async () => {
      const { parser, sheet } = await read(bytes);
      const [width, height] = [sheet.size.width / MM, sheet.size.height / MM];
      const limit = SIZE_TOLERANCE + 1e-6;
      if (!(Math.abs(width - rect.width) <= limit && Math.abs(height - rect.height) <= limit)) {
        const text = (w: number, h: number) => `${w.toFixed(2)} × ${h.toFixed(2)} mm`;
        throw new MapError(`${text(width, height)} in a frame of ${text(rect.width, rect.height)}`);
      }
      const copy = copierOf(parser, sheet.context, context);
      const key = node.newXObject('Map', embed(parser, sheet, copy, context));
      addLayers(layers, sheet, copy);
      const [w, h] = [rect.width * MM, rect.height * MM];
      const frame = [-w / 2, -h / 2, w, h].map(decimal).join(' ');
      const color = [1, 3, 5].map((at) => decimal(Number.parseInt(background.slice(at, at + 2), 16) / 255));
      content.push(
        'q',
        move(left + (offset + rect.x) * MM + w / 2, top - (offset + rect.y) * MM - h / 2),
        turn(rotation),
        `${frame} re W n`,
        `${color.join(' ')} rg ${frame} re f`,
        ...draw(sheet, key),
        'Q',
      );
    });
  if (above)
    await named('Page above the maps', above, async () => {
      const { parser, sheet } = await read(above);
      const { width, height } = sheet.size;
      if (Math.max(Math.abs(width - page.box.width), Math.abs(height - page.box.height)) > NOISE * MM)
        throw new MapError('not the same size as the page below');
      const key = node.newXObject(
        'Above',
        embed(parser, sheet, copierOf(parser, sheet.context, context), context),
      );
      content.push('q', move(left + width / 2, top - height / 2), ...draw(sheet, key), 'Q');
    });

  if (layers.OCGs.length > 0) {
    const { OCGs, ...state } = layers;
    pdf.catalog.set(name('OCProperties'), context.obj({ OCGs, D: state }));
    // Layers came with version 1.5. Chromium writes 1.4.
    context.header = PDFHeader.forVersion(1, 7);
  }
  if (content.length > 0) node.addContentStream(context.register(context.flateStream(content.join('\n'))));
  return pdf.save();
}

// Refuses a map that cannot be shown as it is, and names it by its rank: "Map 2: damaged".
export async function overlay(input: OverlayInput, timeout = 10_000): Promise<Uint8Array> {
  const { promise, resolve, reject } = Promise.withResolvers<Uint8Array>();
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { overlay: input },
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
    execArgv: [],
  });
  const timer = setTimeout(() => reject(new Error('The overlay of the maps takes too long')), timeout);
  worker.once('message', resolve);
  worker.once('error', reject);
  worker.once('exit', () => reject(new Error('The overlay of the maps stopped')));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
if (!isMainThread && workerData?.overlay) parentPort?.postMessage(await compose(workerData.overlay));
