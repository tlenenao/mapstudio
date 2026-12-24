import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkTags, outlineOf, readTags } from './pdf-checks/tags.mjs';

const { PDFDocument, PDFHexString, PDFName } = createRequire(
  new URL('../packages/render/package.json', import.meta.url),
)('pdf-lib');

const line = (...runs) => ({ runs: runs.map((text) => ({ text })) });
const documentOf = (...paragraphs) => ({
  pages: [{ blocks: [{ alt: null, content: { kind: 'text', paragraphs } }] }],
});
const cut = { tag: 'p', lines: [line('Un mot cou', '-'), line('pé, est-'), line('ce lu ?')] };

// A paragraph of three pieces, and words that no tag holds.
async function printed({ tagged = true } = {}) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { context, catalog } = pdf;
  const { node } = pdf.addPage();
  const font = context.obj({
    Type: 'Font',
    Subtype: 'Type1',
    BaseFont: 'Helvetica',
    Encoding: 'WinAnsiEncoding',
  });
  node.set(PDFName.of('Resources'), context.obj({ Font: { F1: font } }));
  const texts = ['Un mot cou', '-', 'p\\351'].map(
    (text, id) => `/P <</MCID ${id}>>BDC 1 0 0 1 9 ${700 - 20 * id} Tm (${text}) Tj EMC`,
  );
  const content = `BT /F1 12 Tf ${texts.join('\n')} 1 0 0 1 9 99 Tm (Seul) Tj ET`;
  node.set(PDFName.of('Contents'), context.register(context.flateStream(content)));
  if (!tagged) return pdf.save();
  const [root, paragraph] = [context.nextRef(), context.nextRef()];
  const pieces = [0, 1, 2].map((id) =>
    context.register(
      context.obj({
        ...{
          Type: 'StructElem',
          S: id === 1 ? 'Span' : 'NonStruct',
          P: paragraph,
          Pg: pdf.getPage(0).ref,
          K: id,
        },
        ...(id === 1 && { ActualText: PDFHexString.fromText('\u00ad') }),
      }),
    ),
  );
  context.assign(paragraph, context.obj({ Type: 'StructElem', S: 'P', P: root, K: pieces }));
  const ParentTree = { Nums: [0, pieces] };
  context.assign(root, context.obj({ Type: 'StructTreeRoot', K: [paragraph], ParentTree }));
  node.set(PDFName.of('StructParents'), context.obj(0));
  catalog.set(PDFName.of('StructTreeRoot'), root);
  catalog.set(PDFName.of('MarkInfo'), context.obj({ Marked: true }));
  return pdf.save();
}

test('reads cut words as one, and tells the words that no tag holds', async () => {
  assert.equal(outlineOf(await readTags(await printed())), 'P Un mot coupé\n(no tag) Seul');
});
test('refuses a file without tags', async () => {
  const tags = await readTags(await printed({ tagged: false }));
  assert.throws(() => checkTags(tags, documentOf(), outlineOf(tags)), /no tags/);
  assert.throws(() => checkTags([], documentOf(), ''), /no tags/);
});
test('compares the words with those of the document, whatever the list says', () => {
  const check = (text, ...paragraphs) => {
    const tags = [{ depth: 0, role: 'P', text }];
    checkTags(tags, documentOf(...paragraphs), outlineOf(tags));
  };
  check('Un mot coupé, est- ce lu ?', cut, { tag: 'p', lines: [] });
  check('• Un point', { tag: 'li', lines: [line('•'), line('Un point')] });
  assert.throws(() => check('Un mot cou- pé, est- ce lu ?', cut), /words/);
  assert.throws(() => check('Un mot coupé, est- ce lu ?', cut, cut), /words/);
});

test('veraPDF: asks for a file to accept and one to refuse, all there and all different', () => {
  const folder = mkdtempSync(join(tmpdir(), 'pdf-checks-'));
  try {
    writeFileSync(join(folder, 'a.pdf'), '');
    writeFileSync(join(folder, 'b.pdf'), '');
    symlinkSync('a.pdf', join(folder, 'c.pdf'));
    const script = new URL('pdf-checks/verapdf.mjs', import.meta.url).pathname;
    const errorOf = (...args) => {
      // Without Docker: it must not be reached.
      const { status, stderr } = spawnSync(process.execPath, [script, ...args], {
        cwd: folder,
        encoding: 'utf8',
        env: { PATH: '' },
      });
      assert.equal(status, 1);
      return stderr;
    };
    assert.match(errorOf('a.pdf'), /one file to refuse/);
    assert.match(errorOf('--refused', 'b.pdf'), /one file to accept/);
    assert.match(errorOf('a.pdf', '--refused', 'none.pdf'), /none\.pdf is not a file/);
    assert.match(errorOf('a.pdf', './a.pdf', '--refused', 'b.pdf'), /twice/);
    assert.match(errorOf('a.pdf', '--refused', 'c.pdf'), /twice/);
    assert.match(errorOf('a.pdf', '--refused', 'b.pdf'), /ENOENT/);
    assert.deepEqual(readdirSync(folder), ['a.pdf', 'b.pdf', 'c.pdf']);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
