// Writes the glyph files of the labels of maps, <out>/<name>/<first>-<last>.pbf, from a font. See glyphs/README.md.
// Usage: node scripts/glyphs.mjs --font <file> --name noto-sans-regular --out <folder>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { create } from 'fontkit';
import { encodeGlyphs } from './glyphs/encode.mjs';

// Pixels of an em: the size of every public glyph file.
const SIZE = 24;
// Latin, Greek, Cyrillic, then the punctuation and the currencies.
const RANGES = [0, 256, 512, 768, 1024, 7680, 7936, 8192];

const release = 'https://raw.githubusercontent.com/notofonts/notofonts.github.io';
// Tag noto-monthly-release-2026.12.01. Noto Sans 2.015, licence OFL-1.1 (fonts/LICENSE of the same commit).
const folder = `${release}/7a35fe3411ec512a8a0ed9f9e7ace74a24ea3444/fonts/NotoSans/unhinted/ttf`;
const FONTS = {
  'noto-sans-regular': {
    title: 'Noto Sans Regular',
    url: `${folder}/NotoSans-Regular.ttf`,
    sha256: 'f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8',
  },
  'noto-sans-bold': {
    title: 'Noto Sans Bold',
    url: `${folder}/NotoSans-Bold.ttf`,
    sha256: '87cb2d84472a7d66da659ee47b6cdb9552326e8c128245231f191b6ac72529d9',
  },
};

// Runs in the page.
async function draw({ module, size, codes }) {
  const { BORDER, SCALE, fieldOf } = await import(module);
  const em = size * SCALE;
  // Wider and higher than any glyph of these ranges: checked below.
  const [columns, rows, x, y] = [4 * em, 3 * em, em, 2 * em];
  // In memory, never on a graphics card.
  const context = new OffscreenCanvas(columns, rows).getContext('2d', { willReadFrequently: true });
  context.font = `${em}px glyphs`;
  return codes.map((id) => {
    const character = String.fromCodePoint(id);
    const advance = Math.round(context.measureText(character).width / SCALE);
    context.clearRect(0, 0, columns, rows);
    context.fillText(character, x, y);
    const { data } = context.getImageData(0, 0, columns, rows);
    let [west, north, east, south] = [columns, rows, 0, 0];
    for (let i = 0; i < columns * rows; i++) {
      if (data[4 * i + 3] < 128) continue;
      const [column, row] = [i % columns, Math.floor(i / columns)];
      [west, east] = [Math.min(west, column), Math.max(east, column + 1)];
      [north, south] = [Math.min(north, row), Math.max(south, row + 1)];
    }
    if (east === 0) return { id, bitmap: '', width: 0, height: 0, left: 0, rise: 0, advance };
    if (west === 0 || north === 0 || east === columns || south === rows)
      throw new Error(`U+${id.toString(16)} is larger than the canvas`);
    // The nearest whole pixels, as in the public files: the border holds what goes past them. At least one.
    const left = Math.round((west - x) / SCALE);
    const rise = Math.round((y - north) / SCALE);
    const width = Math.max(1, Math.round((east - x) / SCALE) - left);
    const height = Math.max(1, rise - Math.round((y - south) / SCALE));
    const [wide, high] = [width + 2 * BORDER, height + 2 * BORDER];
    const ink = new Uint8Array(wide * high * SCALE * SCALE);
    const [startX, startY] = [x + (left - BORDER) * SCALE, y - (rise + BORDER) * SCALE];
    for (let row = north; row < south; row++)
      for (let column = west; column < east; column++)
        if (data[4 * (row * columns + column) + 3] >= 128)
          ink[(row - startY) * wide * SCALE + column - startX] = 1;
    return { id, bitmap: fieldOf(ink, wide, high).toBase64(), width, height, left, rise, advance };
  });
}

/** The files of a font by range, and the number of codes of each range that the font does not have. */
export async function glyphFiles(page, bytes, title) {
  const font = create(bytes);
  // `top` is counted from there. Rounded down, as in the public files.
  const ascender = Math.floor((font.ascent * SIZE) / font.unitsPerEm);
  const source = readFileSync(join(import.meta.dirname, 'glyphs/encode.mjs')).toString('base64');
  await page.evaluate(async (file) => {
    const face = new FontFace('glyphs', Uint8Array.fromBase64(file));
    document.fonts.add(await face.load());
  }, bytes.toString('base64'));

  const [files, missing] = [new Map(), new Map()];
  for (const start of RANGES) {
    const range = `${start}-${start + 255}`;
    // Chromium would draw the others with another font.
    const codes = font.characterSet.filter((code) => code >= start && code < start + 256);
    const drawn = await page.evaluate(draw, {
      ...{ module: `data:text/javascript;base64,${source}`, size: SIZE, codes },
    });
    const glyphs = drawn.map(({ bitmap, rise, ...glyph }) => ({
      ...glyph,
      ...{ bitmap: Buffer.from(bitmap, 'base64'), top: rise - ascender },
    }));
    files.set(range, encodeGlyphs(title, range, glyphs));
    missing.set(range, 256 - codes.length);
  }
  return { files, missing };
}

if (import.meta.main) {
  const text = { type: 'string' };
  const { font: path, name, out } = parseArgs({ options: { font: text, name: text, out: text } }).values;
  if (!path || !name || !out) throw new Error('Usage: glyphs.mjs --font <file> --name <name> --out <folder>');
  if (!Object.hasOwn(FONTS, name)) throw new Error(`Unknown name. Known: ${Object.keys(FONTS).join(', ')}`);
  const { title, url, sha256 } = FONTS[name];
  const bytes = readFileSync(path);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256) throw new Error(`SHA-256 of ${path}: ${actual}, not ${sha256}, that of ${url}`);

  // Without it, Chromium rounds the widths.
  const browser = await chromium.launch({ args: ['--font-render-hinting=none'] });
  try {
    const { files, missing } = await glyphFiles(await browser.newPage(), bytes, title);
    mkdirSync(join(out, name), { recursive: true });
    for (const [range, file] of files) {
      writeFileSync(join(out, name, `${range}.pbf`), file);
      const absent = missing.get(range);
      console.log(
        `${name}/${range}.pbf: ${256 - absent} glyphs, ${absent} codes absent, ${file.length} bytes`,
      );
    }
  } finally {
    await browser.close();
  }
}
