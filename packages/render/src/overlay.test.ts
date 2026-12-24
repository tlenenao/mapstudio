import { deflateSync } from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  type PDFObject,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { compose, type MapFrame, overlay } from './overlay.ts';
import { CROSSES, HIDDEN, INSET, LABEL, mapPdf, SHOWN } from './testing/map-pdf.ts';

const MM = 72 / 25.4;
const BELOW = '#111111';
const ABOVE = '#222222';
const A4 = { width: 210, height: 297 };

type Matrix = [number, number, number, number, number, number];
type Point = { x: number; y: number };
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
// What pdf.js would draw, in millimetres from the top left corner of the page.
async function read(data: Uint8Array) {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(1);
  const list = await page.getOperatorList();
  const layers = await pdf.getOptionalContentConfig();
  const strokes: ({ color: string; visible: boolean } & Point)[] = [];
  const fills: { color: string; corners: Point[] }[] = [];
  const clips: Point[][] = [];
  const operators: string[] = [];
  const names = new Map(Object.entries(OPS).map(([name, code]) => [code as number, name]));
  let matrix = page.getViewport({ scale: 1 / MM }).transform as Matrix;
  let clipping = false;
  const color = { stroke: '#000000', fill: '#000000' };
  const saved: { matrix: Matrix; color: typeof color }[] = [];
  const hidden: boolean[] = [];
  const save = () => saved.push({ matrix, color: { ...color } });
  const restore = () => {
    const last = saved.pop();
    if (!last) return;
    matrix = last.matrix;
    Object.assign(color, last.color);
  };
  const place = (x: number, y: number): Point => ({
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  });
  list.fnArray.forEach((code: number, i: number) => {
    const args = list.argsArray[i];
    operators.push(names.get(code) as string);
    if (code === OPS.save) save();
    else if (code === OPS.restore) restore();
    else if (code === OPS.transform) matrix = times(matrix, args as Matrix);
    else if (code === OPS.paintFormXObjectBegin) {
      save();
      if (args[0]) matrix = times(matrix, [...args[0]] as Matrix);
    } else if (code === OPS.paintFormXObjectEnd) restore();
    else if (code === OPS.setStrokeRGBColor) color.stroke = args[0];
    else if (code === OPS.setFillRGBColor) color.fill = args[0];
    else if (code === OPS.beginMarkedContentProps)
      hidden.push(args[0] === 'OC' && !layers.isVisible(args[1]));
    else if (code === OPS.beginMarkedContent) hidden.push(false);
    else if (code === OPS.endMarkedContent) hidden.pop();
    else if (code === OPS.clip || code === OPS.eoClip) clipping = true;
    else if (code === OPS.constructPath) {
      const box = args[2] as ArrayLike<number>;
      const [x0, y0, x1, y1] = [box[0], box[1], box[2], box[3]] as [number, number, number, number];
      const corners = [place(x0, y0), place(x1, y0), place(x1, y1), place(x0, y1)];
      if (clipping) clips.push(corners);
      clipping = false;
      if (args[0] === OPS.stroke)
        strokes.push({
          color: color.stroke,
          visible: !hidden.includes(true),
          ...place((x0 + x1) / 2, (y0 + y1) / 2),
        });
      else if (args[0] === OPS.fill) fills.push({ color: color.fill, corners });
    }
  });
  const text = (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join('');
  const order = layers.getOrder();
  const groups = [...layers].map(([, { name, visible }]) => ({ name, visible }));
  const { width, height } = page.getViewport({ scale: 1 / MM });
  await task.destroy();
  return { strokes, fills, clips, operators, text, groups, order, width, height };
}
type Read = Awaited<ReturnType<typeof read>>;

// A page as Chromium prints it: its content starts at the top, whatever the height of the sheet.
async function sheet(
  color: string,
  { width = A4.width * MM, height = A4.height * MM, box = [0, 0] as [number, number], pages = 1 } = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < pages; i++) {
    const page = pdf.addPage([width, height]);
    page.setMediaBox(box[0], box[1], width, height);
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255);
    const y = box[1] + height - 5 * MM;
    // Leaves its own scale behind, as nothing forbids.
    const content = `${r} ${g} ${b} RG 0.24 0 0 0.24 ${box[0]} ${y} cm 0 0 m 100 0 l S`;
    page.node.addContentStream(pdf.context.register(pdf.context.stream(content)));
  }
  pdf.setTitle('Sheet');
  return pdf.save();
}
const frame = (pdf: Uint8Array, rect: MapFrame['rect'], changes: Partial<MapFrame> = {}): MapFrame => ({
  rect,
  rotation: 0,
  background: '#eeeeee',
  pdf,
  ...changes,
});
const ONE = { x: 20, y: 30, width: 90, height: 60 };
const TWO = { x: 100, y: 150, width: 80, height: 110 };

