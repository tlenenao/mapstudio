// Where the text of a PDF is, against the document it was made from. In millimetres, from the top left corner.
import { createRequire } from 'node:module';
import { convert } from '../../packages/core/src/index.ts';
import { LABEL } from '../../packages/render/src/testing/map-pdf.ts';
import { crossesOf } from './overlay.mjs';

// A dependency of the renderer, for its tests.
const { resolve } = createRequire(new URL('../../packages/render/package.json', import.meta.url));
const reader = resolve('pdfjs-dist/legacy/build/pdf.mjs');
const { getDocument, OPS, VerbosityLevel } = await import(reader);
const { createCanvas } = createRequire(reader)('@napi-rs/canvas');

const mm = (points) => convert(points, 'pt', 'mm');
// All the spaces of a line are one: the PDF notes some as a movement, without a character.
const letters = (text) => text.replace(/\s/g, '');

// What the document says: each line, with its start, its end, its baseline and the size of its letters.
function* linesOf({ rect, content }) {
  const paragraphs = content.kind === 'text' ? content.paragraphs : (content.caption ?? []);
  for (const { style, y, lines } of paragraphs)
    for (const { runs, x, width, baseline, wordSpacing } of lines) {
      const text = runs.map((run) => run.text).join('');
      // Those at the end of a line have no width.
      const spaces = text.trimEnd().match(/[ \u00a0]/g)?.length ?? 0;
      const start = rect.x + x;
      const end = start + width + wordSpacing * spaces;
      yield { text, start, end, baseline: rect.y + y + baseline, size: mm(style.size) };
    }
}
// Each label of a drawing: one known point, which is its start, its middle or its end.
function* labelsOf(node, x, y, inherited = {}) {
  const own = { ...inherited, ...node.attributes };
  const [, dx = 0, dy = 0] = /^translate\((\S+) (\S+)\)$/.exec(node.attributes.transform ?? '') ?? [];
  const [left, top] = [x + Number(dx), y + Number(dy)];
  if (node.tag === 'text') {
    const point = left + (node.attributes.x ?? 0);
    const anchor = own['text-anchor'] ?? 'start';
    yield { text: node.children.join(''), point, anchor, baseline: top + (node.attributes.y ?? 0) };
  } else
    for (const child of node.children)
      if (typeof child !== 'string') yield* labelsOf(child, left, top, { 'text-anchor': own['text-anchor'] });
}

/** `at`: the page, from 0, here and below. */
export async function openPdf(data, at = 0) {
  const pdf = await getDocument({
    data: new Uint8Array(data),
    verbosity: VerbosityLevel.ERRORS,
    // The names of the fonts.
    fontExtraProperties: true,
  }).promise;
  return { pdf, page: await pdf.getPage(at + 1), OPS, close: () => pdf.loadingTask.destroy() };
}
// The colour of each text drawn. Black until another one is set.
function textColoursOf({ fnArray, argsArray }) {
  const [seen, stack] = [new Set(), []];
  let colour = '#000000';
  for (const [i, code] of fnArray.entries()) {
    if (code === OPS.save) stack.push(colour);
    else if (code === OPS.restore) colour = stack.pop() ?? colour;
    else if (code === OPS.setFillRGBColor) [colour] = argsArray[i];
    else if (code === OPS.showText) seen.add(colour);
  }
  return seen;
}
/** `labels`: the fonts of the texts of the maps, which are not in the document. `inks`: the colours of all the texts. */
export async function readPdf(data, at) {
  const { pdf, page, close } = await openPdf(data, at);
  const [left, bottom, right, top] = page.view;
  const { items: all } = await page.getTextContent();
  const items = all.filter(({ str }) => str !== LABEL);
  // Fonts are known once the page is read.
  const inks = textColoursOf(await page.getOperatorList());
  const fontOf = (name) => {
    const { name: family, missingFile } = page.commonObjs.get(name);
    return { family: family.replace(/^[A-Z]{6}\+/, ''), embedded: !missingFile };
  };
  const fonts = [...new Set(items.map(({ fontName }) => fontName))].map(fontOf);
  const labels = all.filter(({ str }) => str === LABEL).map(({ fontName }) => fontOf(fontName).family);
  const parts = items
    .filter(({ str }) => str.trim() !== '')
    .map(({ str, width, transform: [, , , , x, y] }) => ({
      ...{ text: str, start: mm(x - left), end: mm(x - left + width), baseline: mm(top - y) },
    }));
  const { info } = await pdf.getMetadata();
  const [width, height] = [mm(right - left), mm(top - bottom)];
  const result = { pages: pdf.numPages, width, height, fonts, labels, parts, inks, info };
  await close();
  return result;
}

