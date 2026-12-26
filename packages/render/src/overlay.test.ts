import { randomBytes } from 'node:crypto';
import { getEventListeners } from 'node:events';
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
import { describe, expect, test } from 'vitest';
import { failure } from './failure.ts';
import { compose, type MapFrame, overlay } from './overlay.ts';
import { nextChild } from './testing/child.ts';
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
async function read(data: Uint8Array, at = 1) {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(at);
  const list = await page.getOperatorList();
  const layers = await pdf.getOptionalContentConfig();
  const strokes: ({ color: string; visible: boolean } & Point)[] = [];
  const fills: { color: string; corners: Point[] }[] = [];
  const clips: Point[][] = [];
  const labels: string[] = [];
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
    else if (code === OPS.showText) labels.push(color.fill);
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
  return { strokes, fills, clips, labels, operators, text, groups, order, width, height };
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
  id: 'main',
  page: 0,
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
const NEVER = new AbortController().signal;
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
test('no map goes over the band of the crop marks, and nothing else changes', async () => {
  const maps = [frame(await mapPdf(ONE), ONE)];
  const input = { below: await sheet(BELOW, { width: 230 * MM, height: 317 * MM }), above: null, maps };
  const banded = await read(await compose({ ...input, offset: 10, band: 7 }));
  expect(
    gap(
      banded,
      maps.map((map) => expected(map, ONE, 10)),
    ),
  ).toBeLessThan(0.001);
  const corners = [
    ...[7, 223].flatMap((x) => [7, 310].map((y) => ({ x: expect.closeTo(x, 3), y: expect.closeTo(y, 3) }))),
  ];
  const [first] = banded.clips;
  expect(first).toHaveLength(4);
  expect(first).toEqual(expect.arrayContaining(corners));
  const plain = await read(await compose({ ...input, offset: 10 }));
  expect(banded.clips.slice(1)).toEqual(plain.clips);
});
test.each<[string, Omit<Parameters<typeof mapPdf>[0], 'width' | 'height'>]>([
  ['an origin that is not zero', { box: [-100, 250] }],
  ['a quarter turn', { rotate: 90 }],
  ['a half turn', { rotate: 180 }],
  ['three quarters of a turn', { rotate: 270 }],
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
test.each<[string, (page: PDFDict, box: PDFArray) => void]>([
  [
    'that its parent holds',
    (page, box) => {
      page.delete(PDFName.of('MediaBox'));
      page.lookup(PDFName.of('Parent'), PDFDict).set(PDFName.of('MediaBox'), box);
    },
  ],
  [
    'smaller than its CropBox',
    (page) => page.set(PDFName.of('CropBox'), page.context.obj([-9000, -9000, 9000, 9000])),
  ],
  [
    'written from its other corner',
    (page, box) => {
      const [x0, y0, x1, y1] = box.asArray() as [PDFObject, PDFObject, PDFObject, PDFObject];
      page.set(PDFName.of('MediaBox'), page.context.obj([x1, y1, x0, y0]));
    },
  ],
])('reads a map with a box %s', async (_, change) => {
  const pdf = await changed(await mapPdf({ ...ONE, box: [-100, 250] }), (pdf) => {
    const page = pdf.getPage(0).node;
    change(page, page.lookup(PDFName.of('MediaBox'), PDFArray));
  });
  const map = frame(pdf, ONE);
  const result = await read(await compose({ ...NOTHING, below: await sheet(BELOW), maps: [map] }));
  expect(gap(result, [expected(map)])).toBeLessThan(0.001);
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
  const maps = [frame(good, ONE), frame(wrong, TWO, { id: 'inset' })];
  await expect(compose({ ...NOTHING, below: await sheet(BELOW), maps })).rejects.toThrow(/^Map inset: .* mm/);
});
test('clips a map to its frame, over the background of the frame', async () => {
  const map = frame(await mapPdf({ ...ONE, width: 90.4 }), ONE, { rotation: 90, background: '#abcdef' });
  const { clips, fills, labels } = await read(
    await compose({ ...NOTHING, below: await sheet(BELOW), maps: [map] }),
  );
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
  // The label has no colour of its own: black, not the background.
  expect(labels).toEqual(['#000000']);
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
test('lays each map on its page, under what covers it there', async () => {
  const [below, above] = [await sheet(BELOW, { pages: 3 }), await sheet(ABOVE, { pages: 3 })];
  const maps = [frame(await mapPdf(ONE), ONE, { page: 1 }), frame(await mapPdf(TWO), TWO, { page: 1 })];
  const file = await compose({ below, above, maps, offset: 0, band: 5 });
  const [first, second, third] = [await read(file, 1), await read(file, 2), await read(file, 3)];
  const places = maps.map((map) => expected(map));
  expect(gap(second, places)).toBeLessThan(0.001);
  for (const { strokes } of [first, third]) expect(strokes.map(({ color }) => color)).toEqual([BELOW, ABOVE]);
  expect(second.strokes.at(-1)?.color).toBe(ABOVE);
  // The band is cut out where there is a map only.
  expect([first.clips, third.clips]).toEqual([[], []]);
});
test('writes what all the pages above draw once, and nothing for a page that paints nothing', async () => {
  const pdf = await PDFDocument.create();
  const [Width, Height, BitsPerComponent] = [100, 200, 8];
  const image = pdf.context.register(
    pdf.context.stream(randomBytes(20_000), {
      ...{ Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceGray' },
      Width,
      Height,
      BitsPerComponent,
    }),
  );
  for (const text of ['/Shared Do', '/Shared Do', '']) {
    const page = pdf.addPage([A4.width * MM, A4.height * MM]);
    page.node.setXObject(PDFName.of('Shared'), image);
    page.node.addContentStream(pdf.context.register(pdf.context.stream(text)));
  }
  const below = await sheet(BELOW, { pages: 3 });
  const file = await compose({ below, above: await pdf.save(), maps: [], offset: 0 });
  expect(file.length).toBeLessThan(below.length + 30_000);
  const pages = (await PDFDocument.load(file)).getPages();
  expect(
    pages.map(
      ({ node }) => node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0,
    ),
  ).toEqual([1, 1, 0]);
});
test('refuses pages that do not match', async () => {
  const [below, above] = [await sheet(BELOW), await sheet(ABOVE, { height: 841 })];
  await expect(compose({ below, above, maps: [], offset: 0 })).rejects.toThrow('not the same size');
  const two = await sheet(BELOW, { pages: 2 });
  await expect(compose({ below, above: two, maps: [], offset: 0 })).rejects.toMatchObject({
    message: expect.stringContaining('2 pages instead of 1'),
    statusCode: 500,
  });
  const lost = frame(await mapPdf(ONE), ONE, { page: 1 });
  await expect(compose({ below, above: null, maps: [lost], offset: 0 })).rejects.toThrow('on page 2 of 1');
  const layered = await mapPdf({ ...A4, layers: true });
  for (const pages of [
    { below: layered, above: null },
    { below, above: layered },
  ])
    await expect(compose({ ...pages, maps: [], offset: 0 })).rejects.toMatchObject({
      message: expect.stringContaining('layers of its own'),
      statusCode: 500,
    });
  for (const options of [{ rotate: 180 }, { unit: 2 }] as const)
    await expect(
      compose({ below: await mapPdf({ ...A4, ...options }), above: null, maps: [], offset: 0 }),
    ).rejects.toThrow('turned');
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
test('keeps how the layers of a map are listed, locked, exclusive or printed', async () => {
  const plain = await mapPdf({ ...ONE, layers: true });
  const pdf = await changed(plain, (pdf) => {
    const layers = pdf.catalog.lookup(PDFName.of('OCProperties'), PDFDict);
    const [roads, notes] = layers.lookup(PDFName.of('OCGs'), PDFArray).asArray() as [PDFObject, PDFObject];
    const print = { Event: 'Print', Category: ['Print'], OCGs: [notes] };
    layers.set(
      PDFName.of('D'),
      pdf.context.obj({ Order: [notes, [roads]], Locked: [roads], RBGroups: [[roads, notes]], AS: [print] }),
    );
  });
  const maps = [frame(pdf, ONE), frame(pdf, { ...ONE, y: 100 })];
  const result = await PDFDocument.load(await compose({ ...NOTHING, below: await sheet(BELOW), maps }));
  const layers = result.catalog.lookup(PDFName.of('OCProperties'), PDFDict);
  const [r1, n1, r2, n2] = layers.lookup(PDFName.of('OCGs'), PDFArray).asArray();
  const state = layers.lookup(PDFName.of('D'), PDFDict);
  const flat = (key: string) => String(state.get(PDFName.of(key))).match(/\d+ 0 R/g);
  expect(flat('Order')).toEqual([n1, r1, n2, r2].map(String));
  expect(flat('Locked')).toEqual([r1, r2].map(String));
  expect(flat('RBGroups')).toEqual([r1, n1, r2, n2].map(String));
  expect(flat('AS')).toEqual([n1, n2].map(String));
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
  const grouped = await changed(
    await mapPdf(ONE),
    setPage('Group', { S: 'Transparency', CS: 'DeviceRGB', K: true }),
  );
  // A page without a group is one all the same.
  for (const [pdf, own] of [
    [grouped, true],
    [await mapPdf(ONE), false],
  ] as const) {
    const result = await withMap(pdf);
    expect((await read(result)).operators).toContain('beginGroup');
    expect(await written(result)).toMatch(/\/I true/);
    for (const entry of ['/CS /DeviceRGB', '/K true'])
      expect((await written(result)).includes(entry)).toBe(own);
  }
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
type Dict = NonNullable<Parameters<PDFDocument['context']['stream']>[1]>;
const inProperties = (value: unknown) => (pdf: PDFDocument) =>
  resourcesOf(pdf).set(PDFName.of('Properties'), pdf.context.obj({ P: value as string }));
test.each<[string, unknown]>([
  ['an action without a Type', { S: 'JavaScript', Marker: 1 }],
  ...['Action', 'Annot', 'Page', 'Pages', 'Catalog', 'Filespec', 'EmbeddedFile', 'Metadata'].map(
    (Type): [string, unknown] => [`an object of type ${Type}`, { Type, Marker: 1 }],
  ),
])('leaves behind %s', async (_, object) => {
  for (const wrap of [
    () => object as PDFObject,
    (pdf: PDFDocument) => pdf.context.register(pdf.context.obj(object as string)),
  ]) {
    const pdf = await changed(await mapPdf(ONE), (pdf) => inProperties(wrap(pdf))(pdf));
    expect(await written(pdf)).toContain('/Marker');
    expect(await written(await withMap(pdf))).not.toContain('/Marker');
  }
});
test.each(['AF', 'Metadata', 'OPI', 'Ref', 'Alternates', 'PieceInfo'])(
  'leaves behind the %s of a picture',
  async (key) => {
    const pdf = await changed(await mapPdf(ONE), extra(picture({ [key]: { Marker: 1 } })));
    expect(await written(pdf)).toContain('/Marker');
    expect(await written(await withMap(pdf))).not.toContain('/Marker');
  },
);

const MB = 1024 * 1024;
const zeros = (size: number) => deflateSync(Buffer.alloc(size));
const BOMB = zeros(128 * MB + 1);
// The content of the page, in one or more parts, written as they are.
const packed =
  (parts: (string | Uint8Array)[], dict: Dict = {}) =>
  (pdf: PDFDocument) => {
    const streams = parts.map((part) => pdf.context.register(pdf.context.stream(part, dict)));
    pdf.getPage(0).node.set(PDFName.of('Contents'), pdf.context.obj(streams));
  };
const contents = (...parts: string[]) => packed(parts);
// One grey point, unless told otherwise.
const picture =
  (dict: Dict = {}, data: Uint8Array = new Uint8Array([0])) =>
  ({ context }: PDFDocument) =>
    context.stream(data, {
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceGray',
      ...dict,
    });
const form =
  (content: string | Uint8Array, dict: Dict = {}) =>
  (pdf: PDFDocument) =>
    pdf.context.stream(content, { Subtype: 'Form', BBox: [0, 0, 9, 9], ...dict });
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
  ['a resource that is missing', 'damaged', (pdf) => inProperties(pdf.context.nextRef())(pdf)],
  ['a page without a size', 'damaged', setPage('MediaBox', [0, 0, 0, 100])],
  ['a page box that is not one', 'damaged', setPage('CropBox', [0, 0])],
  ['a page cut to nothing', 'damaged', setPage('CropBox', [5000, 5000, 5100, 5100])],
  ['a slanted page', 'damaged', setPage('Rotate', 45)],
  ['a unit of zero', 'damaged', setPage('UserUnit', 0)],
  ['a picture kept elsewhere', 'outside', extra(picture({ F: PDFString.of('elsewhere.bin') }))],
  ['a content kept elsewhere', 'outside', packed(['0 0 m 9 9 l S'], { F: PDFString.of('elsewhere.bin') })],
  ['a PostScript object', 'PostScript', extra(({ context }) => context.stream('quit', { Subtype: 'PS' }))],
  ['a content packed in an unusual way', 'compressed', packed(['00>'], { Filter: 'ASCIIHexDecode' })],
  [
    'a content packed twice',
    'compressed',
    packed([deflateSync(deflateSync('0 0 m 9 9 l S'))], { Filter: ['FlateDecode', 'FlateDecode'] }),
  ],
  [
    'a content packed with a predictor',
    'compressed',
    packed([deflateSync('\x000 0 m 9 9 l S')], {
      Filter: 'FlateDecode',
      DecodeParms: { Predictor: 12, Columns: 13 },
    }),
  ],
  ...[
    ['FlateDecode', 'FlateDecode'],
    ['ASCIIHexDecode', 'FlateDecode'],
    'Fl',
    'RunLengthDecode',
    'LZWDecode',
    ['ASCII85Decode', 'DCTDecode'],
  ].map((Filter): [string, string, (pdf: PDFDocument) => unknown] => [
    `a picture packed with ${Filter}`,
    'compressed',
    extra(picture({ Filter })),
  ]),
  [
    'a picture that unpacks to more than 128 MB',
    'too large',
    extra(picture({ Filter: 'FlateDecode', Width: 128 * MB }, BOMB)),
  ],
  [
    'two pictures of 70 MB',
    'too large',
    (pdf) => {
      const data = zeros(70 * MB);
      const [A, B] = [1, 2].map(() =>
        pdf.context.register(picture({ Filter: 'FlateDecode', Width: 70 * MB }, data)(pdf)),
      );
      resourcesOf(pdf).set(PDFName.of('XObject'), pdf.context.obj({ A, B }));
    },
  ],
  [
    'a picture of too many points',
    'too large',
    extra(picture({ Filter: 'DCTDecode', Width: 60_000, Height: 60_000 }, new Uint8Array([0xff, 0xd8]))),
  ],
  ['a picture with less data than points', 'damaged', extra(picture({ Height: 2 }))],
  ['a picture without a size', 'damaged', extra(picture({ Width: 'Wide' }))],
  ['a picture of a size that cannot be', 'damaged', extra(picture({ Width: -1 }))],
  ['a photograph that is not one', 'damaged', extra(picture({ Filter: 'DCTDecode' }))],
  [
    'a content that unpacks to more than 32 MB',
    'too large',
    packed([zeros(20 * MB), zeros(20 * MB)], { Filter: 'FlateDecode' }),
  ],
  [
    'a drawing that unpacks to more than 32 MB',
    'too large',
    extra(form(zeros(33 * MB), { Filter: 'FlateDecode' })),
  ],
  [
    'a damaged picture',
    'damaged',
    extra(picture({ Filter: ['FlateDecode'] }, deflateSync(Buffer.alloc(1000, 'ab')).subarray(0, 9))),
  ],
  // Would close the clip of the frame, and paint the rest of the page.
  ['a state closed once too often', 'damaged', contents('q Q Q 0 0 m 9 9 l S q')],
  // A reader cuts these words, and finds a Q in each.
  ...['1Q', '-.5Q', 'QQ', 'qQ', 'fQ', 'T*Q', "'Q"].map(
    (word): [string, string, (pdf: PDFDocument) => unknown] => [
      `the word ${word}`,
      'damaged',
      contents(`${word} 0 0 m 9 9 l S`),
    ],
  ),
  [
    'a character that closes the state of the page',
    'damaged',
    (pdf) => {
      const glyph = pdf.context.register(pdf.context.stream('1 0 d0 Q 0 0 m 9 9 l S'));
      const font = { Type: 'Font', Subtype: 'Type3', CharProcs: { a: glyph } };
      resourcesOf(pdf).set(PDFName.of('Font'), pdf.context.obj({ T: font, Label: font }));
    },
  ],
  [
    'a form that lacks what only the page has',
    'damaged',
    (pdf) => {
      extra(form('/P1 gs', { Resources: {} }))(pdf);
      resourcesOf(pdf).set(PDFName.of('ExtGState'), pdf.context.obj({ P1: { LW: 2 } }));
    },
  ],
  ['a state left open', 'damaged', contents('q 0 0 m 9 9 l S')],
  ['a drawing that closes the state of the page', 'damaged', extra(form('Q 0 0 m 9 9 l S'))],
  [
    'a pattern that closes the state of the page',
    'damaged',
    extra(({ context }) => context.stream('Q 0 0 m 9 9 l S', { PatternType: 1, BBox: [0, 0, 9, 9] })),
  ],
  ['a picture among the operators', 'inside', contents('BI /W 1 /H 1 /BPC 8 /CS /G ID 0 EI')],
  ['a text without an end', 'damaged', contents('(a')],
  ['nothing but comments and states', 'empty', contents('q % 0 0 m 9 9 l S\n Q')],
  ['nothing but a text that is not shown', 'empty', contents('<F> 0 0 m')],
  ['nothing but an end of path', 'empty', contents('0 0 m 9 9 l n')],
  ...['/X Do', '/X 8 Tf', '/X gs', '/X sh', '/X cs', '/X CS', '/X scn', '/X SCN', '/OC /X BDC'].map(
    (use): [string, string, (pdf: PDFDocument) => unknown] => [
      `${use}, and no X`,
      'damaged',
      contents(`${use} 0 0 m 9 9 l S`),
    ],
  ),
  [
    'a drawing that is neither a form nor a picture',
    'damaged',
    (pdf) => {
      extra(({ context }) => context.stream('0 0 m 9 9 l S', { Subtype: 'Fosm' }))(pdf);
      contents('/X Do')(pdf);
    },
  ],
])('refuses a map with %s', async (_, message, change) => {
  const pdf = await changed(await mapPdf(ONE), change);
  await expect(withMap(pdf)).rejects.toThrow(new RegExp(`^Map main: .*${message}`));
});
test('reads a content as a reader does', async () => {
  // Texts, comments and names may hold what looks like operators.
  const content = [
    '/Span <</MCID 0 /E (Q \\) (Q) Q)>> BDC % Q Q (',
    '/DeviceRGB cs 1 0 0 scn <51> 1 w /Device#52GB CS 1 0 0 SCN /Pattern cs /P#31 gs',
    // Cut between two words: the space is not written.
    'EMC 0 0 m 9 9 l 0 0 1 RG',
    'S',
  ];
  const pdf = await changed(await mapPdf(ONE), (pdf) => {
    contents(...content)(pdf);
    resourcesOf(pdf).set(PDFName.of('ExtGState'), pdf.context.obj({ P1: { LW: 2 } }));
    // Without resources of its own, a form uses those of the page.
    extra(form('q /P1 gs Q'))(pdf);
  });
  const { strokes } = await read(await withMap(pdf));
  expect(strokes.map(({ color }) => color)).toEqual([BELOW, '#0000ff']);
});
test('refuses pages that hold themselves', async () => {
  const pdf = Buffer.from(await changed(await mapPdf(ONE), () => {})).toString('latin1');
  const kids = /(\d+) 0 obj\n<<\n\/Type \/Pages\n\/Kids \[ \d+/;
  expect(pdf).toMatch(kids);
  const looped = pdf.replace(kids, '$1 0 obj\n<<\n/Type /Pages\n/Kids [ $1');
  await expect(withMap(Buffer.from(looped, 'latin1'))).rejects.toThrow('Map main: damaged');
});
test.each([
  ['a page', '<</Type /Page /MediaBox [0 0 9 9]>>'],
  ['nothing', '<</Type /Pages /Kids []>>'],
])('refuses at once a tree that doubles at each level, down to %s', async (_, last) => {
  const levels = Array.from({ length: 40 }, (_, i) => `<</Type /Pages /Kids [${i + 3} 0 R ${i + 3} 0 R]>>`);
  const objects = ['<</Type /Catalog /Pages 2 0 R>>', ...levels, last];
  const body = objects.map((object, i) => `${i + 1} 0 obj\n${object}\nendobj\n`).join('');
  const pdf = Buffer.from(`%PDF-1.7\n${body}trailer\n<</Root 1 0 R>>\nstartxref\n0\n%%EOF\n`);
  await expect(overlay(await inputOf(pdf), AbortSignal.timeout(5000))).rejects.toThrow('Map main: damaged');
});
test('accepts a predictor in the table of a file', async () => {
  const pdf = await changed(await mapPdf(ONE), ({ context }) => {
    const table = { Type: 'XRef', Size: 1, W: [1, 2, 1], Filter: 'FlateDecode' };
    const DecodeParms = { Predictor: 12, Columns: 4 };
    context.register(context.stream(deflateSync(Buffer.alloc(5)), { ...table, DecodeParms }));
  });
  expect(Buffer.from(pdf).includes('/Predictor 12')).toBe(true);
  expect((await read(await withMap(pdf))).text).toBe(LABEL);
});
test('refuses a file cut short at any place, or that is not a PDF', async () => {
  const pdf = await mapPdf({ ...ONE, layers: true });
  const cuts = [0, 5, 0.3, 0.6, 0.9].map((part) => Math.floor(part < 1 ? pdf.length * part : part));
  const files = [...cuts, pdf.length - 8].map((end) => pdf.slice(0, end));
  for (const file of [...files, Buffer.from('<html>%PDF</html>')])
    await expect(withMap(file)).rejects.toThrow(/^Map main: .*damaged/);
});
const oneStream = (stream: Buffer, dict: string) => {
  const head = `%PDF-1.7\n1 0 obj\n<<${dict} /Filter /FlateDecode /Length ${stream.length}>>\nstream\n`;
  return Buffer.concat([
    Buffer.from(head),
    stream,
    Buffer.from('\nendstream\nendobj\nstartxref\n0\n%%EOF\n'),
  ]);
};
test.each(['/Type /ObjStm /N 1 /First 4', '/Type /XRef /Size 1 /W [1 2 1]'])(
  'refuses objects packed to exhaust the memory: %s',
  async (type) => {
    await expect(overlay(await inputOf(oneStream(BOMB, type)), NEVER)).rejects.toThrow(
      /^Map main: .*too large/,
    );
  },
);
describe('small objects that exhaust the memory once read', () => {
  const arrays = Buffer.concat([Buffer.from('5 0 ['), Buffer.alloc(10_000_000, '[]'), Buffer.from(']')]);
  const file = oneStream(deflateSync(arrays), '/Type /ObjStm /N 1 /First 4');
  const refusal = { message: expect.stringContaining('memory'), statusCode: 422 };
  test('are refused, with their block', async () => {
    await expect(overlay(await inputOf(file), NEVER)).rejects.toMatchObject({ ...refusal, block: 'main' });
  });
  test('are refused when one of two maps holds them, but which?', async () => {
    const input = await inputOf(file);
    const [map] = input.maps as [MapFrame];
    const two = { ...input, maps: [map, { ...map, id: 'inset' }] };
    await expect(overlay(two, NEVER)).rejects.toMatchObject({ ...refusal, block: undefined });
  });
});
test.each([1e20, -1e20])(
  'refuses a number that readers cannot hold, without a word in the log: %d',
  async (number) => {
    const pdf = await PDFDocument.load(await mapPdf(ONE), { updateMetadata: false });
    resourcesOf(pdf).set(PDFName.of('Odd'), pdf.context.obj(Array(1000).fill(number)));
    // In plain sight, then in a packed stream of objects.
    for (const useObjectStreams of [false, true]) {
      const child = nextChild();
      const input = await inputOf(await pdf.save({ useObjectStreams }));
      await expect(overlay(input, NEVER)).rejects.toMatchObject({
        ...{ message: 'Map main: a number is too large', statusCode: 422, block: 'main' },
      });
      // The words of the parser hold pieces of the file.
      expect((await child).stderr).toBeNull();
    }
  },
);
test('stops its process at the signal', async () => {
  // Each digit starts a number that is read to the end again.
  const endless = Buffer.concat([await mapPdf(ONE), Buffer.alloc(5_000_000, '1'), Buffer.from('\n%%EOF')]);
  const started = nextChild();
  const stop = new AbortController();
  const late = failure(504, 'too long');
  setTimeout(() => stop.abort(late), 1000);
  const start = performance.now();
  await expect(overlay(await inputOf(endless), stop.signal)).rejects.toBe(late);
  expect(performance.now() - start).toBeLessThan(5000);
  expect((await started).signalCode).toBe('SIGKILL');
  // Already stopped, it starts nothing.
  await expect(overlay(await inputOf(endless), stop.signal)).rejects.toBe(late);
});
test('refuses the file when its process is killed', async () => {
  void nextChild().then((child) => child.kill());
  await expect(overlay(await inputOf(await mapPdf(ONE)), AbortSignal.timeout(5000))).rejects.toMatchObject({
    statusCode: 422,
    block: 'main',
  });
});
test('leaves nothing on a signal that goes on', async () => {
  const { signal } = new AbortController();
  await overlay(await inputOf(await mapPdf(ONE)), signal);
  await expect(overlay(await inputOf(new Uint8Array(9)), signal)).rejects.toThrow();
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
});
test('refuses a file of a size that no map has', async () => {
  await expect(withMap(new Uint8Array(33 * 1024 * 1024))).rejects.toThrow(/^Map main: .*too large/);
});
test('says which map is refused, from its own process too', async () => {
  const input = await inputOf(new Uint8Array(9));
  await expect(overlay(input, NEVER)).rejects.toMatchObject({
    message: 'Map main: damaged',
    statusCode: 422,
    block: 'main',
  });
});
test('gives the same result from its own process, which leaves the input as it was', async () => {
  const input = { ...(await inputOf(await mapPdf(ONE))), above: await sheet(ABOVE) };
  const before = structuredClone(input);
  expect(Buffer.from(await overlay(input, NEVER)).equals(await compose(input))).toBe(true);
  expect(input).toEqual(before);
});
