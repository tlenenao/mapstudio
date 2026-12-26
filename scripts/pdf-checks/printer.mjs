// Checks the printer profile on a page of Chromium, with the real Ghostscript, both of the render image:
//   node scripts/pdf-checks/printer.mjs [folder for the files] [name of an export in this folder]...
// Beside each `<name>.pdf`: `<name>-standard.pdf`, the PDF to share, and `<name>.json`, their document. See run.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Not a dependency of the root.
const { PDFDocument, PDFName } = createRequire(
  new URL('../../packages/render/package.json', import.meta.url),
)('pdf-lib');
const load = (path) => import(`../../packages/${path}.ts`);
const [{ launch }, { readFonts }, { toPrinterPdf }, { MARKS }, { computedDocumentSchema, DEFAULT_THEME }] =
  await Promise.all(
    [
      'render/src/chromium',
      'render/src/files',
      'render/src/printer',
      'render/src/printer/boxes',
      'core/src/index',
    ].map(load),
  );
const folder = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'printer-'));
const signal = AbortSignal.timeout(120_000);
const BLEED = 3;
const MARGIN = BLEED + MARKS;
const gs = (...args) =>
  execFileSync('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', ...args], { maxBuffer: 2 ** 28 });

function check(label, body) {
  try {
    const seen = body();
    console.log(`ok - ${label}${seen === undefined ? '' : `: ${seen}`}`);
  } catch (error) {
    console.log(`not ok - ${label}\n${error.message}`);
    process.exitCode = 1;
  }
}

const documentOf = (format) =>
  computedDocumentSchema.parse({
    version: 2,
    title: 'Été (1) & <essai>',
    language: 'fr',
    bleed: BLEED,
    theme: DEFAULT_THEME,
    files: [],
    pages: [{ title: 'Page 1', format, blocks: [] }],
    metadata: { author: 'Zoé', date: '2025-01-15T10:20:30.000Z', revision: 1, sources: [], dataDate: null },
  });

const fonts = (await readFonts())
  .map(
    ({ family, weight, italic, base64 }) =>
      `@font-face { font-family: "${family}"; font-weight: ${weight}; font-style: ${italic ? 'italic' : 'normal'};
        src: url(data:font/woff2;base64,${base64}); }`,
  )
  .join('\n');
// Millimetres from the corner of the trimmed page: [left, top, width, height, style].
const AREAS = {
  black: [10, 60, 20, 20, 'background: #000'],
  red: [35, 60, 20, 20, 'background: #f00'],
  'half blue': [60, 60, 20, 20, 'background: #00f; opacity: 0.5'],
  grey: [85, 60, 20, 20, 'background: #808080'],
  // Up to the edge of the bleed.
  bleed: [-BLEED, 120, 13, 20, 'background: #f00'],
};
const GRADIENT = [10, 90, 120, 25, 'background: linear-gradient(90deg, #000, #f60)'];
const TEXT = [10, 10, 180, 40, "font: 24pt 'Source Sans 3'; color: #000"];
const box = ([x, y, width, height, style], content = '') =>
  `<div style="position: absolute; left: ${MARGIN + x}mm; top: ${MARGIN + y}mm; width: ${width}mm;
    height: ${height}mm; ${style}">${content}</div>`;
const LINES = 'Été à l’atelier : <b>fidèle</b>, <i>efficace</i> et 1 234,5 % (0 0 0 rg)';

async function print(width, height, body) {
  const { browser, kill } = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      `<style>${fonts} body { margin: 0; text-rendering: geometricPrecision }</style>${body}`,
    );
    await page.evaluate(() => document.fonts.ready);
    const size = [width, height].map((mm) => `${mm + 2 * MARGIN}mm`);
    return await page.pdf({ width: size[0], height: size[1], printBackground: true, tagged: true });
  } finally {
    await kill();
  }
}

// The inks of a page at 72 dpi, in per cent: `at` one place, in millimetres of the trimmed page, or `inside` an area.
function inksOf(file, page = 0) {
  const pages = [`-dFirstPage=${page + 1}`, `-dLastPage=${page + 1}`];
  const image = gs('-sDEVICE=pamcmyk32', '-r72', ...pages, '-o', '-', file);
  const end = image.indexOf('ENDHDR\n') + 7;
  const header = image.toString('latin1', 0, end);
  const width = Number(/WIDTH (\d+)/.exec(header)[1]);
  const pixel = (x, y) => {
    const [column, row] = [x, y].map((mm) => Math.floor(((mm + MARGIN) / 25.4) * 72));
    return [...image.subarray(end + (row * width + column) * 4).subarray(0, 4)].map((ink) => ink / 2.55);
  };
  return {
    at: ([x, y, w, h]) => pixel(x + w / 2, y + h / 2),
    inside: ([x, y, w, h]) =>
      Array.from({ length: Math.floor(h * 2) }, (_, j) =>
        Array.from({ length: Math.floor(w * 2) }, (_, i) => pixel(x + i / 2, y + j / 2)),
      ).flat(),
  };
}
const show = (inks) => inks.map(Math.round).join(' ');
function near(inks, expected) {
  assert.ok(
    inks.every((ink, i) => Math.abs(ink - expected[i]) <= 2),
    `${show(inks)} instead of ${show(expected)}`,
  );
  return show(inks);
}
const characters = (file) =>
  [...gs('-sDEVICE=txtwrite', '-o', '-', file).toString()].filter((c) => c.trim()).join('');

