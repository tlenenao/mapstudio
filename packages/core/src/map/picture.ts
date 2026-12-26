import { PICTURE_DOTS, type SymbolPicture } from '../schema/renderer.ts';
import { convert } from '../schema/units.ts';
import { blend } from './legend.ts';

const TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
const crcOf = (bytes: Uint8Array) =>
  ~bytes.reduce((crc, byte) => (crc >>> 8) ^ (TABLE[(crc ^ byte) & 255] as number), -1);
function chunk(name: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(
    [...name].map((letter) => letter.charCodeAt(0)),
    4,
  );
  bytes.set(data, 8);
  view.setInt32(data.length + 8, crcOf(bytes.subarray(4, data.length + 8)));
  return bytes;
}

/**
 * The address of a PNG without transparency, which a printer would not keep: mixed with the page, as the colours.
 * ponytail: not compressed, 47 KB at most. The PDF compresses it.
 */
export function pngOf({ columns, rows, pixels }: SymbolPicture, opacity: number, background: string): string {
  const from = Uint8Array.fromBase64(pixels);
  const wide = 3 * columns + 1;
  const size = wide * rows;
  // One block of zlib, as is: its header, the rows, each after its filter (none), and the sum.
  const data = new Uint8Array(size + 11);
  data.set([0x78, 0x01, 1, size & 255, size >> 8, ~size & 255, (~size >> 8) & 255]);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const at = 4 * (row * columns + column);
      const color = [...from.subarray(at, at + 4)] as [number, number, number, number];
      data.set(blend(color, opacity, background).slice(0, 3), 7 + row * wide + 1 + 3 * column);
    }
  let [a, b] = [1, 0];
  for (const byte of data.subarray(7, 7 + size)) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const view = new DataView(data.buffer);
  view.setUint16(7 + size, b);
  view.setUint16(9 + size, a);
  const header = new Uint8Array([0, 0, 0, columns, 0, 0, 0, rows, 8, 2, 0, 0, 0]);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', data),
    chunk('IEND', new Uint8Array()),
  ];
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return `data:image/png;base64,${file.toBase64()}`;
}

/** Around the dots that are not empty, in millimetres from the corner: a cut, where a transparency would be lost. */
export function outlineOf({ columns, rows, pixels }: SymbolPicture): string {
  const from = Uint8Array.fromBase64(pixels);
  const at = (dots: number) => Number(convert((72 / PICTURE_DOTS) * dots, 'pt', 'mm').toFixed(3));
  let path = '';
  // Rows with the same dots make one box.
  let [start, spans] = [0, ''];
  for (let row = 0; row <= rows; row++) {
    const ends: number[] = [];
    for (let column = 0; row < rows && column <= columns; column++) {
      const isSeen = column < columns && from[4 * (row * columns + column) + 3] !== 0;
      if (isSeen !== (ends.length % 2 === 1)) ends.push(column);
    }
    if (row > 0 && ends.join() === spans) continue;
    const old = spans === '' ? [] : spans.split(',').map(Number);
    for (let i = 0; i < old.length; i += 2) {
      const [left, right] = [at(old[i] as number), at(old[i + 1] as number)];
      path += `M${left},${at(start)}H${right}V${at(row)}H${left}Z`;
    }
    [start, spans] = [row, ends.join()];
  }
  return path;
}