// Where the crosses of a map must be: from the middle of its frame, at its own size.
function expected({ rect, rotation }: MapFrame, size = rect, offset = 0): Record<string, Point> {
  const [cx, cy] = [offset + rect.x + rect.width / 2, offset + rect.y + rect.height / 2];
  const [dx, dy] = [size.width / 2 - INSET, size.height / 2 - INSET];
  const angle = (rotation * Math.PI) / 180;
  const at = (x: number, y: number) => ({
    x: cx + x * Math.cos(angle) - y * Math.sin(angle),
    y: cy + x * Math.sin(angle) + y * Math.cos(angle),
  });
  return {
    [CROSSES.topLeft]: at(-dx, -dy),
    [CROSSES.topRight]: at(dx, -dy),
    [CROSSES.bottomLeft]: at(-dx, dy),
    [CROSSES.bottomRight]: at(dx, dy),
    [CROSSES.center]: at(0, 0),
  };
}
// Largest distance, in millimetres, between the crosses and their places.
function gap({ strokes }: Pick<Read, 'strokes'>, places: Record<string, Point>[]): number {
  const gaps = Object.keys(places[0] ?? {}).flatMap((color) => {
    // Two lines for each cross, the maps one after the other.
    const lines = strokes.filter((stroke) => stroke.color === color);
    expect(lines).toHaveLength(2 * places.length);
    return lines.map((line, i) => {
      const place = places[Math.floor(i / 2)]?.[color] as Point;
      return Math.hypot(line.x - place.x, line.y - place.y);
    });
  });
  expect(gaps.length).toBeGreaterThan(0);
  return Math.max(...gaps);
}
const LIMIT = 0.1;
const NOTHING = { above: null, offset: 0 };

test('puts two maps in their frames on an A4 page', async () => {
  const maps = [frame(await mapPdf(ONE), ONE), frame(await mapPdf(TWO), TWO)];
  const result = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
  const places = maps.map((map) => expected(map));
  expect(gap(result, places)).toBeLessThan(0.001);
  expect([result.width, result.height]).toEqual([expect.closeTo(210, 3), expect.closeTo(297, 3)]);
  // The measure sees a shift of 0.2 mm, across and down.
  for (const [x, y] of [
    [0.2, 0],
    [0, 0.2],
  ] as const) {
    const moved = maps.map((map) => ({
      ...map,
      rect: { ...map.rect, x: map.rect.x + x, y: map.rect.y + y },
    }));
    const shifted = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps: moved }));
    expect(gap(shifted, places)).toBeGreaterThan(LIMIT);
    expect(gap(shifted, places)).toBeCloseTo(0.2, 3);
  }
});
test.each([
  ['rounded up by Chromium', { width: 595.92, height: 842.88 }],
  ['rounded down', { width: 595, height: 841 }],
  ['with another origin', { box: [-12, 0.99] as [number, number] }],
])('counts from the top of the page really printed: %s', async (_, options) => {
  const maps = [frame(await mapPdf(ONE), ONE)];
  const [below, above] = [await sheet(BELOW, options), await sheet(ABOVE, options)];
  const result = await read(await compose({ below, above, maps, offset: 0 }));
  expect(
    gap(
      result,
      maps.map((map) => expected(map)),
    ),
  ).toBeLessThan(0.001);
  const [under, over] = [BELOW, ABOVE].map((color) => result.strokes.find((line) => line.color === color));
  expect(under?.y).toBeCloseTo(5, 3);
  expect(over).toMatchObject({ x: expect.closeTo(under?.x ?? 0, 3), y: expect.closeTo(5, 3) });
});
test('counts the offset of the bleed', async () => {
  const maps = [frame(await mapPdf(ONE), ONE)];
  const below = await sheet(BELOW, { width: 216 * MM, height: 303 * MM });
  const result = await read(await compose({ below, above: null, maps, offset: 3 }));
  expect(
    gap(
      result,
      maps.map((map) => expected(map, ONE, 3)),
    ),
  ).toBeLessThan(0.001);
});
test.each<[string, Omit<Parameters<typeof mapPdf>[0], 'width' | 'height'>]>([
  ['an origin that is not zero', { box: [-100, 250] }],
  ['a quarter turn', { rotate: 90 }],
  ['a sheet larger than the page', { crop: true }],
  ['another unit', { unit: 2.5 }],
  ['all of them', { box: [-100, 250], rotate: 90, crop: true, unit: 2.5 }],
])('reads a map with %s', async (_, options) => {
  const maps = [
    frame(await mapPdf({ ...ONE, ...options }), ONE),
    frame(await mapPdf({ ...TWO, ...options }), TWO),
  ];
  const result = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
  expect(
    gap(
      result,
      maps.map((map) => expected(map)),
    ),
  ).toBeLessThan(0.001);
});
test('turns a map with its frame', async () => {
  const maps = [frame(await mapPdf({ ...ONE, rotate: 90 }), ONE, { rotation: 30 })];
  const result = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
  expect(
    gap(
      result,
      maps.map((map) => expected(map)),
    ),
  ).toBeLessThan(0.001);
});