async function convert(label, format, [width, height], body) {
  const printed = await print(width, height, body);
  const start = performance.now();
  const { pdf, warnings } = await toPrinterPdf({ signal }, printed, documentOf(format));
  console.log(`# ${label}: ${Math.round(performance.now() - start)} ms, ${Math.round(pdf.length / 1024)} KB`);
  const [before, after] = ['before', 'after'].map((part) => join(folder, `${label}-${part}.pdf`));
  writeFileSync(before, printed);
  writeFileSync(after, pdf);
  return { before, after, warnings, inks: inksOf(after) };
}

const areas = Object.values(AREAS)
  .map((area) => box(area))
  .join('');
const plain = await convert('a4', 'a4-portrait', [210, 297], box(TEXT, LINES) + areas);
check('the text is the same', () => {
  assert.equal(characters(plain.after), characters(plain.before));
  return characters(plain.after);
});
const { context } = await PDFDocument.load(readFileSync(plain.after), { updateMetadata: false });
const info = context.lookup(context.trailerInfo.Info);
check('the title, the author, the date and the revision are in the file', () => {
  const read = (key) => info.lookup(PDFName.of(key));
  assert.deepEqual(
    [read('Title').decodeText(), read('Author').decodeText(), read('Revision').decodeText()],
    ['Été (1) & <essai>', 'Zoé', '1'],
  );
  assert.equal(read('CreationDate').decodeDate().toISOString(), '2025-01-15T10:20:30.000Z');
});
check('black text uses the black ink alone', () => {
  const pixels = plain.inks.inside(TEXT);
  assert.ok(pixels.every(([c, m, y]) => c + m + y === 0));
  assert.ok(Math.max(...pixels.map((inks) => inks[3])) > 90);
});
const EXPECTED = { black: [0, 0, 0, 100], red: [0, 92, 97, 0], bleed: [0, 92, 97, 0] };
for (const [area, inks] of Object.entries(EXPECTED))
  check(`inks of ${area}`, () => near(plain.inks.at(AREAS[area]), inks));
check('grey stays in several inks, 300 % at most', () => {
  const inks = plain.inks.at(AREAS.grey);
  assert.ok(inks.filter((ink) => ink > 2).length > 1 && inks.reduce((sum, ink) => sum + ink) <= 300);
  return show(inks);
});
check('half of a blue, whose tint shifts, is told', () => {
  assert.deepEqual(plain.warnings, ['transparency-shift']);
  return show(plain.inks.at(AREAS['half blue']));
});

// The definition of the largest picture of a file, both ways, for an area of this size in millimetres.
async function definitionOf(file, [, , width, height]) {
  const pdf = await PDFDocument.load(readFileSync(file));
  const sizes = pdf.context
    .enumerateIndirectObjects()
    .flatMap(([, { dict }]) =>
      dict?.get(PDFName.of('Subtype')) === PDFName.of('Image')
        ? [['Width', 'Height'].map((key) => Number(String(dict.get(PDFName.of(key)))))]
        : [],
    );
  const [columns, rows] = sizes.sort((a, b) => b[0] - a[0])[0] ?? [0, 0];
  return [columns / (width / 25.4), rows / (height / 25.4)].map(Math.round);
}
async function checkGradient(label, format, size, area) {
  const { after, warnings, inks } = await convert(label, format, size, box(area));
  const dpi = await definitionOf(after, area);
  check(`${label}: a gradient becomes a picture of 300 dpi at least, and is told`, () => {
    assert.deepEqual(warnings, ['gradient-rasterized']);
    assert.ok(Math.min(...dpi) >= 300, `${dpi} dpi`);
    // Neither empty nor turned round: dark on the left, orange on the right.
    const [x, y, width, height] = area;
    const [left, right] = [x + 2, x + width - 2].map((at) => inks.at([at, y, 0, height]));
    assert.ok(
      left[3] > 50 && right[3] < 10 && right[1] > 30 && right[2] > 60,
      `${show(left)}, ${show(right)}`,
    );
    return `${dpi} dpi; ${show(left)}, ${show(right)}`;
  });
}
await checkGradient('gradient', 'a4-portrait', [210, 297], GRADIENT);
await convert('a3', 'a3-landscape', [420, 297], box(TEXT, LINES) + areas);
await checkGradient('gradient-a3', 'a3-landscape', [420, 297], [-BLEED, -BLEED, 426, 303, GRADIENT[4]]);

