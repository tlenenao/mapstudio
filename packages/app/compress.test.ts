import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { compress } from './compress.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'compress-'));
  mkdirSync(join(dir, 'assets'));
});
afterEach(() => rmSync(dir, { recursive: true }));

const text = 'const answer = 42;\n'.repeat(100);

test.each(['index.html', 'assets/a.js', 'assets/a.css', 'assets/a.svg', 'assets/a.json'])(
  'writes %s in Brotli and in gzip beside it',
  async (file) => {
    writeFileSync(join(dir, file), text);
    await compress(dir);
    expect(readFileSync(join(dir, file), 'utf8')).toBe(text);
    const best = { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } };
    expect(readFileSync(join(dir, `${file}.br`))).toEqual(brotliCompressSync(text, best));
    expect(brotliDecompressSync(readFileSync(join(dir, `${file}.br`))).toString()).toBe(text);
    expect(gunzipSync(readFileSync(join(dir, `${file}.gz`))).toString()).toBe(text);
  },
);
test('leaves alone a font, and a file that would grow', async () => {
  writeFileSync(join(dir, 'assets/font.woff2'), text);
  writeFileSync(join(dir, 'assets/tiny.js'), 'a');
  await compress(dir);
  expect(readdirSync(join(dir, 'assets')).sort()).toEqual(['font.woff2', 'tiny.js']);
});
