import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { encodeGlyphs, fieldOf, readGlyphs, SCALE } from './glyphs/encode.mjs';

test('writes the bytes of the public format', () => {
  const glyphs = [
    { id: 32, bitmap: new Uint8Array(), width: 0, height: 0, left: 0, top: -26, advance: 6 },
    { id: 339, bitmap: Uint8Array.of(7, 8), width: 1, height: 2, left: 1, top: -13, advance: 200 },
  ];
  const bytes = encodeGlyphs('AB', '0-255', glyphs);
  const expected = [
    ...[0x0a, 45, 0x0a, 2, 0x41, 0x42, 0x12, 5, 0x30, 0x2d, 0x32, 0x35, 0x35],
    // Without a bitmap. A signed number n is written 2n, or -2n - 1 below zero.
    ...[0x1a, 12, 0x08, 32, 0x18, 0, 0x20, 0, 0x28, 0, 0x30, 51, 0x38, 6],
    ...[0x1a, 18, 0x08, 0xd3, 0x02, 0x12, 2, 7, 8, 0x18, 1, 0x20, 2, 0x28, 2, 0x30, 25, 0x38, 0xc8, 0x01],
  ];
  assert.deepEqual([...bytes], expected);
  assert.deepEqual(readGlyphs(bytes), { name: 'AB', range: '0-255', glyphs });
});

test('gives the distance to the edge: 191 on it, 32 less for each pixel outside', () => {
  // Ink in the left half of 16 pixels by 9.
  const [width, height] = [16, 9];
  const ink = Uint8Array.from({ length: width * height * SCALE ** 2 }, (_, i) =>
    i % (width * SCALE) < 8 * SCALE ? 1 : 0,
  );
  const row = [...fieldOf(ink, width, height).slice(4 * width, 5 * width)];
  // The centre of a pixel is at half a pixel of its sides.
  const expected = [255, 255, 255, 255, 255, 255, 239, 207, 175, 143, 111, 79, 47, 15, 0, 0];
  for (const [x, value] of row.entries()) assert.ok(Math.abs(value - expected[x]) <= 1, `${x}: ${value}`);
});

test('measures the distance to a corner in a straight line', () => {
  const size = 9 * SCALE;
  const ink = new Uint8Array(size * size);
  for (let y = 0; y < 3 * SCALE; y++) ink.fill(1, y * size, y * size + 3 * SCALE);
  const field = fieldOf(ink, 9, 9);
  assert.ok(Math.abs(field[5 * 9 + 5] - (191 - 32 * Math.hypot(2.5, 2.5))) <= 2);
});

for (const [title, name, message] of [
  ['another file than the pinned one', 'noto-sans-regular', /SHA-256 of .*font\.ttf/],
  ['a name that is not pinned', 'another', /noto-sans-bold/],
]) {
  test(`refuses ${title}, and writes nothing`, () => {
    const folder = mkdtempSync(join(tmpdir(), 'glyphs-'));
    try {
      writeFileSync(join(folder, 'font.ttf'), 'not the font');
      const args = [
        '--font',
        join(folder, 'font.ttf'),
        '--license',
        join(folder, 'font.ttf'),
        '--name',
        name,
        '--out',
        join(folder, 'out'),
      ];
      assert.throws(
        () =>
          execFileSync(process.execPath, [join(import.meta.dirname, 'glyphs.mjs'), ...args], {
            stdio: 'pipe',
          }),
        (error) => message.test(error.stderr),
      );
      assert.deepEqual(readdirSync(folder), ['font.ttf']);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
}