const EXACT = new Set(['constructPath', 'setStrokeRGBColor', 'setFillRGBColor', 'setLineWidth']);
/** What a reader draws, in its order. A number that differs between two files, as the name of a font, is left out. */
export async function operatorsOf(data, at) {
  const { page, OPS, close } = await openPdf(data, at);
  const names = new Map(Object.entries(OPS).map(([name, code]) => [code, name]));
  const { fnArray, argsArray } = await page.getOperatorList();
  const list = fnArray.flatMap((code, i) => {
    const name = names.get(code);
    // Only says that something else must be loaded first.
    if (name === 'dependency') return [];
    return [EXACT.has(name) ? `${name} ${JSON.stringify(argsArray[i])}` : name];
  });
  await close();
  return list;
}

/** A page as a PNG, drawn by another program than the one that made it. */
export async function drawPdf(data, dpi, at) {
  const { page, close } = await openPdf(data, at);
  const canvas = await draw(page, dpi);
  await close();
  return canvas.toBuffer('image/png');
}
async function draw(page, dpi, operationsFilter = null) {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  const canvasContext = canvas.getContext('2d');
  await page.render({ canvas, canvasContext, viewport, operationsFilter }).promise;
  return canvas;
}
export const SCALE = 5;
/**
 * The pixels of the format, `SCALE` in a millimetre, for `crossCheck`. `margin`: millimetres around it. Without the
 * text of the maps: it has not the same place in the two files of a map.
 */
export async function pictureOf(data, margin = 0, at = 0) {
  const { page, close } = await openPdf(data, at);
  const { fnArray, argsArray } = await page.getOperatorList();
  // The operator of each character: one can draw a word, or a letter.
  const owners = [];
  let text = '';
  for (const [i, code] of fnArray.entries()) {
    if (code !== OPS.showText) continue;
    for (const { unicode = '' } of argsArray[i][0]) text += unicode;
    while (owners.length < text.length) owners.push(i);
  }
  const left = new Set();
  for (let at = text.indexOf(LABEL); at >= 0; at = text.indexOf(LABEL, at + 1))
    for (const i of owners.slice(at, at + LABEL.length)) left.add(i);
  const canvas = await draw(page, SCALE * 25.4, (i) => !left.has(i));
  await close();
  const edge = SCALE * margin;
  return canvas.getContext('2d').getImageData(edge, edge, canvas.width - 2 * edge, canvas.height - 2 * edge);
}

// Thin crosses: one of the pixels around the middle is wholly covered.
const colouredCrosses = (document) =>
  crossesOf(document).map(({ x, y, ...cross }) => ({
    ...cross,
    x: x - 0.2,
    y: y - 0.2,
    width: 0.4,
    height: 0.4,
  }));
/**
 * Points of the A4 reference, in millimetres, and the colour that must be there. With a width and a height, somewhere
 * in this rectangle; `forbidden`, nowhere in it.
 */
