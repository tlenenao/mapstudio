// The maps of a reference document, once laid over its page: their places, their colours, their vectors, their texts.
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { CROSSES, HIDDEN, INSET, mapPdf, SHOWN } from '../../packages/render/src/testing/map-pdf.ts';
import { mapSvg } from '../../packages/render/src/testing/map-svg.ts';

// A dependency of the renderer.
const { PDFDocument, PDFName } = createRequire(
  new URL('../../packages/render/package.json', import.meta.url),
)('pdf-lib');

export const isMap = ({ content }) => content.kind === 'map' && content.files.pdf !== null;

// How the file of each map is made. The others are plain.
const OPTIONS = { turned: { layers: true, rotate: 90, box: [-100, 250], crop: true, unit: 2 } };
/** The document, with a file for each of its maps. `make` gives another file than the usual one. */
export async function withMaps(document, make = ({ id, rect }) => mapPdf({ ...rect, ...OPTIONS[id] })) {
  const files = [];
  const pages = [];
  for (const page of document.pages) {
    const blocks = [];
    for (const block of page.blocks) {
      if (block.content.kind !== 'map') {
        blocks.push(block);
        continue;
      }
      const { id } = block;
      const base64 = Buffer.from(await make(block)).toString('base64');
      files.push({ id, type: 'application/pdf', base64 });
      blocks.push({ ...block, content: { ...block.content, files: { pdf: id, svg: null } } });
    }
    pages.push({ ...page, blocks });
  }
  return { ...document, files, pages };
}

/** The document, with a drawing for each of its maps, beside the files that it has. */
export function withDrawings(document, make = ({ id, rect }) => mapSvg({ ...rect, ...OPTIONS[id] })) {
  const files = [...document.files];
  const drawn = (block) => {
    if (block.content.kind !== 'map') return block;
    const svg = `${block.id}-svg`;
    files.push({ id: svg, type: 'image/svg+xml', base64: Buffer.from(make(block)).toString('base64') });
    return { ...block, content: { ...block.content, files: { ...block.content.files, svg } } };
  };
  const pages = document.pages.map((page) => ({ ...page, blocks: page.blocks.map(drawn) }));
  return { ...document, files, pages };
}
/** The document with only one of its pages, from 0: what the checks of a page compare. */
export const onlyPage = (document, at) => ({ ...document, pages: [document.pages[at]] });
/** A map of so many bytes, all in small elements: what weighs the most in a browser. */
export function heavySvg(rect, bytes) {
  const [start, end] = mapSvg(rect).split('<g ');
  const lines = Array.from({ length: Math.ceil(bytes / 40) }, (_, i) =>
    `<path stroke="#000" d="M${i % 190} ${i % 267}h.1"/>`.padEnd(40),
  );
  return `${start}${lines.join('')}<g ${end}`;
}

/** A map with a picture of so many points, each of three bytes: noise, which nothing packs, or a single colour.
 * `noise`: true, or how many of its points. */
export async function heavyMap(rect, points, noise) {
  const pdf = await PDFDocument.load(await mapPdf(rect), { updateMetadata: false });
  const { context } = pdf;
  const Width = 2000;
  const Height = Math.floor(points / Width);
  const size = 3 * Width * Height;
  const colours = Buffer.alloc(size);
  randomBytes(noise === true ? size : 3 * noise).copy(colours);
  const picture = context.stream(deflateSync(colours), {
    ...{ Type: 'XObject', Subtype: 'Image', Filter: 'FlateDecode' },
    ...{ Width, Height, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' },
  });
  const page = pdf.getPage(0);
  page.node.setXObject(PDFName.of('Picture'), context.register(picture));
  const { width, height } = page.getSize();
  const content = context.stream(`q ${width} 0 0 ${height} 0 0 cm /Picture Do Q`);
  page.node.addContentStream(context.register(content));
  return pdf.save();
}

/** The page of `heavy`, with four maps in place of its two, each as large as the page inside its margins. */
export function fourMaps(document) {
  const [page] = document.pages;
  const [block] = page.blocks.filter(({ content }) => content.kind === 'map');
  const rect = { ...block.rect, width: 390, height: 267 };
  const blocks = Array.from({ length: 4 }, (_, i) => ({ ...block, id: `many-${i}`, rect }));
  return { ...document, pages: [{ ...page, blocks }] };
}

/** A map under a gradient, which Ghostscript turns into a picture for a printer. */
export async function gradientMap(rect) {
  const pdf = await PDFDocument.load(await mapPdf(rect), { updateMetadata: false });
  const page = pdf.getPage(0);
  const { width, height } = page.getSize();
  const ramp = { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0], C1: [1, 0.4, 0], N: 1 };
  const shading = { ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, width, height], Function: ramp };
  page.node.Resources().set(PDFName.of('Shading'), pdf.context.obj({ Gradient: shading }));
  page.node.addContentStream(pdf.context.register(pdf.context.stream('/Gradient sh')));
  return pdf.save();
}

