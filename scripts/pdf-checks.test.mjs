import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { joinPdfs } from '../packages/render/src/join.ts';
import { comparePictures, crossCheck } from './pdf-checks/cross.mjs';
import { fourMaps, withMapBlocks } from './pdf-checks/four-maps.mjs';
import { checkJoined } from './pdf-checks/join.mjs';
import { checkPages, checkTags, outlineOf, readTags } from './pdf-checks/tags.mjs';

const { PDFDocument, PDFHexString, PDFName } = createRequire(
  new URL('../packages/render/package.json', import.meta.url),
)('pdf-lib');

const line = (...runs) => ({ runs: runs.map((text) => ({ text })) });
const documentOf = (...paragraphs) => ({
  pages: [{ blocks: [{ alt: null, content: { kind: 'text', paragraphs } }] }],
});
const cut = { tag: 'p', lines: [line('Un mot cou', '-'), line('pé, est-'), line('ce lu ?')] };

// A paragraph of three pieces, and words that no tag holds.
async function printed({ tagged = true, last = 'Seul' } = {}) {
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
  const content = `BT /F1 12 Tf ${texts.join('\n')} 1 0 0 1 9 99 Tm (${last}) Tj ET`;
  node.set(PDFName.of('Contents'), context.register(context.flateStream(content)));
  if (!tagged) return pdf.save();
  const [root, top, paragraph] = [context.nextRef(), context.nextRef(), context.nextRef()];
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
  context.assign(paragraph, context.obj({ Type: 'StructElem', S: 'P', P: top, K: pieces }));
  context.assign(top, context.obj({ Type: 'StructElem', S: 'Document', P: root, K: [paragraph] }));
  const ParentTree = context.register(context.obj({ Nums: [0, pieces] }));
  context.assign(root, context.obj({ Type: 'StructTreeRoot', K: top, ParentTree }));
  node.set(PDFName.of('StructParents'), context.obj(0));
  catalog.set(PDFName.of('StructTreeRoot'), root);
  catalog.set(PDFName.of('MarkInfo'), context.obj({ Marked: true }));
  return pdf.save();
}

