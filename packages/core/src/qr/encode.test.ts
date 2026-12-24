import jsQR from 'jsqr';
import { expect, test } from 'vitest';
import { svgNodeSchema } from '../schema/index.ts';
import { drawQr, qrOf } from './index.ts';

// Its types announce an ES module, but it is a CommonJS one: Node gives the function itself.
const read = jsQR as unknown as typeof jsQR.default;

function rasterize(modules: boolean[][], scale: number) {
  const width = (modules.length + 8) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let i = 0; i < width * width; i++) {
    const [x, y] = [Math.floor((i % width) / scale) - 4, Math.floor(i / width / scale) - 4];
    if (modules[y]?.[x]) data.fill(0, i * 4, i * 4 + 3);
  }
  return { data, width };
}
const decode = (modules: boolean[][]) => {
  const { data, width } = rasterize(modules, 4);
  return read(data, width, width);
};
const versionOf = (modules: boolean[][]) => (modules.length - 17) / 4;
const dark = (modules: boolean[][], x: number, y: number) => Number(modules[y]?.[x]);

// ISO/IEC 18004, level M: the bytes that each version holds, from 1 to 18.
const CAPACITY = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560];
// Codewords that each block can repair.
const REPAIRED = [5, 8, 13, 9, 12, 8, 9, 11, 11, 13, 15, 11, 11, 12, 12, 14, 14, 13];