/** The four maps that a page can hold, each a small file that paints five times about 30 MB of lines. */
export async function manyMaps(document) {
  const [block] = document.pages[0].blocks.filter(({ content }) => content.kind === 'map');
  const pdf = await PDFDocument.load(await mapPdf(block.rect), { updateMetadata: false });
  const lines = deflateSync(Buffer.from('0 0 m 1 1 l S\n'.repeat(2_200_000)));
  const page = pdf.getPage(0);
  const { width, height } = page.getSize();
  const form = { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, width, height], Filter: 'FlateDecode' };
  page.node.setXObject(PDFName.of('Lines'), pdf.context.register(pdf.context.stream(lines, form)));
  page.node.addContentStream(pdf.context.register(pdf.context.stream('/Lines Do '.repeat(5))));
  const file = await pdf.save();
  const blocks = Array.from({ length: 4 }, (_, i) => ({ ...block, id: `many-${i}` }));
  return withMaps({ ...document, pages: [{ ...document.pages[0], blocks }] }, () => file);
}

/** The crosses of each map, in millimetres of the page. Null: the colour of a layer that must stay hidden. */
export const crossesOf = ({ pages: [{ blocks }] }) =>
  blocks.filter(isMap).flatMap(({ id, rect, rotation, content }) => {
    const [right, low] = [rect.width - INSET, rect.height - INSET];
    const places = {
      topLeft: [INSET, INSET, CROSSES.topLeft],
      topRight: [right, INSET, CROSSES.topRight],
      bottomLeft: [INSET, low, CROSSES.bottomLeft],
      bottomRight: [right, low, CROSSES.bottomRight],
      center: [rect.width / 2, rect.height / 2, CROSSES.center],
      ...(OPTIONS[id]?.layers && {
        shown: [rect.width / 2, INSET, SHOWN],
        hidden: [INSET, rect.height / 2, null],
      }),
    };
    const angle = (rotation * Math.PI) / 180;
    return Object.entries(places).map(([name, [left, top, colour]]) => {
      const [x, y] = [left - rect.width / 2, top - rect.height / 2];
      return {
        name: `${id}, ${name}`,
        x: rect.x + rect.width / 2 + x * Math.cos(angle) - y * Math.sin(angle),
        y: rect.y + rect.height / 2 + x * Math.sin(angle) + y * Math.cos(angle),
        colour: colour ?? content.background,
        forbidden: colour === null ? HIDDEN : null,
      };
    });
  });

/** Millimetres from each cross to its place, in a picture without smoothing. `pixels`: see `pixelsOf` in run.mjs. */
export async function gapsOf(crosses, dpi, pixels) {
  // The arms are 2 mm long.
  const reach = 2.5;
  const at = (mm) => (mm * dpi) / 25.4;
  const side = Math.round(at(2 * reach));
  const corners = crosses.map(({ x, y }) => [x, y].map((mm) => Math.round(at(mm - reach))));
  const { answers } = await pixels(corners.map((corner) => [...corner, side, side]));
  return crosses.map(({ name, x, y, colour }, i) => {
    const wanted = [1, 3, 5].map((from) => Number.parseInt(colour.slice(from, from + 2), 16));
    let [count, sumX, sumY] = [0, 0, 0];
    const bytes = answers[i];
    for (let p = 0; p < bytes.length; p += 4) {
      if (!wanted.every((value, channel) => Math.abs(bytes[p + channel] - value) <= 2)) continue;
      count++;
      sumX += ((p / 4) % side) + 0.5;
      sumY += Math.floor(p / 4 / side) + 0.5;
    }
    // Two lines of 4 mm, 0.5 pt thick.
    const area = (count * (25.4 / dpi) ** 2) / (8 * 0.5 * (25.4 / 72));
    if (!(area > 0.8 && area < 1.2)) throw new Error(`${name}: ${area.toFixed(2)} of the cross is there`);
    const [left, top] = corners[i];
    return Math.hypot(left + sumX / count - at(x), top + sumY / count - at(y)) * (25.4 / dpi);
  });
}