test('reads cut words as one, and tells the words that no tag holds', async () => {
  assert.equal(outlineOf(await readTags(await printed())), 'P Un mot coupé\n(no tag) Seul');
});
test('sees, page by page, what a joining loses or moves', async () => {
  const parts = await Promise.all(['Un', 'Deux', 'Trois'].map((last) => printed({ last })));
  assert.equal(await checkJoined(await joinPdfs(parts, 'Atlas'), parts), 3);
  const [first, second, third] = parts;
  await assert.rejects(checkJoined(await joinPdfs([first, second], 'Atlas'), parts), /missing/);
  await assert.rejects(checkJoined(await joinPdfs([first, third, second], 'Atlas'), parts), /page 2/);
  // As pdf-lib joins: the tags of the second page are lost, and veraPDF accepts it.
  const [file, other] = [await PDFDocument.load(first), await PDFDocument.load(second)];
  file.addPage((await file.copyPages(other, [0]))[0]);
  await assert.rejects(checkJoined(await file.save(), [first, second]), /page 2/);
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

test('compares each page with its own', () => {
  const [un, deux] = ['Un', 'Deux'].map((text) => ({ depth: 0, role: 'P', text }));
  const words = (...texts) => texts.flatMap((text) => documentOf({ tag: 'p', lines: [line(text)] }).pages);
  const document = { pages: words('Un', 'Deux') };
  checkPages([[un], [deux]], document, 'P Un\n\nP Deux\n');
  // The same words, but not on their page.
  assert.throws(() => checkPages([[un, deux], []], document, 'P Un\n\nP Deux\n'), /page 1/);
  assert.throws(() => checkPages([[un, deux]], document, 'P Un\n\nP Deux\n'), /pages of the document/);
  assert.throws(() => checkPages([[un], [deux]], document, 'P Un\nP Deux\n'), /pages of the list/);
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

test('compares the lines of three files of one page: with the document, then with each other', () => {
  const Xs = { style: { size: 10, color: '#112233' }, y: 0 };
  const row = (text, baseline) => ({ runs: [{ text }], x: 0, width: 40, baseline, wordSpacing: 0 });
  const paragraphs = [{ ...Xs, lines: [row('Un total', 5), row('de 1 234', 15)] }];
  const document = {
    pages: [{ blocks: [{ rect: { x: 10, y: 10 }, content: { kind: 'text', paragraphs } }] }],
  };
  const parts = (x = 0, last = 'de 1 234') =>
    [
      ['Un total', 15],
      [last, 25],
    ].map(([text, baseline]) => ({ text, start: 10 + x, end: 50 + x, baseline }));
  const read = (parts, ...inks) => ({ parts, inks: new Set(inks) });
  const files = (printer, ink = '#112233') => ({
    ...{ standard: read(parts(0.1), '#112233'), accessible: read(parts(0.1), ink) },
    printer: read(printer, '#000000'),
  });
  assert.equal(crossCheck(document, files(parts(0.15))).lines, 2);
  // Each one is near enough to the document, but not to the other.
  assert.throws(() => crossCheck(document, files(parts(-0.1))), /printer: 0\.200 mm from the standard/);
  assert.throws(() => crossCheck(document, files(parts(0.6))), /printer: .*from the document/);
  assert.throws(() => crossCheck(document, files(parts(0.1, 'de 1 235'))), /printer: .*1 235/);
  assert.throws(() => crossCheck(document, files(parts(0.1), '#112234')), /accessible: colours of the texts/);
});

test('compares the drawings of three files of one page', () => {
  // 20 mm by 10, with a square of 6 mm.
  const picture = (colour = [30, 90, 150], left = 4) => {
    const [width, height] = [100, 50];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 10; y < 40; y++)
      for (let x = left * 5; x < left * 5 + 30; x++) data.set(colour, (y * width + x) * 4);
    return { width, height, data };
  };
  // Inks give another blue, and a bright one changes by more than any shift that could be allowed.
  const inks = [41, 69, 164];
  const compare = (accessible, printer) =>
    comparePictures({ standard: picture(), inked: picture(inks), accessible, printer });
  compare(picture(), picture(inks));
  const none = [255, 255, 255];
  assert.throws(
    () => compare(picture(none), picture(inks)),
    /accessible: 9 squares .* 4, 2 mm: 255 255 255, not/,
  );
  assert.throws(() => compare(picture(), picture(none)), /printer: 9 squares/);
  // A pixel is 0.2 mm.
  compare(picture(undefined, 4.2), picture(inks));
  assert.throws(() => compare(picture(undefined, 5), picture(inks)), /accessible: 6 squares/);
  assert.throws(() => compare(picture(inks), picture(inks)), /accessible: 1 squares .* 6, 4 mm/);
  assert.throws(() => compare(picture(), picture([30, 150, 90])), /printer: 9 squares/);
  // Not converted.
  assert.throws(() => compare(picture(), picture()), /printer: 1 squares/);
  assert.throws(() => compare(picture(), picture(inks, 5)), /printer: 6 squares/);
  // As a dark text whose ink is red: less than a quarter of what is around it, and more than any grey changes by.
  const [black, reddish] = [
    [0, 0, 0],
    [40, 0, 0],
  ];
  assert.throws(
    () =>
      comparePictures({
        ...{ standard: picture(black), inked: picture(black), accessible: picture(black) },
        printer: picture(reddish),
      }),
    /printer: 9 squares/,
  );
});

test('the pages written by hand are of the version of today', () => {
  assert.equal(fourMaps().definition.pages[0].blocks.length, 5);
  assert.deepEqual(
    withMapBlocks([['a'], [], ['b', 'c']]).definition.pages.map(({ blocks }) => blocks.length),
    [1, 0, 2],
  );
});