test('centres a map that is not quite the size of its frame, and never scales it', async () => {
  for (const change of [-0.3, 0.3]) {
    const size = { ...ONE, width: ONE.width + change, height: ONE.height - change };
    const maps = [frame(await mapPdf(size), ONE)];
    const result = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
    expect(gap(result, [expected(maps[0] as MapFrame, size)])).toBeLessThan(0.001);
  }
});
test.each([
  [-2, 0],
  [0, -0.51],
  [0.51, 0],
])('refuses a map that was not asked at the size of its frame (%f, %f)', async (width, height) => {
  const good = await mapPdf(ONE);
  const wrong = await mapPdf({ width: TWO.width + width, height: TWO.height + height });
  const maps = [frame(good, ONE), frame(wrong, TWO)];
  await expect(compose({ ...NOTHING, below: await sheet(BELOW), maps })).rejects.toThrow(/^Map 2: .* mm/);
});
test('clips a map to its frame, over the background of the frame', async () => {
  const map = frame(await mapPdf({ ...ONE, width: 90.4 }), ONE, { rotation: 90, background: '#abcdef' });
  const { clips, fills } = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps: [map] }));
  // 90 × 60 mm around its middle, once turned.
  const corners = [
    [95, 15],
    [95, 105],
    [35, 105],
    [35, 15],
  ].map(([x, y]) => ({ x: expect.closeTo(x as number, 3), y: expect.closeTo(y as number, 3) }));
  for (const found of [clips[0], fills[0]?.corners]) {
    expect(found).toHaveLength(4);
    expect(found).toEqual(expect.arrayContaining(corners));
  }
  expect(fills.map(({ color }) => color)).toEqual(['#abcdef']);
});
test('paints the page, the maps in their order, then what covers them', async () => {
  const maps = [frame(await mapPdf(ONE), ONE), frame(await mapPdf({ ...TWO, layers: true }), TWO)];
  const [below, above] = [await sheet(BELOW), await sheet(ABOVE)];
  const { strokes } = await read(await compose({ below, above, maps, offset: 0 }));
  expect(
    strokes
      .map(({ color }) => color)
      .filter((color) => [BELOW, ABOVE, CROSSES.center, SHOWN].includes(color)),
  ).toEqual([BELOW, ...Array(4).fill(CROSSES.center), SHOWN, SHOWN, ABOVE]);
});
test('refuses pages that do not match', async () => {
  const [below, above] = [await sheet(BELOW), await sheet(ABOVE, { height: 841 })];
  await expect(compose({ below, above, maps: [], offset: 0 })).rejects.toThrow('not the same size');
  const two = await sheet(BELOW, { pages: 2 });
  await expect(compose({ below: two, above: null, maps: [], offset: 0 })).rejects.toThrow('2 pages');
});