test.each(['https://data.example/a', 'é'.repeat(100), 'x'.repeat(500), '', '€ 😀', 'a\ud800b'])(
  'an independent reader finds %s',
  (text) => {
    const modules = qrOf(text);
    const { data, width } = rasterize(modules, 4);
    expect(read(data, width, width)?.data).toBe(text.toWellFormed());
  },
);
test.each(CAPACITY.map((bytes, i) => [i + 1, bytes] as const))(
  'version %d is the smallest that holds %d bytes, and is read',
  (version, bytes) => {
    const text = Array.from({ length: bytes }, (_, i) => String.fromCharCode(33 + ((i * 7) % 90))).join('');
    const modules = qrOf(text);
    expect(versionOf(modules)).toBe(version);
    expect(modules.every((row) => row.length === modules.length)).toBe(true);
    expect(decode(modules)).toMatchObject({ data: text, version });
    if (version < 18) expect(versionOf(qrOf(`${text}x`))).toBe(version + 1);
  },
);
test.each([
  [1, 1],
  [14, 1],
  [15, 2],
  [500, 17],
])('%d bytes fit in version %d', (bytes, version) => {
  expect(versionOf(qrOf('x'.repeat(bytes)))).toBe(version);
});
test('refuses what version 18 cannot hold, counted in bytes', () => {
  expect(() => qrOf('x'.repeat(561))).toThrow('560 bytes');
  expect(() => qrOf('é'.repeat(281))).toThrow('560 bytes');
});
// The reader repairs errors, and so could hide ours: with as much damage as the level allows, none may be left.
test.each(REPAIRED.map((count, i) => [i + 1, count] as const))(
  'version %d is still read with %d modules spoilt',
  (version, count) => {
    const text = 'x'.repeat(CAPACITY[version - 1] ?? 0);
    const modules = qrOf(text);
    // That many modules touch at most that many codewords, whichever they are.
    for (let i = 0; i < count; i++) {
      const row = modules[modules.length - 1 - (i % 4) * 2];
      const x = 9 + Math.floor(i / 4) * 2;
      if (row) row[x] = !row[x];
    }
    expect(decode(modules)?.data).toBe(text);
  },
);
// Read bit by bit against the tables of the standard: the reader tolerates errors here too.
test('the format, the version and the alignment patterns are those of the standard', () => {
  const formats = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
  const versions = new Map([
    [7, 0x07c94],
    [8, 0x085bc],
    [14, 0x0e60d],
    [18, 0x12a17],
  ]);
  const alignment = new Map([
    [1, []],
    [2, [6, 18]],
    [7, [6, 22, 38]],
    [14, [6, 26, 46, 66]],
    [15, [6, 26, 48, 70]],
    [16, [6, 26, 50, 74]],
    [17, [6, 30, 54, 78]],
    [18, [6, 30, 56, 82]],
  ]);
  CAPACITY.forEach((bytes, i) => {
    const version = i + 1;
    const modules = qrOf('y'.repeat(bytes));
    const last = modules.length - 1;
    const bits = (cells: number[][]) =>
      cells.reduce((sum, [x = 0, y = 0], bit) => sum + dark(modules, x, y) * 2 ** bit, 0);
    const near = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => [8, y]);
    const first = bits([...near, ...[7, 5, 4, 3, 2, 1, 0].map((x) => [x, 8])]);
    const second = bits([
      ...Array.from({ length: 8 }, (_, n) => [last - n, 8]),
      ...Array.from({ length: 7 }, (_, n) => [8, last - 6 + n]),
    ]);
    expect(formats).toContain(first);
    expect(second).toBe(first);
    expect(dark(modules, 8, last - 7)).toBe(1);
    if (versions.has(version)) {
      const cells = Array.from({ length: 18 }, (_, n) => [last - 10 + (n % 3), Math.floor(n / 3)]);
      expect(bits(cells)).toBe(versions.get(version));
      expect(bits(cells.map(([x = 0, y = 0]) => [y, x]))).toBe(versions.get(version));
    }
    const centres = alignment.get(version) ?? [];
    for (const x of centres)
      for (const y of centres) {
        if ((x === 6 && y === 6) || (x === 6 && y === last - 6) || (y === 6 && x === last - 6)) continue;
        const square = [-2, -1, 0, 1, 2].map((dy) =>
          [-2, -1, 0, 1, 2].map((dx) => dark(modules, x + dx, y + dy)).join(''),
        );
        expect(square, `version ${version} at ${x}, ${y}`).toEqual([
          '11111',
          '10001',
          '10101',
          '10001',
          '11111',
        ]);
      }
  });
});
// A reader ignores the padding. In version 1, every module out of the corners and of the lines 6 is data.
test('the 16 codewords of version 1, padding included, under each of the 8 masks', () => {
  const masks: ((x: number, y: number) => number)[] = [
    (x, y) => (x + y) % 2,
    (_, y) => y % 2,
    (x) => x % 3,
    (x, y) => (x + y) % 3,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2,
    (x, y) => (x * y) % 6,
    (x, y) => (((x * y) % 3) + x * y) % 2,
    (x, y) => (((x * y) % 3) + x + y) % 2,
  ];
  const seen = new Set<number>();
  for (let n = 0; n < 200; n++) {
    const text = String(n);
    const modules = qrOf(text);
    // The three bits of the mask, under the fixed 101 of the standard.
    const mask = (dark(modules, 2, 8) * 4 + dark(modules, 3, 8) * 2 + dark(modules, 4, 8)) ^ 0b101;
    seen.add(mask);
    let bits = '';
    [19, 17, 15, 13].forEach((left, pair) => {
      for (let i = 0; i < 12; i++) {
        const y = pair % 2 === 0 ? 20 - i : 9 + i;
        for (const x of [left + 1, left]) bits += dark(modules, x, y) ^ Number(masks[mask]?.(x, y) === 0);
      }
    });
    // The next two columns go up from the bottom, over the horizontal line 6.
    for (let y = 20; bits.length < 128; y--)
      for (const x of [12, 11]) if (y !== 6) bits += dark(modules, x, y) ^ Number(masks[mask]?.(x, y) === 0);
    const content = `0100${text.length.toString(2).padStart(8, '0')}${[...text]
      .map((c) => c.charCodeAt(0).toString(2).padStart(8, '0'))
      .join('')}0000`;
    const padding = '1110110000010001'.repeat(8);
    expect(bits, text).toBe((content + padding).slice(0, 128));
  }
  expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

test('draws the modules as one path, inside a margin of 4 modules', () => {
  const modules = qrOf('https://data.example/a');
  const drawing = drawQr(modules, 25, '#1f5a96', '#ffffff');
  const side = modules.length + 8;
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  expect(drawing).toMatchObject({
    tag: 'svg',
    attributes: { width: 25, height: 25, viewBox: `0 0 ${side} ${side}` },
    children: [
      { tag: 'rect', attributes: { x: 0, y: 0, width: side, height: side, fill: '#ffffff' } },
      { tag: 'path', attributes: { fill: '#1f5a96' } },
    ],
  });
  expect(drawing.children).toHaveLength(2);
  const path = drawing.children[1];
  if (typeof path !== 'object') throw new Error('no path');
  const drawn = modules.map((row) => row.map(() => false));
  for (const [, x, y, length] of String(path.attributes.d).matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g))
    drawn[Number(y) - 4]?.fill(true, Number(x) - 4, Number(x) - 4 + Number(length));
  expect(drawn).toEqual(modules);
});
test('refuses colours that a phone would not read', () => {
  const modules = qrOf('a');
  expect(() => drawQr(modules, 25, '#8a8a8a', '#ffffff')).toThrow('contrast');
  expect(() => drawQr(modules, 25, '#ffffff', '#000000')).toThrow('contrast');
  expect(() => drawQr(modules, 25, '#777777', '#ffffff')).toThrow('contrast');
  expect(() => drawQr(modules, 25, '#767676', '#ffffff')).not.toThrow();
});
