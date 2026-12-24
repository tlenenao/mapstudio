// What a screen reader is told of each page, against the expected list, which a person wrote:
//   node scripts/pdf-checks/tags.mjs <folder>/a4.pdf …
// with a4.json, the document, and a4.tags.txt, the expected list, next to a4.pdf.
// PDF.js does not follow the tags of a block with an opacity, which Chromium draws apart: no document has one yet.
// Reading order and words: veraPDF sees neither. This does not replace a person with a screen reader.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// A dependency of the renderer, for its tests.
const { resolve } = createRequire(new URL('../../packages/render/package.json', import.meta.url));
const { getDocument, VerbosityLevel } = await import(resolve('pdfjs-dist/legacy/build/pdf.mjs'));

const clean = (text) => text.replace(/\s+/g, ' ').trim();
// Tags without a meaning of their own.
const NEUTRAL = ['Root', 'Document', 'NonStruct', 'Span'];
const GENERIC =
  /^(image|photo|picture|figure|carte|map|graphique|chart|dessin|logo|sans titre|untitled)?[\s\d.]*$/i;
const FILE_NAME = /\.(svg|png|jpe?g|gif|webp|pdf)$/i;

/** One line for each tag, in reading order and indented as they nest: its type, then its words. */
export async function readTags(data) {
  const pdf = await getDocument({ data: new Uint8Array(data), verbosity: VerbosityLevel.ERRORS }).promise;
  const page = await pdf.getPage(1);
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
    const own = NEUTRAL.includes(role) ? line : { depth, role, alt, text: '' };
    if (own !== line) lines.push(own);
    for (const child of children) {
      if (child.type === 'content') own.text += words.get(child.id) ?? '';
      else read(child, own === line ? depth : depth + 1, own);
    }
  };
  const outside = { text: '' };
  read((await page.getStructTree()) ?? { role: 'Root', children: [] }, 0, outside);
  await pdf.loadingTask.destroy();
  if (clean(outside.text)) lines.push({ depth: 0, role: '(no tag)', text: outside.text });
  return lines.map(({ text, alt, ...line }) => ({ ...line, alt, text: clean(alt ?? text) }));
}
export const outlineOf = (tags) =>
  tags.map(({ depth, role, text }) => `${'  '.repeat(depth)}${role} ${text}`.trimEnd()).join('\n');

export function checkTags(tags, document, expected) {
  assert.equal(outlineOf(tags), expected.trimEnd());
  let last = 0;
  for (const { role } of tags) {
    const level = Number(/^H(\d)$/.exec(role)?.[1] ?? 0);
    assert.ok(level <= last + 1, `${role} after ${last ? `H${last}` : 'no title'}`);
    if (level) last = level;
  }
  const alts = tags.filter(({ role }) => role === 'Figure').map(({ alt }) => clean(alt ?? ''));
  for (const alt of alts) assert.ok(!GENERIC.test(alt) && !FILE_NAME.test(alt), `« ${alt} » says nothing`);
  const blocks = document.pages[0].blocks.filter(
    ({ alt, content }) => alt !== null && content.kind !== 'text',
  );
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

if (import.meta.main) {
  const files = process.argv.slice(2);
  assert.ok(files.length > 0, 'no file to check');
  for (const file of files) {
    const beside = (extension) => readFileSync(file.replace(/\.pdf$/, extension), 'utf8');
    const tags = await readTags(readFileSync(file));
    checkTags(tags, JSON.parse(beside('.json')), beside('.tags.txt'));
    console.log(`ok - ${file}: ${tags.length} tags`);
  }
}