test('keeps the layers of each map, those hidden stay hidden', async () => {
  const pdf = await mapPdf({ ...ONE, layers: true });
  // The same names and even the same file twice, and a map without layers between them.
  const maps = [frame(pdf, ONE), frame(await mapPdf(TWO), TWO), frame(pdf, { ...ONE, y: 100 })];
  const { groups, strokes, order } = await read(
    await compose({ ...NOTHING, below: await sheet(BELOW), maps }),
  );
  const both = [
    { name: 'Roads', visible: true },
    { name: 'Notes', visible: false },
  ];
  expect(groups).toEqual([...both, ...both]);
  expect(new Set(order).size).toBe(4);
  const visible = (color: string) =>
    strokes.filter((line) => line.color === color).map(({ visible }) => visible);
  expect([visible(SHOWN), visible(HIDDEN)]).toEqual([Array(4).fill(true), Array(4).fill(false)]);
});
test('keeps hidden the layers of a map that hides all but some', async () => {
  const plain = await mapPdf({ ...ONE, layers: true });
  const inverted = await changed(plain, (pdf) => {
    const layers = pdf.catalog.lookup(PDFName.of('OCProperties'), PDFDict);
    const shown = layers.lookup(PDFName.of('OCGs'), PDFArray).get(0);
    layers.set(PDFName.of('D'), pdf.context.obj({ BaseState: 'OFF', ON: [shown] }));
  });
  const maps = [frame(plain, ONE), frame(inverted, { ...ONE, y: 100 })];
  const { groups } = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
  expect(groups.map(({ visible }) => visible)).toEqual([true, false, true, false]);
});

test('keeps vectors, texts and fonts as they are', async () => {
  const pdf = await mapPdf(ONE);
  const alone = await read(pdf);
  const result = await read(
    await compose({ ...NOTHING, below: await sheet(BELOW), maps: [frame(pdf, ONE)] }),
  );
  const count = (operators: string[], name: string) =>
    operators.filter((operator) => operator === name).length;
  // Added: the line of the page, the background of the frame, and its clip.
  expect(count(result.operators, 'constructPath')).toBe(count(alone.operators, 'constructPath') + 3);
  expect(count(result.operators, 'showText')).toBe(1);
  expect(result.text).toBe(LABEL);
  expect(result.operators.filter((operator) => /image/i.test(operator))).toEqual([]);
});
test('keeps the transparency group of a map to itself', async () => {
  const pdf = await changed(await mapPdf(ONE), (pdf) =>
    pdf.getPage(0).node.set(PDFName.of('Group'), pdf.context.obj({ S: 'Transparency', CS: 'DeviceRGB' })),
  );
  const result = await compose({ ...NOTHING, below: await sheet(BELOW), maps: [frame(pdf, ONE)] });
  expect((await read(result)).operators).toContain('beginGroup');
  expect(await written(result)).toMatch(/\/I true/);
});
test('gives the same bytes twice, and keeps the metadata of the page', async () => {
  const input = {
    below: await sheet(BELOW),
    above: await sheet(ABOVE),
    maps: [frame(await mapPdf({ ...ONE, layers: true }), ONE)],
    offset: 0,
  };
  const first = await compose(input);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(Buffer.from(await compose(input)).equals(first)).toBe(true);
  const pdf = await PDFDocument.load(first, { updateMetadata: false });
  expect([pdf.getTitle(), pdf.getCreationDate(), pdf.getModificationDate()]).toEqual([
    'Sheet',
    undefined,
    undefined,
  ]);
});

async function changed(pdf: Uint8Array, change: (pdf: PDFDocument) => unknown): Promise<Uint8Array> {
  const file = await PDFDocument.load(pdf, { updateMetadata: false });
  await change(file);
  return file.save({ useObjectStreams: false, addDefaultPage: false });
}
// Every object of a file, written out.
async function written(pdf: Uint8Array): Promise<string> {
  const { context } = await PDFDocument.load(pdf, { updateMetadata: false });
  return [context.trailerInfo.Root, ...context.enumerateIndirectObjects().map(([, object]) => object)]
    .map((object) => (object instanceof PDFRawStream ? object.dict : object))
    .join('\n');
}
const resourcesOf = (pdf: PDFDocument) => pdf.getPage(0).node.Resources() as PDFDict;
const inputOf = async (pdf: Uint8Array) => ({
  ...NOTHING,
  below: await sheet(BELOW),
  maps: [frame(pdf, ONE)],
});
const withMap = async (pdf: Uint8Array) => compose(await inputOf(pdf));

