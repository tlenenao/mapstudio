// Where the text of a PDF is, against the document it was made from. In millimetres, from the top left corner.
import { createRequire } from 'node:module';
import { convert } from '../../packages/core/src/index.ts';

// A dependency of the renderer, for its tests.
const { resolve } = createRequire(new URL('../../packages/render/package.json', import.meta.url));
const { getDocument, VerbosityLevel } = await import(resolve('pdfjs-dist/legacy/build/pdf.mjs'));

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
  const [left, , right, top] = page.view;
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
  const result = { pages: pdf.numPages, width: mm(right - left), fonts, parts, info };
  await pdf.loadingTask.destroy();
  return result;
}

/** Lines that are missing or different, and the largest distances of the others. */
export function compare(document, parts) {
  const different = [];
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
      const distances = row.flatMap(({ start }, first) =>
        row.slice(first).flatMap(({ end }, more) => {
          const text = row.slice(first, first + more + 1).map((part) => part.text);
          if (letters(text.join('')) !== letters(label.text)) return [];
          return [Math.abs({ start, middle: (start + end) / 2, end }[label.anchor] - label.point)];
        }),
      );
      if (distances.length === 0) different.push(`label ${label.text}`);
      else note('label', Math.min(...distances));
    }
  }
  return { count, different, worst };
}
