// What a screen reader is told of each page, against the expected list, which a person wrote:
//   node scripts/pdf-checks/tags.mjs <folder>/a4.pdf …
// with a4.json, the document, and a4.tags.txt, the expected list, next to a4.pdf.
// PDF.js does not follow the tags of a block with an opacity, which Chromium draws apart: no document has one yet.
// Reading order and words: veraPDF sees neither. This does not replace a person with a screen reader.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { BULLET, readableText } from '../../packages/core/src/index.ts';

// A dependency of the renderer, for its tests.
const { resolve } = createRequire(new URL('../../packages/render/package.json', import.meta.url));
const { getDocument, VerbosityLevel } = await import(resolve('pdfjs-dist/legacy/build/pdf.mjs'));

const clean = (text) => text.replace(/\s+/g, ' ').trim();
// Tags without a meaning of their own.
const NEUTRAL = ['Root', 'Document', 'NonStruct', 'Span'];
// Not a tag: the words that no tag holds, such as those of a decoration.
const OUTSIDE = '(no tag)';
const GENERIC =
  /^(image|photo|picture|figure|carte|map|graphique|chart|dessin|logo|sans titre|untitled)?[\s\d.]*$/i;
const FILE_NAME = /\.(svg|png|jpe?g|gif|webp|pdf)$/i;

// A cut at the end of a line, and the space that PDF.js puts between two lines.
const whole = (text) => text.replace(/\u00ad\s*/g, '');

/** For each page, one line for each tag, in reading order and indented as they nest: its type, then its words. */
export async function readPages(data) {
  const pdf = await getDocument({ data: new Uint8Array(data), verbosity: VerbosityLevel.ERRORS }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    pages.push(await tagsOf(page));
    page.cleanup();
  }
  await pdf.loadingTask.destroy();
  return pages;
}
/** Those of the first level, each with the page that it opens, from 1. */
export async function readBookmarks(data) {
  const pdf = await getDocument({ data: new Uint8Array(data), verbosity: VerbosityLevel.ERRORS }).promise;
  const read = async ({ title, dest }) => {
    const [page] = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    return { title, page: (await pdf.getPageIndex(page)) + 1 };
  };
  const bookmarks = await Promise.all(((await pdf.getOutline()) ?? []).map(read));
  await pdf.loadingTask.destroy();
  return bookmarks;
}
/** All the pages, one after the other. */
export const readTags = async (data) => (await readPages(data)).flat();
async function tagsOf(page) {
  const words = new Map();
  const open = [];
  const { items } = await page.getTextContent({ includeMarkedContent: true });
  for (const { type, id, str, hasEOL } of items) {
    if (type?.startsWith('beginMarkedContent')) open.push(id ?? open.at(-1));
    else if (type === 'endMarkedContent') open.pop();
    else words.set(open.at(-1), `${words.get(open.at(-1)) ?? ''}${str}${hasEOL ? ' ' : ''}`);
  }
  const lines = [];
  const read = ({ role, alt, children }, depth, line) => {
    // PDF.js also calls `alt` the text to read in place of the one that is drawn.
    if (alt !== undefined && NEUTRAL.includes(role)) {
      line.text += alt;
      return;
    }
    const own = NEUTRAL.includes(role) ? line : { depth, role, alt, text: '' };
    if (own !== line) lines.push(own);
    for (const child of children) {
      if (child.type === 'content') own.text += words.get(child.id) ?? '';
      else read(child, own === line ? depth : depth + 1, own);
    }
  };
  const outside = { text: words.get(undefined) ?? '' };
  read((await page.getStructTree()) ?? { role: 'Root', children: [] }, 0, outside);
  if (clean(outside.text)) lines.push({ depth: 0, role: OUTSIDE, text: outside.text });
  return lines.map(({ text, alt, ...line }) => ({ ...line, alt, text: clean(alt ?? whole(text)) }));
}
export const outlineOf = (tags) =>
  tags.map(({ depth, role, text }) => `${'  '.repeat(depth)}${role} ${text}`.trimEnd()).join('\n');

// What a person reads, whatever the spaces: PDF.js also puts some around the indices.
const letters = (text) => text.replace(/\s/g, '');
const textsOf = ({ pages }) =>
  pages
    .flatMap(({ blocks }) => blocks)
    .flatMap(({ content }) => content.paragraphs ?? content.caption ?? [])
    .map((paragraph) => letters((paragraph.tag === 'li' ? BULLET : '') + readableText(paragraph)));

export function checkTags(tags, document, expected) {
  assert.ok(
    tags.some(({ role }) => role !== OUTSIDE),
    'no tags',
  );
  assert.deepEqual(
    tags
      .filter(({ role }) => role !== 'Figure' && role !== OUTSIDE)
      .map(({ text }) => letters(text))
      .filter(Boolean),
    textsOf(document).filter(Boolean),
    'the words of the tags are not those of the document',
  );
  assert.equal(outlineOf(tags), expected.trimEnd());
  let last = 0;
  for (const { role } of tags) {
    const level = Number(/^H(\d)$/.exec(role)?.[1] ?? 0);
    assert.ok(level <= last + 1, `${role} after ${last ? `H${last}` : 'no title'}`);
    if (level) last = level;
  }
  const alts = tags.filter(({ role }) => role === 'Figure').map(({ alt }) => clean(alt ?? ''));
  for (const alt of alts) assert.ok(!GENERIC.test(alt) && !FILE_NAME.test(alt), `« ${alt} » says nothing`);
  const blocks = document.pages
    .flatMap(({ blocks }) => blocks)
    .filter(({ alt, content }) => alt !== null && content.kind !== 'text');
  assert.deepEqual(
    alts,
    blocks.map(({ alt }) => clean(alt)),
  );
  tags.forEach(({ role, depth }, i) => {
    if (role !== 'Table') return;
    const next = tags.findIndex((tag, j) => j > i && tag.depth <= depth);
    const inside = tags.slice(i, next < 0 ? undefined : next);
    assert.ok(
      inside.some((tag) => tag.role === 'TH'),
      'a table without headers',
    );
  });
}

/** The same, page by page: a blank line between those of `expected`. */
export function checkPages(pages, document, expected) {
  const lists = expected.trimEnd().split('\n\n');
  assert.equal(pages.length, document.pages.length, 'not the pages of the document');
  assert.equal(lists.length, pages.length, 'not the pages of the list');
  pages.forEach((tags, i) => {
    assert.equal(outlineOf(tags), lists[i], `page ${i + 1}`);
  });
  // The titles follow each other from one page to the next.
  checkTags(pages.flat(), document, lists.join('\n'));
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  assert.ok(files.length > 0, 'no file to check');
  for (const file of files) {
    const beside = (extension) => readFileSync(file.replace(/\.pdf$/, extension), 'utf8');
    const pages = await readPages(readFileSync(file));
    checkPages(pages, JSON.parse(beside('.json')), beside('.tags.txt'));
    console.log(`ok - ${file}: ${pages.length} pages, ${pages.flat().length} tags`);
  }
}