// The real exports: what the page draws around the format, then what the conversion keeps.
for (const name of process.argv.slice(3)) {
  const [file, standard] = [join(folder, `${name}.pdf`), join(folder, `${name}-standard.pdf`)];
  const pdf = await PDFDocument.load(readFileSync(file), { updateMetadata: false });
  const document = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
  check(`${name}: one description of the inks, for all the pages`, () => {
    assert.equal(pdf.getPageCount(), document.pages.length);
    assert.equal(pdf.catalog.lookup(PDFName.of('OutputIntents')).size(), 1);
  });
  const sides = (box) => [box.x, box.y, box.width, box.height].map((points) => (points / 72) * 25.4);
  const trimmed = (await PDFDocument.load(readFileSync(standard), { updateMetadata: false })).getPages();
  check(`${name}: the text of the standard PDF`, () => {
    // Another place on the sheet can change the order of two texts side by side. run.mjs checks where each line is.
    const [seen, expected] = [file, standard].map((path) => [...characters(path)].sort().join(''));
    assert.equal(seen, expected);
    return `${characters(file).length} characters`;
  });
  for (const [at, { blocks }] of document.pages.entries()) {
    const label = document.pages.length > 1 ? `${name}, page ${at + 1}` : name;
    const page = pdf.getPage(at);
    const [, , width, height] = sides(trimmed[at].getMediaBox());
    check(`${label}: the boxes`, () => {
      const media = sides(page.getMediaBox());
      for (const [box, inset] of [
        [media, 0],
        [sides(page.getBleedBox()), MARKS],
        [sides(page.getTrimBox()), MARGIN],
      ]) {
        const wanted = [
          ...[media[0] + inset, media[1] + inset],
          ...[width, height].map((side) => side + 2 * (MARGIN - inset)),
        ];
        assert.ok(
          box.every((value, i) => Math.abs(value - wanted[i]) < 0.05),
          `${box} instead of ${wanted}`,
        );
      }
      return media.map((side) => side.toFixed(2)).join(' ');
    });
    const inks = inksOf(file, at);
    check(`${label}: crop marks in black ink, and nothing else in their band`, () => {
      const [far, low] = [width + BLEED, height + BLEED];
      const across = width + 2 * MARGIN - 1;
      const down = height + 2 * MARGIN - 1;
      // Half a pixel away from the bleed, which covers a part of the next one.
      const band = [
        [-MARGIN, -MARGIN, across, MARKS - 0.5],
        [-MARGIN, low + 0.5, across, MARKS - 1],
        [-MARGIN, -MARGIN, MARKS - 0.5, down],
        [far + 0.5, -MARGIN, MARKS - 1, down],
      ].flatMap(inks.inside);
      assert.ok(band.every(([c, m, y]) => c + m + y === 0));
      const inked = band.filter(([, , , k]) => k > 0).length / band.length;
      const marks = [
        ...[0, width].flatMap((x) => [-BLEED - 5, low + 2].map((y) => [x - 0.5, y, 1, 3])),
        ...[0, height].flatMap((y) => [-BLEED - 5, far + 2].map((x) => [x, y - 0.5, 3, 1])),
      ];
      for (const mark of marks)
        assert.ok(
          inks.inside(mark).some(([, , , k]) => k > 90),
          `none at ${mark}`,
        );
      assert.ok(inked < 0.02, `${(100 * inked).toFixed(1)} % of the band`);
      return `${marks.length} marks`;
    });
    check(`${label}: black text uses the black ink alone`, () => {
      const lines = blocks.flatMap(({ rect, content }) =>
        (content.kind === 'text' ? content.paragraphs : (content.caption ?? []))
          .filter(({ style }) => style.color === '#000000')
          .flatMap(({ y, style, lines }) =>
            lines.map(({ x, width, baseline }) => {
              // The height of a small letter.
              const height = 0.45 * style.size * (25.4 / 72);
              return [rect.x + x, rect.y + y + baseline - height, width, height];
            }),
          ),
      );
      for (const line of lines) {
        const seen = inks.inside(line);
        // Some texts are over a colour.
        const dark = seen.filter(([, , , k]) => k > 50);
        assert.ok(dark.length > 0 && dark.every(([c, m, y]) => c + m + y === 0), `at ${line}`);
      }
      return `${lines.length} lines`;
    });
    check(`${label}: the background goes to the edge of the bleed`, () =>
      near(inks.at([-BLEED, -BLEED, 1, 1]), inks.at([1, 1, 1, 1])),
    );
  }
}
