// Where the text of a PDF is, against the document it was made from. In millimetres, from the top left corner.
import { createRequire } from 'node:module';
import { convert } from '../../packages/core/src/index.ts';

// A dependency of the renderer, for its tests.
const { resolve } = createRequire(new URL('../../packages/render/package.json', import.meta.url));
const reader = resolve('pdfjs-dist/legacy/build/pdf.mjs');
const { getDocument, VerbosityLevel } = await import(reader);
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

export async function readPdf(data) {
  const pdf = await getDocument({
    data: new Uint8Array(data),
    verbosity: VerbosityLevel.ERRORS,
    // The names of the fonts.
    fontExtraProperties: true,
  }).promise;
  const page = await pdf.getPage(1);
  const [left, bottom, right, top] = page.view;
  const { items } = await page.getTextContent();
  // Fonts are known once the page is read.
  await page.getOperatorList();
  const fonts = [...new Set(items.map(({ fontName }) => fontName))].map((name) => {
    const { name: family, missingFile } = page.commonObjs.get(name);
    return { family: family.replace(/^[A-Z]{6}\+/, ''), embedded: !missingFile };
  });
  const parts = items
    .filter(({ str }) => str.trim() !== '')
    .map(({ str, width, transform: [, , , , x, y] }) => ({
      ...{ text: str, start: mm(x - left), end: mm(x - left + width), baseline: mm(top - y) },
    }));
  const { info } = await pdf.getMetadata();
  const [width, height] = [mm(right - left), mm(top - bottom)];
  const result = { pages: pdf.numPages, width, height, fonts, parts, info };
  await pdf.loadingTask.destroy();
  return result;
}

/** The first page as a PNG, drawn by another program than the one that made it. */
export async function drawPdf(data, dpi) {
  const pdf = await getDocument({ data: new Uint8Array(data), verbosity: VerbosityLevel.ERRORS }).promise;
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: dpi / 72 });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  await pdf.loadingTask.destroy();
  return canvas.toBuffer('image/png');
}

/** Points of the A4 reference, in millimetres, and the colour that must be there. */
export function coloursOf({ theme, pages }) {
  const { background } = theme.colors;
  const [bars, map, turned, rule] = ['bars', 'map', 'turned', 'rule'].map((id) => {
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
  return [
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

/** Lines that are missing, different or foreign to the document, and the largest distances of the others. */
export function compare(document, parts) {
  const different = [];
  const used = new Set();
  const worst = { start: 0, end: 0, baseline: 0, label: 0 };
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
      note('start', found[0].start - line.start);
      note('end', Math.max(...found.map(({ end }) => end)) - line.end);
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
      for (const part of nearest.found) used.add(part);
      note('label', nearest.distance);
    }
  }
  // Nothing else is written on the page.
  different.push(...parts.filter((part) => !used.has(part)).map(({ text }) => `| ${text}`));
  return { count, different, worst };
}