test('leaves behind everything active in a map', async () => {
  const pdf = await changed(await mapPdf(ONE), async (pdf) => {
    const { context } = pdf;
    const script = { Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert(1)') };
    pdf.addJavaScript('start', 'app.alert(2)');
    await pdf.attach(new Uint8Array([1, 2, 3]), 'attached.bin');
    pdf.catalog.set(PDFName.of('OpenAction'), context.obj(script));
    const page = pdf.getPage(0).node;
    page.set(PDFName.of('AA'), context.obj({ O: script }));
    const link = {
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [0, 0, 9, 9],
      A: { S: 'URI', URI: PDFString.of('x') },
    };
    page.set(PDFName.of('Annots'), context.obj([link]));
    // The same, within reach of what must be kept.
    const image = context.stream(new Uint8Array([0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceGray',
      Metadata: context.register(context.stream('<xmp/>', { Type: 'Metadata' })),
      AF: [context.register(context.obj({ Type: 'Filespec', F: PDFString.of('attached.bin') }))],
      OPI: { '2.0': { F: PDFString.of('elsewhere.tif') } },
    });
    const action = context.register(context.obj({ ...script, Next: script }));
    resourcesOf(pdf).set(PDFName.of('XObject'), context.obj({ A: context.register(image) }));
    resourcesOf(pdf).set(
      PDFName.of('Properties'),
      context.obj({ P: { Hook: action, Page: pdf.getPage(0).ref, Files: { EF: { F: action } } } }),
    );
  });
  const result = await written(await withMap(pdf));
  expect(result).toContain('/Image');
  expect(result).toContain('/Hook');
  expect(result).not.toMatch(
    /JavaScript|\/JS|\/URI|\/AA|OpenAction|Filespec|EmbeddedFile|\/EF|\/AF|\/OPI|\/Annot\b|\/Names|Metadata/,
  );
  expect(result.match(/\/Type \/Page\b/g)).toHaveLength(1);
});

const BOMB = deflateSync(Buffer.alloc(128 * 1024 * 1024 + 1));
const contents = (text: string) => (pdf: PDFDocument) =>
  pdf.getPage(0).node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.flateStream(text)));
const extra = (object: (pdf: PDFDocument) => PDFObject) => (pdf: PDFDocument) =>
  resourcesOf(pdf).set(PDFName.of('XObject'), pdf.context.obj({ X: pdf.context.register(object(pdf)) }));
const setPage = (key: string, value: unknown) => (pdf: PDFDocument) =>
  pdf.getPage(0).node.set(PDFName.of(key), pdf.context.obj(value as string));

