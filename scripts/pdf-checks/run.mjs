// Exports the reference documents through a running composition, as a person would, and checks the files:
//   PORTAL_URL=http://172.17.0.1:21069/portal docker compose -f deploy/compose.yaml up --detach
//   PORTAL_URL=http://172.17.0.1:21069/portal node scripts/pdf-checks/run.mjs <folder for the files>
// The address is one of this machine that the containers reach: a false Portal answers there.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { crc32 } from 'node:zlib';
import { chromium } from '@playwright/test';
import { FORMATS, newDefinition, newMapBlock } from '../../packages/core/src/index.ts';
import { comparePictures, crossCheck } from './cross.mjs';
import { coloursOf, compare, drawPdf, mapColoursOf, operatorsOf, pictureOf, readPdf } from './fidelity.mjs';
import { readReferences } from './fixtures.mjs';
import { fourMaps as fourContours } from './four-maps.mjs';
import { heaviestParts, joinDuring } from './join.mjs';
import {
  crossesOf,
  fourMaps,
  gapsOf,
  gradientMap,
  heavyMap,
  heavySvg,
  isMap,
  manyMaps,
  onlyPage,
  withDrawings,
  withMaps,
} from './overlay.mjs';

const MB = 1024 * 1024;
const folder = resolve(process.argv[2] ?? 'pdf-checks');
mkdirSync(folder, { recursive: true });

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const composeFile = resolve(import.meta.dirname, '../../deploy/compose.yaml');
const compose = (...args) => docker('compose', '-f', composeFile, ...args);
const inside = (service, ...command) => compose('exec', '-T', service, ...command);
const cgroup = (service, file) => inside(service, 'cat', `/sys/fs/cgroup/${file}`);
const origin = `http://${compose('port', 'server', '21000')}`;
const restarts = (service) =>
  Number(docker('inspect', '--format', '{{.RestartCount}}', compose('ps', '--quiet', service)));

const table = [];
let failed = false;
/** `body` gives the figures, or throws. All the checks run, whatever the others say. */
async function check(label, limit, body) {
  let [ok, figures] = [true, ''];
  try {
    figures = await body();
  } catch (error) {
    [ok, figures] = [false, error.message];
    failed = true;
  }
  table.push([label, limit, figures, ok ? 'ok' : 'NOT OK']);
  console.log(`${ok ? 'ok' : 'not ok'} - ${label} (${limit}): ${figures}`);
}

// The token says who it is. Other people at each run: the exports of a day are counted.
const run = Date.now();
const portal = createServer(({ headers }, response) =>
  response
    .setHeader('content-type', 'application/json')
    .end(JSON.stringify({ username: `${headers['x-esri-authorization'].slice('Bearer '.length)}-${run}` })),
);
const { hostname, port } = new URL(process.env.PORTAL_URL);
await new Promise((ready, reject) => portal.on('error', reject).listen(Number(port), hostname, ready));
const browser = await chromium.launch();

async function post(who, path, body, type = 'application/json') {
  const headers = { 'x-esri-authorization': `Bearer ${who}`, 'content-type': type };
  const start = performance.now();
  // More than the service gives an export: it answers first.
  const signal = AbortSignal.timeout(120_000);
  const response = await fetch(`${origin}/api${path}`, { method: 'POST', headers, body, signal });
  const file = Buffer.from(await response.arrayBuffer());
  assert.ok(response.ok, `HTTP ${response.status}: ${file.toString('utf8', 0, 300)}`);
  const warnings = response.headers.get('x-export-warnings');
  return { file, warnings, seconds: (performance.now() - start) / 1000 };
}
// One export at a time for each person: two at once are those of two people.
// The others share the rest: 30 exports a day are for one person.
// A file shows only the maps of its infographic, four at most in each page: one infographic for each person and set of maps.
const ids = {};
async function idFor(who, document) {
  const maps = document.pages.map(({ blocks }) =>
    blocks.filter(({ content }) => content.kind === 'map').map(({ id }) => id),
  );
  const key = JSON.stringify([who, maps]);
  if (!ids[key]) {
    const pages = maps.map((all, i) => ({
      id: `page-${i + 1}`,
      blocks: all.map((id, order) => newMapBlock(id, { mode: 'grid', slot: 'main', order, span: null })),
    }));
    const definition = { ...newDefinition('page-1'), pages };
    const { file } = await post(who, '/definitions', JSON.stringify({ definition, layout: null }));
    ids[key] = JSON.parse(file).id;
  }
  return ids[key];
}
// Their files are drawn here, by no print service: what they were printed from has no layer.
const template = JSON.stringify({ mapOptions: {}, operationalLayers: [] });
const printsOf = ({ pages }) =>
  pages.flatMap(({ blocks }) =>
    blocks.filter(({ content }) => content.kind === 'map').map(({ id }) => ({ block: id, template })),
  );
async function exportOf(document, output, who = 'first') {
  const path = `/definitions/${await idFor(who, document)}/exports`;
  return post(who, path, JSON.stringify({ output, document, prints: printsOf(document) }));
}
const twoAtOnce = (document, output, people = ['first', 'second']) =>
  Promise.all(people.map((who) => exportOf(document, output, who)));

const valuesOf = (value) =>
  typeof value === 'object' && value !== null
    ? Object.values(value).reduce((sum, child) => sum + 1 + valuesOf(child), 0)
    : 0;

// The pixels of a PNG, read by a browser. Each question is a rectangle in pixels; its answer, the bytes RGBA.
const reader = await browser.newPage();
const pixelsOf = (file, questions) =>
  reader.evaluate(
    async ({ base64, questions }) => {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
      const { width, height } = image;
      const pen = new OffscreenCanvas(width, height).getContext('2d');
      pen.drawImage(image, 0, 0);
      return { width, height, answers: questions.map((q) => [...pen.getImageData(...q).data]) };
    },
    { base64: file.toString('base64'), questions },
  );

