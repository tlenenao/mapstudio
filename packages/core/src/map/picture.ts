import { PICTURE_DOTS } from '../schema/renderer.ts';
import { convert } from '../schema/units.ts';
import type { Paint } from './legend.ts';
import { blend } from './values.ts';

const TABLE = Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
const four = (value: number) => [value >>> 24, value >>> 16, value >>> 8, value].map((byte) => byte & 255);
function chunk(name: string, data: number[]): number[] {
  const all = [...name].map((letter) => letter.charCodeAt(0)).concat(data);
  const crc = all.reduce((sum, byte) => (sum >>> 8) ^ (TABLE[(sum ^ byte) & 255] as number), -1);
  return [...four(data.length), ...all, ...four(~crc)];
}

const mm = (dots: number) => convert((72 / PICTURE_DOTS) * dots, 'pt', 'mm');

/**
 * As a PNG without transparency, which a printer would not keep: mixed with the page, as the colours. The empty dots are
 * cut, or they would hide a coloured shape under the legend.
 * ponytail: not compressed, 47 KB at most. The PDF compresses it.
 */
export const paint: Paint = ({ columns, rows, pixels, outline }, opacity, background) => {
  const from = Uint8Array.fromBase64(pixels);
  const data: number[] = [];
  for (let at = 0; at < 4 * columns * rows; at += 4) {
    // The filter of each row: none.
    if (at % (4 * columns) === 0) data.push(0);
    const color = [...from.subarray(at, at + 4)] as [number, number, number, number];
    data.push(...blend(color, opacity, background).slice(0, 3));
  }
  let [a, b] = [1, 0];
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  // One block of zlib, as is: its header, the rows, and the sum.
  const size = data.length;
  const sizes = [size, size >> 8, ~size, ~size >> 8].map((byte) => byte & 255);
  const file = [
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk('IHDR', [...four(columns), ...four(rows), 8, 2, 0, 0, 0]),
    ...chunk('IDAT', [0x78, 0x01, 1, ...sizes, ...data, ...four((b << 16) | a)]),
    ...chunk('IEND', []),
  ];
  return {
    ...{ width: mm(columns), height: mm(rows) },
    href: `data:image/png;base64,${Uint8Array.from(file).toBase64()}`,
    ...(outline && { 'clip-path': `path('${outline}')` }),
  };
};