test.each<[string, string, (pdf: PDFDocument) => unknown]>([
  ['two pages', '2 pages', (pdf) => pdf.addPage()],
  ['no page', '0 pages', (pdf) => pdf.removePage(0)],
  [
    'a password',
    'encrypted',
    ({ context }) => {
      context.trailerInfo.Encrypt = context.obj({ Filter: 'Standard', V: 1, O: PDFHexString.of('00') });
    },
  ],
  ['no content', 'empty', (pdf) => pdf.getPage(0).node.delete(PDFName.of('Contents'))],
  ['a content of spaces', 'empty', contents(' \n ')],
  ['a content that is missing', 'empty', (pdf) => setPage('Contents', pdf.context.nextRef())(pdf)],
  [
    'a resource that is missing',
    'damaged',
    (pdf) => setPage('Resources', { Font: { F: pdf.context.nextRef() } })(pdf),
  ],
  ['a page without a size', 'damaged', setPage('MediaBox', [0, 0, 0, 100])],
  ['a page box that is not one', 'damaged', setPage('CropBox', [0, 0])],
  ['a page cut to nothing', 'damaged', setPage('CropBox', [5000, 5000, 5100, 5100])],
  ['a slanted page', 'damaged', setPage('Rotate', 45)],
  ['a unit of zero', 'damaged', setPage('UserUnit', 0)],
  [
    'a picture kept elsewhere',
    'outside',
    extra(({ context }) => context.stream('', { Subtype: 'Image', F: PDFString.of('elsewhere.bin') })),
  ],
  ['a PostScript object', 'PostScript', extra(({ context }) => context.stream('quit', { Subtype: 'PS' }))],
  [
    'a content packed in an unusual way',
    'compressed',
    (pdf) =>
      setPage('Contents', pdf.context.register(pdf.context.stream('00>', { Filter: 'ASCIIHexDecode' })))(pdf),
  ],
  [
    'a picture that unpacks to more than 128 MB',
    'too large',
    extra(({ context }) => context.stream(BOMB, { Subtype: 'Image', Filter: 'FlateDecode' })),
  ],
  [
    'a damaged picture',
    'damaged',
    extra(({ context }) =>
      context.stream(deflateSync(Buffer.alloc(1000, 'ab')).subarray(0, 9), {
        Subtype: 'Image',
        Filter: ['FlateDecode'],
      }),
    ),
  ],
])('refuses a map with %s', async (_, message, change) => {
  const pdf = await changed(await mapPdf(ONE), change);
  await expect(withMap(pdf)).rejects.toThrow(new RegExp(`^Map 1: .*${message}`));
});
test('refuses pages that hold themselves', async () => {
  const pdf = Buffer.from(await changed(await mapPdf(ONE), () => {})).toString('latin1');
  const kids = /(\d+) 0 obj\n<<\n\/Type \/Pages\n\/Kids \[ \d+/;
  expect(pdf).toMatch(kids);
  const looped = pdf.replace(kids, '$1 0 obj\n<<\n/Type /Pages\n/Kids [ $1');
  await expect(withMap(Buffer.from(looped, 'latin1'))).rejects.toThrow('Map 1: damaged');
});
test('refuses a file cut short at any place, or that is not a PDF', async () => {
  const pdf = await mapPdf({ ...ONE, layers: true });
  const cuts = [0, 5, 0.3, 0.6, 0.9].map((part) => Math.floor(part < 1 ? pdf.length * part : part));
  const files = [...cuts, pdf.length - 8].map((end) => pdf.slice(0, end));
  for (const file of [...files, Buffer.from('<html>%PDF</html>')])
    await expect(withMap(file)).rejects.toThrow(/^Map 1: .*damaged/);
});
test('refuses objects packed to exhaust the memory', async () => {
  const packed = (stream: Buffer, dict: string) => {
    const head = `%PDF-1.7\n1 0 obj\n<</Type /ObjStm ${dict} /Filter /FlateDecode /Length ${stream.length}>>\nstream\n`;
    return Buffer.concat([
      Buffer.from(head),
      stream,
      Buffer.from('\nendstream\nendobj\nstartxref\n0\n%%EOF\n'),
    ]);
  };
  await expect(overlay(await inputOf(packed(BOMB, '/N 1 /First 4')))).rejects.toThrow(/^Map 1: .*too large/);
  const arrays = Buffer.concat([Buffer.from('5 0 ['), Buffer.alloc(10_000_000, '[]'), Buffer.from(']')]);
  await expect(overlay(await inputOf(packed(deflateSync(arrays), '/N 1 /First 4')))).rejects.toThrow(
    /memory/,
  );
});
test('gives up after its time', async () => {
  // Each digit starts a number that is read to the end again.
  const endless = Buffer.concat([await mapPdf(ONE), Buffer.alloc(5_000_000, '1')]);
  const start = performance.now();
  await expect(
    overlay(await inputOf(Buffer.concat([endless, Buffer.from('\n%%EOF')])), 1000),
  ).rejects.toThrow('too long');
  expect(performance.now() - start).toBeLessThan(5000);
});
test('refuses a file of a size that no map has', async () => {
  await expect(withMap(new Uint8Array(33 * 1024 * 1024))).rejects.toThrow(/^Map 1: .*too large/);
});
test('gives the same result from its own thread, which leaves the input as it was', async () => {
  const input = { ...(await inputOf(await mapPdf(ONE))), above: await sheet(ABOVE) };
  const before = structuredClone(input);
  expect(Buffer.from(await overlay(input)).equals(await compose(input))).toBe(true);
  expect(input).toEqual(before);
});
