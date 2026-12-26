import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { create } from 'fontkit';
import { readGlyphs } from '../../../scripts/glyphs/encode.mjs';
import { glyphFiles, run } from '../../../scripts/glyphs.mjs';

// A font of the application: that of the maps is not in the repository. Its .woff has no hinting, like that one.
const path = '@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff';
const bytes = readFileSync(createRequire(import.meta.url).resolve(path));
const font = create(bytes);
const pixels = (units) => (units * 24) / font.unitsPerEm;
// Of the format, whatever the encoder says.
const BORDER = 3;
const ascender = Math.floor(pixels(font.ascent));

// As the script starts it.
test.use({ launchOptions: { args: ['--font-render-hinting=none'] } });

test('draws the glyphs of a font as it does itself', async ({ page }) => {
  const { files, missing } = await glyphFiles(page, bytes, 'Source Sans 3 Regular');
  const read = new Map([...files].map(([range, file]) => [range, readGlyphs(file)]));

  await test.step('a file for each range, with the characters of the font only', async () => {
    expect([...files.keys()]).toEqual([
      ...['0-255', '256-511', '512-767', '768-1023', '1024-1279', '7680-7935', '7936-8191', '8192-8447'],
    ]);
    for (const [range, { name, range: written, glyphs }] of read) {
      const [start, end] = range.split('-').map(Number);
      const expected = font.characterSet.filter((code) => code >= start && code <= end);
      expect([name, written]).toEqual(['Source Sans 3 Regular', range]);
      expect(glyphs.map(({ id }) => id)).toEqual(expected);
      expect(missing.get(range)).toBe(256 - expected.length);
    }
  });

  const glyphOf = (character) => {
    const code = character.codePointAt(0);
    const start = code - (code % 256);
    return read.get(`${start}-${start + 255}`).glyphs.find(({ id }) => id === code);
  };
  for (const character of 'Aéœ€') {
    await test.step(`the measures of ${character}`, async () => {
      const { advanceWidth, bbox } = font.glyphForCodePoint(character.codePointAt(0));
      const glyph = glyphOf(character);
      const near = (value, units) => expect(Math.abs(value - pixels(units))).toBeLessThanOrEqual(1);
      near(glyph.advance, advanceWidth);
      near(glyph.left, bbox.minX);
      near(glyph.width, bbox.maxX - bbox.minX);
      near(glyph.height, bbox.maxY - bbox.minY);
      near(glyph.top + ascender, bbox.maxY);
      expect(glyph.bitmap).toHaveLength((glyph.width + 2 * BORDER) * (glyph.height + 2 * BORDER));
    });
  }

  await test.step('a space has a width and no drawing', async () => {
    const { advance, bitmap } = glyphOf(' ');
    expect(advance).toBeGreaterThan(0);
    expect(bitmap).toHaveLength(0);
  });

  // As a map draws it: enlarged between its pixels, then cut at the edge.
  await test.step('the field of O covers the drawing of Chromium', async () => {
    const { bitmap, width, height, left, top } = glyphOf('O');
    const covered = await page.evaluate(
      async ({ bitmap, columns, rows, x, y, file }) => {
        const zoom = 8;
        // Three quarters of 255: the cutoff of the format is a quarter.
        const edge = 191.25;
        const face = new FontFace('expected', Uint8Array.fromBase64(file));
        document.fonts.add(await face.load());
        const canvas = new OffscreenCanvas(columns * zoom, rows * zoom).getContext('2d');
        canvas.font = `${24 * zoom}px expected`;
        canvas.fillText('O', x * zoom, y * zoom);
        const drawn = canvas.getImageData(0, 0, columns * zoom, rows * zoom).data;
        const at = (column, row) =>
          bitmap[Math.min(Math.max(row, 0), rows - 1) * columns + Math.min(Math.max(column, 0), columns - 1)];
        let [both, field, drawing] = [0, 0, 0];
        for (let i = 0; i < drawn.length / 4; i++) {
          const u = ((i % (columns * zoom)) + 0.5) / zoom - 0.5;
          const v = (Math.floor(i / (columns * zoom)) + 0.5) / zoom - 0.5;
          const [column, row] = [Math.floor(u), Math.floor(v)];
          const mix = (r) => at(column, r) * (1 - u + column) + at(column + 1, r) * (u - column);
          const inside = mix(row) * (1 - v + row) + mix(row + 1) * (v - row) >= edge;
          const ink = drawn[4 * i + 3] >= 128;
          if (inside && ink) both++;
          if (inside) field++;
          if (ink) drawing++;
        }
        return { drawing: both / drawing, field: both / field };
      },
      {
        ...{ bitmap: [...bitmap], columns: width + 2 * BORDER, rows: height + 2 * BORDER },
        ...{ x: BORDER - left, y: BORDER + top + ascender },
        file: bytes.toString('base64'),
      },
    );
    // Neither thinner nor thicker than the drawing.
    expect(covered.drawing).toBeGreaterThan(0.98);
    expect(covered.field).toBeGreaterThan(0.98);
  });

  await test.step('the same bytes again', async () => {
    const again = await glyphFiles(page, bytes, 'Source Sans 3 Regular');
    for (const [range, file] of files) expect(Buffer.compare(file, again.files.get(range))).toBe(0);
  });
});

test('writes the files from the command line, with exact widths and the licence', async ({
  browserName,
}, info) => {
  expect(browserName).toBe('chromium');
  const [licence, out] = [info.outputPath('OFL.txt'), info.outputPath('glyphs')];
  writeFileSync(licence, 'The licence.\n');
  const file = info.outputPath('font.woff');
  writeFileSync(file, bytes);
  const sha256 = (content) => createHash('sha256').update(content).digest('hex');
  const pinned = {
    fonts: { 'source-sans': { title: 'Source Sans 3 Regular', url: 'here', sha256: sha256(bytes) } },
    license: { url: 'here', sha256: sha256('The licence.\n') },
  };
  await run(['--font', file, '--license', licence, '--name', 'source-sans', '--out', out], pinned);

  expect(readdirSync(out).sort()).toEqual(['LICENSE', 'source-sans']);
  expect(readFileSync(`${out}/LICENSE`, 'utf8')).toBe('The licence.\n');
  expect(readdirSync(`${out}/source-sans`)).toHaveLength(8);
  // The nearest pixel. Chromium started without its option hints the font and changes ten of them.
  const { glyphs } = readGlyphs(readFileSync(`${out}/source-sans/0-255.pbf`));
  const visible = glyphs.filter(({ bitmap }) => bitmap.length > 0);
  expect(visible.length).toBeGreaterThan(180);
  expect(visible.map(({ id, advance }) => [id, advance])).toEqual(
    visible.map(({ id }) => [id, Math.round(pixels(font.glyphForCodePoint(id).advanceWidth))]),
  );
});