try {
  // Seed 4: when pdf-lib lost the last byte of a stream (packages/render/src/pdf.ts), its page 1 had no printer file.
  // 12 pages: two charts on each, so the 24 forms.
  const {
    references: { heavy, ...references },
    varied,
    raw,
    report,
    guide,
    composition,
  } = await readReferences(browser, 21068, { seed: 4, count: 12 });
  const names = Object.keys(references);
  const files = {};
  for (const name of names) {
    files[name] = {};
    for (const output of ['pdf', 'png', 'svg']) {
      const { file } = await exportOf(references[name], output);
      files[name][output] = file;
      writeFileSync(resolve(folder, `${name}.${output}`), file);
    }
    writeFileSync(resolve(folder, `${name}.json`), JSON.stringify(references[name]));
  }

  for (const name of names) {
    const document = references[name];
    const pdf = await readPdf(files[name].pdf);
    await check(`${name}: size of the PDF`, 'one page, its format within 0.05 mm', () => {
      const { width, height } = FORMATS[document.pages[0].format];
      const figures = `${pdf.pages} page, ${pdf.width.toFixed(2)} x ${pdf.height.toFixed(2)} mm`;
      assert.equal(pdf.pages, 1, figures);
      assert.ok(Math.abs(pdf.width - width) < 0.05 && Math.abs(pdf.height - height) < 0.05, figures);
      return figures;
    });
    await check(`${name}: text, start, end and baseline of each line`, '0 different, < 0.5 mm', () => {
      const { count, different, worst } = compare(document, pdf.parts);
      assert.deepEqual(different, []);
      const figures = Object.entries(worst).map(([key, value]) => `${key} ${value.toFixed(3)}`);
      assert.ok(count > 0 && Object.values(worst).every((value) => value < 0.5), figures.join(', '));
      return `${count} lines, ${figures.join(', ')} mm`;
    });
    await check(`${name}: fonts`, 'all embedded, those of the theme', () => {
      const families = pdf.fonts.map(({ family }) => family);
      assert.ok(
        pdf.fonts.length > 0 && pdf.fonts.every(({ embedded }) => embedded),
        JSON.stringify(pdf.fonts),
      );
      assert.ok(
        families.every((family) => /^Source(Sans3|Serif4)/.test(family.replaceAll(' ', ''))),
        families.join(', '),
      );
      // Those of the maps come with them.
      const maps = document.pages[0].blocks.filter(isMap);
      assert.deepEqual(
        pdf.labels,
        maps.map(() => 'Helvetica'),
      );
      return [...new Set(families), `${maps.length} maps`].join(', ');
    });
    await check(`${name}: author, date and revision in the three files`, 'as in the document', () => {
      const { author, date, revision } = document.metadata;
      const { Author, CreationDate, Custom } = pdf.info;
      const day = `D:${date.replace(/\D/g, '').slice(0, 14)}`;
      assert.deepEqual(
        [Author, CreationDate.slice(0, day.length), Custom?.get('Revision')],
        [author, day, String(revision)],
      );
      const { png, svg } = files[name];
      for (const text of [`Author\0\0\0\0\0${author}`, `Creation Time\0\0\0\0\0${date}`])
        assert.ok(png.includes(text), text);
      assert.ok(png.includes(`Revision\0\0\0\0\0${revision}`));
      const drawing = svg.toString();
      for (const text of [`>${author}<`, `>${date}<`, `<xmpMM:VersionID>${revision}<`])
        assert.ok(drawing.includes(text), text);
      return `${author}, ${date}, ${revision}`;
    });
    await check(`${name}: values in the document`, 'half of 50,000', () => {
      const values = valuesOf(document);
      assert.ok(values <= 25_000, `${values}: the limit of \`bounded\` must be looked at again`);
      return `${values}`;
    });
  }

  await check('the check of the lines sees a fault', '1 mm, or one letter', async () => {
    const { parts } = await readPdf(files.a4.pdf);
    const seen = (change) => {
      const { different, worst } = compare(references.a4, change);
      return different.length > 0 || Object.values(worst).some((value) => value >= 0.5);
    };
    // It starts its line.
    const at = parts.findIndex(({ text }) => /^Les .*’/.test(text));
    const but = (changes) => parts.map((part, i) => (i === at ? { ...part, ...changes(part) } : part));
    assert.ok(at >= 0 && !seen(but(() => ({}))));
    assert.ok(seen(but(({ text }) => ({ text: text.replace('’', 'ʼ') }))));
    assert.ok(seen(but(({ start, end }) => ({ start: start + 0.9, end: end + 0.9 }))));
    assert.ok(seen([...parts, { text: 'x', start: 10, end: 12, baseline: 290 }]));
    return 'seen';
  });

  const DPI = 300;
  const channelsOf = (colour) => [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16));
  /** The points that do not have their colour. */
  async function wrongColours(points, picture) {
    const questions = points.map(({ x, y, width = 0, height = 0 }) => [
      ...[x, y].map((value) => Math.floor((value * DPI) / 25.4)),
      ...[width, height].map((value) => Math.max(1, Math.round((value * DPI) / 25.4))),
    ]);
    const { answers } = await pixelsOf(picture, questions);
    return points.flatMap(({ name, colour, forbidden }, i) => {
      const has = (wanted) =>
        answers[i].some(
          (_, at, bytes) =>
            at % 4 === 0 &&
            channelsOf(wanted).every((value, channel) => Math.abs(bytes[at + channel] - value) <= 2),
        );
      if (has(colour) && !(forbidden && has(forbidden))) return [];
      return [`${name}: from ${answers[i].slice(0, 3)} instead of ${channelsOf(colour)}`];
    });
  }
  for (const [name, points, what] of [
    ['a4', coloursOf(references.a4), 'the bar, the curve, the ring, the figure, the shapes, the map'],
    ['maps', mapColoursOf(references.maps), 'the maps, what is under and over them'],
  ])
    for (const [label, picture] of [
      ['PNG', async () => files[name].png],
      ['PDF', () => drawPdf(files[name].pdf, DPI)],
    ])
      await check(`${name}: colours in the ${label}`, what, async () => {
        assert.deepEqual(await wrongColours(points, await picture()), []);
        return `${points.length} points`;
      });
  await check('the check of the colours sees a fault', 'every point, with another colour', async () => {
    let count = 0;
    for (const [name, points] of [
      ['a4', coloursOf(references.a4)],
      ['maps', mapColoursOf(references.maps)],
    ]) {
      const others = points.map((point) => ({ ...point, colour: '#123456' }));
      assert.equal((await wrongColours(others, files[name].png)).length, points.length);
      count += points.length;
    }
    return `${count} refused`;
  });

  /**
   * In a picture drawn by Ghostscript, at 1200 dpi. `margin`: millimetres around the format, in inks. `at`: the page,
   * from 0, and the only one of `document`.
   */
  async function checkCrosses(file, margin, document = references.maps, at = 0) {
    const dpi = 1200;
    // Without smoothing. In a file: Ghostscript goes back and forth in a PDF.
    const command = `cat > /tmp/maps.pdf && gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=png16m -r${dpi} \
      -dFirstPage=${at + 1} -dLastPage=${at + 1} -sOutputFile=- /tmp/maps.pdf; rm /tmp/maps.pdf`;
    const container = compose('ps', '--quiet', 'render');
    // Not `execFileSync`: other checks go on in the meantime.
    const drawing = promisify(execFile)('docker', ['exec', '-i', container, 'sh', '-c', command], {
      encoding: 'buffer',
      maxBuffer: 256 * MB,
    });
    drawing.child.stdin.end(file);
    const { stdout: picture } = await drawing;
    const pixels = (questions) => pixelsOf(picture, questions);
    let crosses = crossesOf(document).filter(({ forbidden }) => !forbidden);
    if (margin > 0) {
      crosses = crosses.map((cross) => ({ ...cross, x: cross.x + margin, y: cross.y + margin }));
      // Inks do not give the same colour back: the one in the middle of each cross, which must then have its shape.
      const middles = crosses.map(({ x, y }) => [...[x, y].map((mm) => Math.floor((mm * dpi) / 25.4)), 1, 1]);
      const { answers } = await pixels(middles);
      crosses = crosses.map((cross, i) => ({
        ...cross,
        colour: `#${Buffer.from(answers[i].slice(0, 3)).toString('hex')}`,
      }));
    }
    const worst = Math.max(...(await gapsOf(crosses, dpi, pixels)));
    assert.ok(worst <= 0.1, `${worst} mm`);
    // The measure sees a shift of 0.2 mm.
    const moved = crosses.map((cross) => ({ ...cross, x: cross.x + 0.2 }));
    const least = Math.min(...(await gapsOf(moved, dpi, pixels)));
    assert.ok(least > 0.1, `${least} mm for a shift of 0.2 mm`);
    return `${worst.toFixed(3)} mm at most for ${crosses.length} crosses; ${least.toFixed(3)} seen for 0.2`;
  }
  await check('maps: distance of the crosses, at 1200 dpi by Ghostscript', '0.1 mm', () =>
    checkCrosses(files.maps.pdf, 0),
  );
  await check('maps: the operators of each map', 'all there, in their order, and no picture', async () => {
    const page = await operatorsOf(files.maps.pdf);
    const counts = [];
    for (const { id, base64 } of references.maps.files) {
      const map = await operatorsOf(Buffer.from(base64, 'base64'));
      assert.ok(map.length > 10 && page.join('\n').includes(map.join('\n')), `${id} is not whole`);
      counts.push(map.length);
    }
    assert.deepEqual(
      page.filter((operator) => /^paint(?!FormXObject)/.test(operator)),
      [],
    );
    return `${counts.join(' and ')} of ${page.length}`;
  });

  await check('square: size and edges of the PNG', '2160 x 2160, only the background', async () => {
    const last = 2159;
    const edges = [
      [0, 0, 2160, 1],
      [0, last, 2160, 1],
      [0, 0, 1, 2160],
      [last, 0, 1, 2160],
    ];
    const { width, height, answers } = await pixelsOf(files.square.png, edges);
    assert.deepEqual([width, height], [2160, 2160]);
    const background = Number.parseInt(references.square.theme.colors.background.slice(1), 16);
    let others = 0;
    for (const bytes of answers)
      for (let i = 0; i < bytes.length; i += 4)
        if (((bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]) !== background) others++;
    assert.equal(others, 0, `${others} pixels of another colour`);
    return `${width} x ${height}, 0 pixel of another colour`;
  });

  await check('a4: the thinnest lines are drawn', 'more than 0.2 mm', async () => {
    const perMm = 300 / 25.4;
    const lines = references.a4.pages[0].blocks.filter(({ id }) => id.startsWith('thin'));
    const questions = lines.map(({ rect: { x, y, width, height } }) => {
      // Across the line, 13 pixels, at a third of its length: away from the other lines.
      const [cx, cy] = width > height ? [x + width / 3, y + height / 2] : [x + width / 2, y + height / 3];
      const [px, py] = [Math.floor(cx * perMm), Math.floor(cy * perMm)];
      return width > height ? [px, py - 6, 1, 13] : [px - 6, py, 13, 1];
    });
    const { answers } = await pixelsOf(files.a4.png, questions);
    // Black on white: the ink, in millimetres.
    const drawn = answers.map((bytes) => {
      let ink = 0;
      for (let i = 0; i < bytes.length; i += 4) ink += 1 - bytes[i] / 255;
      return ink / perMm;
    });
    const figures = lines
      .map(({ rect }, i) => `${Math.min(rect.width, rect.height)} -> ${drawn[i].toFixed(2)}`)
      .join(', ');
    assert.ok(lines.length > 0 && drawn.every((thickness) => thickness > 0.2), figures);
    return `${figures} mm`;
  });

  // For a printer: the bleed, then the band of the crop marks, around the format.
  const [BLEED, MARGIN] = [3, 10];
  const forPrinter = resolve(folder, 'printer');
  mkdirSync(forPrinter, { recursive: true });
  // printer.mjs writes there, as the user of the image.
  chmodSync(forPrinter, 0o777);
  // The same document for the three files: each one takes what it needs from it.
  const documents = Object.fromEntries(
    names.map((name) => [name, { ...withDrawings(references[name]), bleed: BLEED }]),
  );
  const sent = Object.fromEntries(names.map((name) => [name, JSON.stringify(documents[name])]));
  const three = Object.fromEntries(names.map((name) => [name, {}]));
  // From the corner of the format.
  const trimmed = ({ parts }) => ({
    parts: parts.map(({ text, start, end, baseline }) => ({
      ...{ text, start: start - MARGIN, end: end - MARGIN, baseline: baseline - MARGIN },
    })),
  });
  for (const name of names) {
    const document = documents[name];
    const { width, height, id } = FORMATS[document.pages[0].format];
    const limit = id.startsWith('a3') ? 60 : 15;
    // The map `turned` holds a cross in a layer that is off. That of `a4` holds nothing of the kind.
    const told = name === 'maps' ? 'hidden-content' : null;
    const rule = `its size; ${told ?? 'no warning'}; ${limit} s`;
    await check(`${name}: the PDF for a printer`, rule, async () => {
      const { file, warnings, seconds } = await exportOf(document, 'pdf-printer', 'fifth');
      writeFileSync(resolve(forPrinter, `${name}.pdf`), file);
      writeFileSync(resolve(forPrinter, `${name}-standard.pdf`), files[name].pdf);
      writeFileSync(resolve(forPrinter, `${name}.json`), JSON.stringify(document));
      const pdf = await readPdf(file);
      const size = `${pdf.pages} page, ${pdf.width.toFixed(2)} x ${pdf.height.toFixed(2)} mm`;
      assert.equal(pdf.pages, 1);
      for (const [seen, format] of [
        [pdf.width, width],
        [pdf.height, height],
      ])
        assert.ok(Math.abs(seen - format - 2 * MARGIN) < 0.05, size);
      three[name].printer = trimmed(pdf);
      // Our own drawings hold neither a gradient nor a transparency, and nothing became a picture.
      assert.equal(warnings, told);
      const pictures = (await operatorsOf(file)).filter((operator) =>
        /^(?:paint(?!FormXObject)|shadingFill)/.test(operator),
      );
      assert.deepEqual(pictures, []);
      assert.ok(seconds < limit, `${seconds} s`);
      return `${size}, ${seconds.toFixed(2)} s, ${Math.round(file.length / 1024)} KB`;
    });
  }
  await check('maps: distance of the crosses in the PDF for a printer', '0.1 mm', () =>
    checkCrosses(readFileSync(resolve(forPrinter, 'maps.pdf')), MARGIN),
  );
  // Then read by tags.mjs and by verapdf.mjs.
  const read = resolve(folder, 'accessible');
  mkdirSync(read, { recursive: true });
  /** What tags.mjs needs, too. */
  const writeAccessible = (name, file, document) => {
    writeFileSync(resolve(read, `${name}.pdf`), file);
    writeFileSync(resolve(read, `${name}.json`), JSON.stringify(document));
    copyFileSync(resolve(import.meta.dirname, `tags/${name}.tags.txt`), resolve(read, `${name}.tags.txt`));
  };
  // By the same program and the same profile as the renderer, but from the standard file.
  const inInks = async (pdf) => {
    const profile = '/app/packages/render/assets/ISOcoated_v2_bas.ICC';
    const options = [
      ...['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pdfwrite', '-dAutoRotatePages=/None'],
      ...['-sColorConversionStrategy=CMYK', '-sProcessColorModel=DeviceCMYK'],
      ...[`--permit-file-read=${profile}`, `-sOutputICCProfile=${profile}`, '-o', '-', '-'],
    ];
    const run = ['compose', '-f', composeFile, 'run', '--rm', '--no-deps', '-T', 'render', 'gs', ...options];
    // Not `execFileSync`: other checks go on in the meantime.
    const converting = promisify(execFile)('docker', run, { encoding: 'buffer', maxBuffer: 2 ** 28 });
    converting.child.stdin.end(pdf);
    return (await converting).stdout;
  };
  const comparePages = async (standard, accessible, printer, at) =>
    comparePictures({
      standard: await pictureOf(standard, 0, at),
      inked: await pictureOf(await inInks(standard), 0, at),
      accessible: await pictureOf(accessible, 0, at),
      printer: await pictureOf(printer, MARGIN, at),
    });
  await check('report: the three files, page by page', 'as the document, map within 0.1 mm', async () => {
    const document = { ...withDrawings(report), bleed: BLEED };
    const made = {};
    for (const output of ['pdf', 'pdf-accessible', 'pdf-printer'])
      made[output] = await exportOf(document, output, 'ninth');
    const [standard, forReaders, printer] = Object.values(made).map(({ file }) => file);
    writeFileSync(resolve(folder, 'report.pdf'), standard);
    writeAccessible('report', forReaders, document);
    writeFileSync(resolve(forPrinter, 'report.pdf'), printer);
    writeFileSync(resolve(forPrinter, 'report-standard.pdf'), standard);
    writeFileSync(resolve(forPrinter, 'report.json'), JSON.stringify(document));
    assert.equal(made['pdf-printer'].warnings, null);
    const all = [];
    for (const at of document.pages.keys()) {
      const page = onlyPage(document, at);
      const files = {
        standard: await readPdf(standard, at),
        accessible: await readPdf(forReaders, at),
        printer: await readPdf(printer, at),
      };
      const maps = page.pages[0].blocks.filter(isMap);
      for (const { pages, labels } of Object.values(files)) {
        assert.equal(pages, document.pages.length);
        // One for each map, and on no other page.
        assert.equal(labels.length, maps.length, `page ${at + 1}`);
      }
      const { lines, gaps } = crossCheck(page, { ...files, printer: trimmed(files.printer) });
      await comparePages(standard, forReaders, printer, at);
      all.push(`page ${at + 1}: ${lines} lines, ${Math.max(...Object.values(gaps)).toFixed(3)} mm`);
    }
    for (const [file, margin] of [
      [standard, 0],
      [forReaders, 0],
      [printer, MARGIN],
    ])
      all.push(await checkCrosses(file, margin, onlyPage(document, 1), 1));
    const seconds = Object.values(made).map((one) => one.seconds.toFixed(1));
    return `${all.join('; ')}; ${seconds.join(' + ')} s`;
  });
  await check('guide: the file to give, and the one for screen readers', 'four pages', async () => {
    const { file } = await exportOf(guide, 'pdf', 'ninth');
    writeFileSync(resolve(folder, 'guide.pdf'), file);
    const forReaders = await exportOf(guide, 'pdf-accessible', 'ninth');
    writeAccessible('guide', forReaders.file, guide);
    for (const one of [file, forReaders.file]) assert.equal((await readPdf(one, 0)).pages, 4);
    return `${(file.length / 1024).toFixed(0)} KB`;
  });
  await check('report: the PNG of page 2', '2480 x 3508, its map', async () => {
    const { file } = await exportOf(onlyPage(report, 1), 'png', 'ninth');
    writeFileSync(resolve(folder, 'report-page-2.png'), file);
    const { width, height } = await pixelsOf(file, []);
    assert.deepEqual([width, height], [2480, 3508]);
    const crosses = crossesOf(onlyPage(report, 1)).map(({ x, y, ...cross }) => ({
      ...{ ...cross, x: x - 0.2, y: y - 0.2, width: 0.4, height: 0.4 },
    }));
    assert.deepEqual(await wrongColours(crosses, file), []);
    // The two others would be missing without a word.
    await assert.rejects(exportOf(report, 'png', 'ninth'), { message: /^HTTP 400/ });
    return `${width} x ${height}, ${crosses.length} crosses`;
  });
  // Where the real engine and the sources of the renderer are.
  await check('the inks, the boxes and the marks, by printer.mjs', 'all its checks', () => {
    const program = ['node', '/app/scripts/pdf-checks/printer.mjs', '/files', ...names, 'report'];
    const volumes = [`${import.meta.dirname}:/app/scripts/pdf-checks:ro`, `${forPrinter}:/files`];
    const options = volumes.flatMap((volume) => ['--volume', volume]);
    try {
      const said = compose('run', '--rm', '--no-deps', '-T', ...options, 'render', ...program);
      console.log(said);
      return `${said.match(/^ok/gm).length} checks`;
    } catch (error) {
      console.log(error.stdout, error.stderr);
      throw new Error(error.stdout?.match(/^not ok.*/gm)?.join('; ') || error.message);
    }
  });

  writeFileSync(resolve(read, 'raw.pdf'), raw);
  const accessible = {};
  for (const name of names)
    await check(
      `${name}: the accessible PDF`,
      'vectors only; the standard one is the same with and without drawings',
      async () => {
        const document = documents[name];
        const { file } = await exportOf(document, 'pdf-accessible', 'fourth');
        accessible[name] = file;
        writeAccessible(name, file, document);
        const operators = await operatorsOf(file);
        assert.deepEqual(
          operators.filter((operator) => /^paint(?!FormXObject)/.test(operator)),
          [],
        );
        const standard = await exportOf(document, 'pdf', 'fourth');
        assert.ok(
          standard.file.equals(files[name].pdf),
          'the drawings or the bleed changed the standard PDF',
        );
        three[name].accessible = await readPdf(file);
        three[name].standard = await readPdf(standard.file);
        return `${operators.length} operators, ${Math.round(file.length / 1024)} KB`;
      },
    );
  for (const name of names)
    await check(
      `${name}: the same page in the three files`,
      'texts < 0.5 mm from the document, 0.1 mm from the standard; same drawing',
      async () => {
        assert.deepEqual(Object.keys(three[name]).sort(), ['accessible', 'printer', 'standard']);
        assert.equal(JSON.stringify(documents[name]), sent[name], 'not the same document');
        const { lines, gaps } = crossCheck(documents[name], three[name]);
        const printer = readFileSync(resolve(forPrinter, `${name}.pdf`));
        await comparePages(files[name].pdf, accessible[name], printer);
        const figures = Object.entries(gaps).map(([file, gap]) => `${file} ${gap.toFixed(3)} mm`);
        return `${lines} lines, ${figures.join(', ')} at most`;
      },
    );
  // Two at a time, as the renderer accepts.
  const pages = varied.entries();
  const crossPages = async (who) => {
    for (const [i, page] of pages) {
      const document = { ...withDrawings(page), bleed: BLEED };
      const { format, blocks } = document.pages[0];
      await check(
        `varied-${i}, ${format}: the three files`,
        'made, without a warning; same lines, same drawing',
        async () => {
          const before = JSON.stringify(document);
          writeFileSync(resolve(read, `varied-${i}.json`), before);
          const made = {};
          for (const output of ['pdf', 'pdf-accessible', 'pdf-printer'])
            made[output] = await exportOf(document, output, who);
          assert.equal(JSON.stringify(document), before);
          writeFileSync(resolve(folder, `varied-${i}.pdf`), made.pdf.file);
          writeFileSync(resolve(read, `varied-${i}.pdf`), made['pdf-accessible'].file);
          writeFileSync(resolve(forPrinter, `varied-${i}.pdf`), made['pdf-printer'].file);
          assert.equal(made['pdf-printer'].warnings, null);
          const [standard, accessible, printer] = await Promise.all(
            Object.values(made).map(({ file }) => readPdf(file)),
          );
          const { lines, gaps } = crossCheck(document, {
            ...{ standard, accessible },
            printer: trimmed(printer),
          });
          const seconds = Object.values(made).map((one) => one.seconds.toFixed(1));
          const figures = Object.entries(gaps).map(([file, gap]) => `${file} ${gap.toFixed(3)} mm`);
          await comparePages(made.pdf.file, made['pdf-accessible'].file, made['pdf-printer'].file);
          return `${blocks.length} blocks, ${lines} lines, ${figures.join(', ')}; ${seconds.join(' + ')} s`;
        },
      );
    }
  };
  await Promise.all([
    ...['seventh', 'eighth'].map(crossPages),
    // Long: at the same time.
    check('maps: distance of the crosses in the accessible PDF', '0.1 mm', () =>
      checkCrosses(accessible.maps, 0),
    ),
  ]);
  await check('maps: colours in the accessible PDF', 'the maps, what is under and over them', async () => {
    const points = mapColoursOf(references.maps);
    assert.deepEqual(await wrongColours(points, await drawPdf(accessible.maps, DPI)), []);
    return `${points.length} points`;
  });
  await check('a map whose drawing is damaged', '422, and its block', async () => {
    const document = withDrawings(references.a4, () => '<svg');
    await assert.rejects(exportOf(document, 'pdf-accessible', 'fourth'), {
      message: `HTTP 422: ${JSON.stringify({ error: 'map-refused', block: 'map' })}`,
    });
    return 'named: map';
  });

  for (const [name, limit] of [
    ['a4', 15],
    ['a3', 60],
    ['maps', 15],
  ])
    await check(`${name}: duration of a PDF, median of 5`, `${limit} s`, async () => {
      const durations = [];
      for (let i = 0; i < 5; i++) durations.push((await exportOf(references[name], 'pdf', 'third')).seconds);
      const median = durations.sort((a, b) => a - b)[2];
      assert.ok(median < limit, `${median} s`);
      return `${median.toFixed(2)} s`;
    });

  // Since the start of the container. As the kernel counts for the limit: files read are in it too.
  const peakOf = (service) => {
    assert.match(cgroup(service, 'memory.events'), /^oom_kill 0$/m);
    assert.equal(restarts(service), 0);
    return Number(cgroup(service, 'memory.peak')) / MB;
  };
  await check('memory of the renderer, two A3 at once', '1536 MB', async () => {
    await twoAtOnce(references.a3, 'png');
    const peak = peakOf('render');
    assert.ok(peak < 1536, `${Math.round(peak)} MB`);
    return `${Math.round(peak)} MB`;
  });
  // Asked from inside: the renderer is not reachable from here.
  const composing = async (request = composition) => {
    const script = `const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      const start = performance.now();
      const headers = { 'content-type': 'application/json' };
      const body = Buffer.concat(chunks);
      const ask = () => fetch('http://127.0.0.1:21001/compose', { method: 'POST', headers, body });
      let response = await ask();
      // One at a time: asked again, as a job does.
      for (; response.status === 503; response = await ask()) {
        await response.body.cancel();
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const { problems, thumbnail } = await response.json();
      const seconds = (performance.now() - start) / 1000;
      console.log(JSON.stringify({ status: response.status, seconds, problems, size: thumbnail?.length }));`;
    const file = resolve(import.meta.dirname, '../../deploy/compose.yaml');
    const node = ['node', '--input-type=module', '-e', script];
    const running = promisify(execFile)('docker', ['compose', '-f', file, 'exec', '-T', 'render', ...node]);
    running.child.stdin.end(JSON.stringify(request));
    const answer = JSON.parse((await running).stdout);
    assert.deepEqual([answer.status, answer.problems], [200, []]);
    assert.ok(answer.size > 0);
    return answer.seconds;
  };
  await check('a page composed without the editor, median of 5', '< 20 s', async () => {
    const times = [];
    for (let i = 0; i < 5; i++) times.push(await composing());
    return `${times.sort((a, b) => a - b)[2].toFixed(2)} s`;
  });
  await check('memory of the renderer, two compositions and an A3 at once', '1536 MB', async () => {
    await Promise.all([composing(), composing(), exportOf(references.a3, 'png', 'ninth')]);
    const peak = peakOf('render');
    assert.ok(peak < 1536, `${Math.round(peak)} MB`);
    return `${Math.round(peak)} MB`;
  });
  await check(
    'memory of the renderer, two pages with 8 MB of contours at once',
    '1536 MB, 20 s',
    async () => {
      const request = fourContours();
      const seconds = Math.max(...(await Promise.all([composing(request), composing(request)])));
      const peak = peakOf('render');
      const figures = `${Math.round(peak)} MB, ${seconds.toFixed(1)} s`;
      assert.ok(peak < 1536, figures);
      return figures;
    },
  );
  // Ghostscript has no limit of its own.
  const printing = async (document, warnings) => {
    const answers = await twoAtOnce({ ...document, bleed: BLEED }, 'pdf-printer', ['fifth', 'sixth']);
    assert.deepEqual(
      answers.map((answer) => answer.warnings),
      [warnings, warnings],
    );
    const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
    const seconds = Math.max(...answers.map((answer) => answer.seconds));
    const figures = `service ${server} MB, renderer ${render} MB, ${seconds.toFixed(1)} s`;
    assert.ok(server < 300 && render < 1536 && seconds < 60, figures);
    return figures;
  };
  const PRINTER_LIMITS = '300 and 1536 MB, 60 s';
  await check('memory, two A3 for a printer at once', PRINTER_LIMITS, () => printing(references.a3, null));
  await check('memory, two A3 for a printer with gradients at once', PRINTER_LIMITS, async () =>
    printing(await withMaps(heavy, ({ rect }) => gradientMap(rect)), 'gradient-rasterized'),
  );
  // Before the maps laid over the page, which weigh more: the peaks only rise.
  for (const [label, document] of [
    ['two A3', references.a3],
    ...[1, 2, 4].map((size) => [
      `two A3 with ${size} MB of drawings`,
      // The rest of each file is small.
      withDrawings(heavy, ({ rect }) => heavySvg(rect, (size * MB) / 2 - 5000)),
    ]),
  ])
    await check(`memory, ${label}, accessible, at once`, '300 and 1536 MB, 60 s', async () => {
      const answers = await twoAtOnce(document, 'pdf-accessible');
      const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
      const seconds = Math.max(...answers.map((answer) => answer.seconds));
      const figures = `service ${server} MB, renderer ${render} MB, ${seconds.toFixed(1)} s`;
      assert.ok(server < 300 && render < 1536 && seconds < 60, figures);
      return figures;
    });
  await check('drawings too heavy for the accessible PDF, 4.1 MB', '422, and the block', async () => {
    const document = withDrawings(heavy, ({ rect }) => heavySvg(rect, 2.05 * MB));
    await assert.rejects(exportOf(document, 'pdf-accessible', 'fourth'), {
      message: /^HTTP 422: {"error":"map-refused","block":"/,
    });
    return 'refused';
  });
  await check('memory of the service, two bodies of 40 MB at once', '300 MB, no restart', async () => {
    const before = Math.round(peakOf('server'));
    const document = {
      ...references.a4,
      files: [
        ...references.a4.files,
        { id: 'large', type: 'application/pdf', base64: 'A'.repeat(4 * Math.floor(9.9 * MB)) },
      ],
    };
    await twoAtOnce(document, 'pdf');
    const peak = peakOf('server');
    assert.ok(peak < 300, `${Math.round(peak)} MB`);
    return `${Math.round(peak)} MB (${before} before), renderer ${Math.round(peakOf('render'))} MB`;
  });

  await check(
    'memory of the service, two exports, three images of 8 MB, then 20 to read',
    '300 MB',
    async () => {
      const chunk = (name, data) => {
        const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
        const body = Buffer.concat([Buffer.from(name), data]);
        length.writeUInt32BE(data.length);
        sum.writeUInt32BE(crc32(body));
        return Buffer.concat([length, body, sum]);
      };
      // One pixel, then noise that the service does not decode. Another image for each person.
      const imageOf = () =>
        Buffer.concat([
          Buffer.from('89504e470d0a1a0a', 'hex'),
          chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')),
          chunk('IDAT', randomBytes(8 * MB - 57)),
          chunk('IEND', Buffer.alloc(0)),
        ]);
      const people = ['first', 'second', 'third'];
      const files = [{ id: 'large', type: 'image/svg+xml', base64: 'A'.repeat(4 * Math.floor(9.9 * MB)) }];
      const [page] = references.a4.pages;
      const blocks = page.blocks.map((block) =>
        block.id === 'map'
          ? { ...block, content: { ...block.content, files: { pdf: null, svg: 'large' } } }
          : block,
      );
      const document = { ...references.a4, pages: [{ ...page, blocks }], files };
      // Three times each: what one leaves in memory meets the next.
      const own = {};
      const send = async (who) => {
        for (let i = 0; i < 3; i++) {
          const image = imageOf();
          own[who] = { image, id: JSON.parse((await post(who, '/assets', image, 'image/png')).file).id };
        }
      };
      await Promise.all([twoAtOnce(document, 'svg'), ...people.map(send)]);
      const sent = Math.round(peakOf('server'));
      const { id, image } = own.first;
      const read = async () => {
        const headers = { 'x-esri-authorization': 'Bearer first' };
        const response = await fetch(`${origin}/api/assets/${id}`, { headers });
        assert.ok(image.equals(Buffer.from(await response.arrayBuffer())), `HTTP ${response.status}`);
      };
      await Promise.all([twoAtOnce(document, 'svg'), ...Array.from({ length: 20 }, read)]);
      const peak = peakOf('server');
      const figures = `${sent} MB to send, ${Math.round(peak)} MB to read`;
      assert.ok(peak < 300, figures);
      return figures;
    },
  );

  // What comes back is as large as what was sent.
  await check('memory of the service, two SVG of 40 MB at once', '300 MB, no restart', async () => {
    const files = [{ id: 'large', type: 'image/svg+xml', base64: 'A'.repeat(4 * Math.floor(9.9 * MB)) }];
    const [page] = references.a4.pages;
    const blocks = page.blocks.map((block) =>
      block.id === 'map'
        ? { ...block, content: { ...block.content, files: { pdf: null, svg: 'large' } } }
        : block,
    );
    const answers = await twoAtOnce({ ...references.a4, pages: [{ ...page, blocks }], files }, 'svg');
    const sizes = answers.map(({ file }) => Math.round(file.length / MB));
    assert.ok(
      sizes.every((size) => size >= 39),
      `${sizes} MB received`,
    );
    const peak = peakOf('server');
    assert.ok(peak < 300, `${Math.round(peak)} MB`);
    return `${Math.round(peak)} MB, renderer ${Math.round(peakOf('render'))} MB, ${sizes.join(' and ')} MB received`;
  });

  await check('a damaged map', '422, and its block', async () => {
    const { files } = references.maps;
    const [good, bad] = files;
    const damaged = { ...bad, base64: Buffer.from('%PDF-1.7 nothing').toString('base64') };
    for (const output of ['pdf', 'png'])
      await assert.rejects(exportOf({ ...references.maps, files: [good, damaged] }, output, 'third'), {
        message: `HTTP 422: ${JSON.stringify({ error: 'map-refused', block: bad.id })}`,
      });
    return `named: ${bad.id}`;
  });

  // Two maps in an A3 page: files that fill the 40 MB of a body, then small ones that unpack to 120 MB each.
  for (const [label, points, noise] of [
    ['40 MB of maps', 5e6, true],
    ['maps that unpack to 240 MB', 40e6, false],
  ])
    for (const output of ['pdf', 'png'])
      await check(`memory, two A3 ${output} with ${label} at once`, '300 and 1536 MB, 60 s', async () => {
        const document = await withMaps(heavy, ({ rect }) => heavyMap(rect, points, noise));
        const answers = await twoAtOnce(document, output);
        const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
        const seconds = Math.max(...answers.map((answer) => answer.seconds));
        const sizes = answers.map(({ file }) => Math.round(file.length / MB));
        const figures = `service ${server} MB, renderer ${render} MB, ${seconds.toFixed(1)} s, files of ${sizes[0]} MB`;
        assert.ok(server < 300 && render < 1536 && seconds < 60, figures);
        // The maps are in the files.
        if (noise && output === 'pdf') assert.ok(Math.min(...sizes) >= 28, figures);
        return figures;
      });

  for (const [label, points, noise] of [
    ['40 MB of maps', 5e6, true],
    ['maps that unpack to 240 MB', 40e6, false],
  ])
    await check(`memory, two A3 for a printer with ${label} at once`, PRINTER_LIMITS, async () =>
      printing(await withMaps(heavy, ({ rect }) => heavyMap(rect, points, noise)), null),
    );
  // What the page to export allows at most: four maps as large as an A3, each a picture of 300 dpi that weighs 6 MB.
  const four = await withMaps(fourMaps(heavy), ({ rect }) => heavyMap(rect, 4961 * 3508, 2.07e6));
  for (const output of ['pdf', 'png'])
    await check(
      `memory, two A3 ${output} with four maps of 6 MB at once`,
      '300 and 1536 MB, 60 s',
      async () => {
        const answers = await twoAtOnce(four, output);
        const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
        const seconds = Math.max(...answers.map((answer) => answer.seconds));
        const figures = `service ${server} MB, renderer ${render} MB, ${seconds.toFixed(1)} s`;
        assert.ok(server < 300 && render < 1536 && seconds < 60, figures);
        return figures;
      },
    );
  await check('memory, two A3 for a printer with four maps of 6 MB at once', PRINTER_LIMITS, () =>
    printing(four, null),
  );
  // Four pages of A4, each with its quarter of the 40 MB of a body.
  const quarters = await withMaps(
    {
      ...references.a4,
      pages: Array.from({ length: 4 }, (_, i) => ({
        ...references.a4.pages[0],
        title: `Page ${i + 1}`,
        blocks: references.a4.pages[0].blocks.map((block) => ({
          ...block,
          id: block.id === 'map' ? `many-${i}` : `${block.id}-${i}`,
        })),
      })),
    },
    ({ rect }) => heavyMap(rect, 2.5e6, true),
  );
  for (const output of ['pdf', 'pdf-printer'])
    await check(
      `memory, two ${output} of 4 pages of A4 with 40 MB of maps at once`,
      PRINTER_LIMITS,
      async () => {
        const answers = await twoAtOnce({ ...quarters, bleed: BLEED }, output, ['ninth', 'tenth']);
        const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
        const seconds = Math.max(...answers.map((answer) => answer.seconds));
        const { pages } = await readPdf(answers[0].file);
        const figures = `service ${server} MB, renderer ${render} MB, ${seconds.toFixed(1)} s, ${pages} pages`;
        assert.ok(server < 300 && render < 1536 && seconds < 60 && pages === 4, figures);
        return figures;
      },
    );
  // A joining takes the place of an export: there is never more than one beside it.
  await check(
    'memory, the heaviest files joined beside an A3 for a printer with 40 MB of maps',
    '1336 MB: 200 MB are left, no restart',
    async () => {
      const parts = await heaviestParts(Object.values(accessible));
      const document = await withMaps(heavy, ({ rect }) => heavyMap(rect, 5e6, true));
      const exec = ['docker', 'compose', '-f', composeFile, 'exec', '-T', 'render'];
      const printed = exportOf({ ...document, bleed: BLEED }, 'pdf-printer', 'seventh');
      const { result, sizes } = await joinDuring(exec, parts, printed);
      const peak = Math.round(peakOf('render'));
      const weight = Math.round(Math.min(...sizes) / MB);
      const figures = `renderer ${peak} MB, ${sizes.length} times ${weight} MB, export in ${result.seconds.toFixed(1)} s`;
      assert.ok(peak < 1336 && weight >= 70, figures);
      return figures;
    },
  );
  // Drawn by Ghostscript for longer than a page of this size may take.
  await check('maps too long to draw, two A4 png at once', '422, 300 and 1536 MB', async () => {
    const document = await manyMaps(references.a4);
    const answers = await Promise.allSettled(
      ['first', 'second'].map((who) => exportOf(document, 'png', who)),
    );
    assert.deepEqual(
      answers.map(({ reason }) => reason?.message),
      Array(2).fill(`HTTP 422: ${JSON.stringify({ error: 'map-refused' })}`),
    );
    const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
    const figures = `service ${server} MB, renderer ${render} MB`;
    assert.ok(server < 300 && render < 1536, figures);
    // Chromium is not to blame: the renderer still says that it is well.
    const health = `fetch('http://127.0.0.1:21001/health').then(({ status }) => console.log(status))`;
    assert.equal(inside('render', 'node', '-e', health).trim(), '200');
    return `${figures}, renderer healthy`;
  });

  await check('inventory of the licences in both images', 'the same, with Ghostscript', () => {
    const [server, render] = ['server', 'render'].map((service) =>
      inside(service, 'cat', '/usr/share/doc/mapstudio/licenses.txt'),
    );
    assert.equal(server, render);
    for (const name of ['fastify', 'ghostscript', 'pdf-lib', 'react'])
      assert.match(server, new RegExp(`^${name} \\d`, 'm'));
    return `${server.split('\n').length} lines`;
  });
} finally {
  await browser.close();
  portal.close();
}
writeFileSync(
  resolve(folder, 'summary.md'),
  [['Check', 'Limit', 'Figures', 'Result'], ['---', '---', '---', '---'], ...table]
    .map((cells) => `| ${cells.map((cell) => cell.replace(/[|\n]/g, ' ')).join(' | ')} |\n`)
    .join(''),
);
process.exitCode = failed ? 1 : 0;