export function coloursOf(document) {
  const { theme, pages } = document;
  const { background } = theme.colors;
  const [bars, map, turned, rule, line, donut, kpi] = [
    ...['bars', 'map', 'turned', 'rule', 'line', 'donut', 'kpi'],
  ].map((id) => {
    const block = pages[0].blocks.find((other) => other.id === id);
    if (!block) throw new Error(`no block ${id}`);
    return block;
  });
  const { drawing, drawingRect } = bars.content;
  const bar = drawing.children.find(({ tag }) => tag === 'rect')?.attributes;
  if (!bar) throw new Error('no bar');
  const [left, top] = [bars.rect.x + drawingRect.x + bar.x, bars.rect.y + drawingRect.y + bar.y];
  const middleOf = ({ rect: { x, y, width, height } }) => [x + width / 2, y + height / 2];
  const [x, y] = middleOf(turned);
  const frame = map.rect;
  const cornerOf = ({ rect, content: { drawingRect } }) => [rect.x + drawingRect.x, rect.y + drawingRect.y];
  const nodesOf = ({ content }) => content.drawing.children;
  // Its second month, which is a corner of the curve.
  const curve = nodesOf(line).find(
    ({ tag, attributes }) => tag === 'path' && attributes['stroke-width'] === 0.5,
  );
  const [, curveX, curveY] = /^M[^L]+L([\d.]+),([\d.]+)/.exec(curve.attributes.d).map(Number);
  const [lineX, lineY] = cornerOf(line);
  // The first part starts at the top, and turns to the right for more than a quarter: 20 degrees are clear of its number.
  const ring = nodesOf(donut).find(({ tag }) => tag === 'g');
  const [, cx, cy] = /^translate\((\S+) (\S+)\)$/.exec(ring.attributes.transform).map(Number);
  const part = ring.children[0].attributes;
  const radius = 0.8 * Number(/^M[^,]+,-([\d.]+)/.exec(part.d)[1]);
  const [donutX, donutY] = cornerOf(donut);
  const angle = (20 * Math.PI) / 180;
  // Its first figures: nothing else is written there.
  const [figure] = nodesOf(kpi);
  const [kpiX, kpiY] = cornerOf(kpi);
  const high = 0.6 * figure.attributes['font-size'];
  return [
    { name: 'line', x: lineX + curveX, y: lineY + curveY, colour: curve.attributes.stroke },
    {
      ...{ name: 'donut, first part', colour: part.fill },
      ...{ x: donutX + cx + radius * Math.sin(angle), y: donutY + cy - radius * Math.cos(angle) },
    },
    {
      ...{ name: 'key figure', colour: figure.attributes.fill ?? kpi.content.drawing.attributes.fill },
      ...{ x: kpiX + figure.attributes.x, y: kpiY + figure.attributes.y - high, width: 10, height: high },
    },
    ...colouredCrosses(document),
    { name: 'bar, start', x: left + 1, y: top + 1, colour: bar.fill },
    { name: 'bar, end', x: left + bar.width - 1, y: top + bar.height - 1, colour: bar.fill },
    { name: 'after the bar', x: left + bar.width + 0.5, y: top + 0.5, colour: background },
    // 8 mm wide, turned by 30 degrees: one point is only inside once turned, the other only before.
    { name: 'turned, inside', x: x + 1.29, y: y + 4.83, colour: turned.content.fill },
    { name: 'turned, corner', x: x + 3.8, y: y + 3.8, colour: background },
    { name: 'map, first corner', x: frame.x + 1, y: frame.y + 1, colour: map.content.background },
    {
      ...{ name: 'map, last corner', colour: map.content.background },
      ...{ x: frame.x + frame.width - 1, y: frame.y + frame.height - 1 },
    },
    { name: 'beside the map', x: frame.x - 1, y: frame.y + 1, colour: background },
    { name: 'rule', x: middleOf(rule)[0], y: middleOf(rule)[1], colour: rule.content.fill },
  ];
}

