import { MAX_ASSET_PIXELS } from '@mapstudio/core';
import { ApiFailure } from '../failure.ts';

// The type comes from the bytes, never from a name or a header. Nothing is decoded here: the structure of the file is
// followed, and only the parts that make the picture are kept.

export type ImageHeader = { type: 'image/png' | 'image/jpeg'; width: number; height: number };

// A PNG in pieces of 8 KB, as some encoders write it, has 1,000 of them in 8 MB.
const MAX_PARTS = 10_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Around the data of a chunk: its length and its type before, its checksum after.
const CHUNK = 12;
const PNG_PARTS = ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'];
const [END, SCAN, ADOBE] = [0xd9, 0xda, 0xee];
// Baseline, extended and progressive. The others are not read by browsers.
const FRAMES = [0xc0, 0xc1, 0xc2];
// Of codes, of quantities, and the interval of restarts.
const TABLES = [0xc4, 0xdb, 0xdd];

/** For a file that is no image, or that the service does not take. */
export const unsupported = () => new ApiFailure('unsupported', { status: 400 });
const refuse = (): never => {
  throw unsupported();
};

function sized(type: ImageHeader['type'], width: number, height: number): ImageHeader {
  if (width === 0 || height === 0) refuse();
  if (width * height > MAX_ASSET_PIXELS) throw new ApiFailure('invalid');
  return { type, width, height };
}

/** Of the start of a file. Null: more bytes are needed to tell. */
export function headerOf(bytes: Buffer): ImageHeader | null {
  if (bytes.length < PNG.length) return null;
  if (bytes.subarray(0, PNG.length).equals(PNG)) {
    if (bytes.length < 29) return null;
    if (bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') refuse();
    return sized('image/png', bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  }
  if (bytes.readUInt16BE(0) !== 0xffd8) refuse();
  for (let at = 2; at + 10 <= bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1] as number;
    if (FRAMES.includes(marker)) {
      // One component is grey, three are colours. Four are inks, whose values each reader takes in its own way.
      if (bytes[at + 4] !== 8 || ![1, 3].includes(bytes[at + 9] as number)) refuse();
      return sized('image/jpeg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
    }
    if (bytes[at] !== 0xff || !hasLength(marker) || marker === SCAN) refuse();
  }
  return null;
}

const isApplication = (marker: number) => marker >= 0xe0 && marker <= 0xef;
const hasLength = (marker: number) =>
  isApplication(marker) || marker === 0xfe || [...FRAMES, ...TABLES, SCAN].includes(marker);

/** Where each part of the file ends, whether it is kept, and whether it is the last one. */
type Part = { end: number; kept: boolean; last?: boolean };

function* pngParts(bytes: Buffer): Generator<Part> {
  let pixels = false;
  for (let at = PNG.length; ; ) {
    if (at + CHUNK > bytes.length) refuse();
    const name = bytes.toString('latin1', at + 4, at + 8);
    const end = at + CHUNK + bytes.readUInt32BE(at);
    const known = PNG_PARTS.includes(name);
    // A reader may skip only the names in lower case.
    if (!known && !/^[a-z][A-Za-z]{3}$/.test(name)) refuse();
    if ((name === 'IHDR') !== (at === PNG.length)) refuse();
    if (name === 'IDAT') pixels = true;
    if (name === 'IEND' && !pixels) refuse();
    yield { end, kept: known, last: name === 'IEND' };
    at = end;
  }
}

function* jpegParts(bytes: Buffer): Generator<Part> {
  let [frames, scans] = [0, 0];
  for (let at = 2; ; ) {
    if (at + 2 > bytes.length || bytes[at] !== 0xff) refuse();
    const marker = bytes[at + 1] as number;
    if (marker === END) {
      if (scans === 0) refuse();
      yield { end: at + 2, kept: true, last: true };
    }
    if (!hasLength(marker) || at + 4 > bytes.length) refuse();
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) refuse();
    let end = at + 2 + length;
    if (FRAMES.includes(marker) && ++frames > 1) refuse();
    if (marker === SCAN) {
      if (frames === 0) refuse();
      scans++;
      // Up to the next marker: neither an escaped 0xFF, nor a restart, nor filling.
      for (; end < bytes.length; end++) {
        if (bytes[end] !== 0xff) continue;
        const next = bytes[end + 1] ?? 0;
        if (next === 0 || (next >= 0xd0 && next <= 0xd7)) end++;
        else if (next !== 0xff) break;
      }
    }
    // Tells how the colours are written. Its length is fixed: it can hold nothing else.
    const adobe = marker === ADOBE && length === 14 && bytes.toString('latin1', at + 4, at + 9) === 'Adobe';
    yield { end, kept: adobe || !(isApplication(marker) || marker === 0xfe) };
    at = end;
  }
}

/**
 * The picture alone: without position, comment, profile or anything else that a reader may skip. Written over `bytes`.
 * What does not follow the structure to its very end is refused: a second file may hide there.
 */
export function cleanImage(bytes: Buffer): ImageHeader & { bytes: Buffer } {
  const header = headerOf(bytes) ?? refuse();
  const isPng = header.type === 'image/png';
  let [start, written, count] = [isPng ? PNG.length : 2, isPng ? PNG.length : 2, 0];
  for (const { end, kept, last } of isPng ? pngParts(bytes) : jpegParts(bytes)) {
    if (end > bytes.length || ++count > MAX_PARTS || (last && end !== bytes.length)) refuse();
    if (kept) {
      bytes.copyWithin(written, start, end);
      written += end - start;
    }
    start = end;
    if (last) break;
  }
  return { ...header, bytes: bytes.subarray(0, written) };
}