const fillsOf = ({ attributes, children }) => [
  attributes.fill,
  ...children.flatMap((child) => (typeof child === 'string' ? [] : fillsOf(child))),
];
/** Colours of texts that are missing from a file, or foreign to the document. The black of the maps is theirs. */
export function wrongInks(document, inks) {
  const { blocks } = document.pages[0];
  const written = blocks.flatMap(({ content }) =>
    (content.kind === 'text' ? content.paragraphs : (content.caption ?? []))
      .filter(({ lines }) => lines.length > 0)
      .map(({ style }) => style.color),
  );
  const drawn = blocks.flatMap(({ content }) => (content.kind === 'drawing' ? fillsOf(content.drawing) : []));
  const known = new Set([...written, ...drawn, '#000000']);
  return [
    ...[...new Set(written)].filter((colour) => !inks.has(colour)),
    ...[...inks].filter((colour) => !known.has(colour)),
  ];
}

/** The same, for the page of maps: what is over a map, and what is under it. */
export function mapColoursOf(document) {
  const blockOf = (id) => document.pages[0].blocks.find((block) => block.id === id);
  const at = (id, x, y, colour) => {
    const { rect } = blockOf(id);
    return { name: id, x: rect.x + x, y: rect.y + y, colour };
  };
  const [under, over] = [blockOf('under').content.fill, blockOf('over').content.fill];
  return [
    at('under', 5, 10, under),
    { ...at('under', 15, 2, blockOf('plain').content.background), name: 'under, covered' },
    at('over', 1, 1, over),
    ...colouredCrosses(document),
  ];
}

/** Lines that are missing, different or foreign to the document, the largest distances of the others and their places. */
export function compare(document, parts) {
  const different = [];
  const used = new Set();
  const worst = { start: 0, end: 0, baseline: 0, label: 0 };
  const places = [];
  const place = (text, found) =>
    places.push({
      text,
      start: found[0].start,
      end: Math.max(...found.map(({ end }) => end)),
      baseline: found[0].baseline,
    });
  const note = (key, distance) => {
    worst[key] = Math.max(worst[key], Math.abs(distance));
  };
  let count = 0;
  for (const block of document.pages[0].blocks) {
    for (const line of linesOf(block)) {
      count++;
      // Superscripts and subscripts are part of the line.
      const found = parts
        .filter(({ baseline }) => Math.abs(baseline - line.baseline) < 0.45 * line.size)
        .filter(({ start }) => start > line.start - 1 && start < line.end + 1)
        .sort((a, b) => a.start - b.start);
      for (const part of found) used.add(part);
      const text = found.map((part) => part.text).join('');
      if (letters(text) !== letters(line.text)) {
        different.push(`${line.text} | ${text}`);
        continue;
      }
      place(line.text, found);
      note('start', found[0].start - line.start);
      note('end', places.at(-1).end - line.end);
      // The first part is never raised nor lowered in the references.
      note('baseline', found[0].baseline - line.baseline);
    }
    if (block.content.kind !== 'drawing') continue;
    const { x, y } = block.content.drawingRect;
    for (const label of labelsOf(block.content.drawing, block.rect.x + x, block.rect.y + y)) {
      count++;
      const row = parts
        .filter(({ baseline }) => Math.abs(baseline - label.baseline) < 0.5)
        .sort((a, b) => a.start - b.start);
      // The same label can be there twice, and be cut in several parts: the nearest one.
      const candidates = row.flatMap(({ start }, first) =>
        row.slice(first).flatMap(({ end }, more) => {
          const found = row.slice(first, first + more + 1);
          if (letters(found.map((part) => part.text).join('')) !== letters(label.text)) return [];
          const distance = Math.abs({ start, middle: (start + end) / 2, end }[label.anchor] - label.point);
          return [{ found, distance }];
        }),
      );
      const [nearest] = candidates.sort((a, b) => a.distance - b.distance);
      if (!nearest) {
        different.push(`label ${label.text}`);
        continue;
      }
      place(label.text, nearest.found);
      for (const part of nearest.found) used.add(part);
      note('label', nearest.distance);
    }
  }
  // Nothing else is written on the page.
  different.push(...parts.filter((part) => !used.has(part)).map(({ text }) => `| ${text}`));
  return { count, different, worst, places };
}
