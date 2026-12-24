import { MAX_ASSET_PIXELS } from '@mapstudio/core';
import { ApiFailure } from '../failure.ts';

// The type comes from the bytes, never from a name or a header. Nothing is decoded here: the structure of the file is
// followed, and only the parts that make the picture are kept, each at the size it must have. What the pixels say is not
// checked: anything may hide in them, as in any picture.

export type ImageHeader = { type: 'image/png' | 'image/jpeg'; width: number; height: number };

// A PNG in pieces of 8 KB, as some encoders write it, has 1,000 of them in 8 MB.
const MAX_PARTS = 10_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Around the data of a chunk: its length and its type before, its checksum after.
const CHUNK = 12;
// Those that are kept, and the most bytes in each.
const PNG_PARTS = new Map([
  ['IHDR', 13],
  ['PLTE', 768],
  ['tRNS', 256],
  ['IDAT', Number.POSITIVE_INFINITY],
  ['IEND', 0],
]);
// The bits that each kind of colour may have.
const DEPTHS = new Map([
  [0, [1, 2, 4, 8, 16]],
  [2, [8, 16]],
  [3, [1, 2, 4, 8]],
  [4, [8, 16]],
  [6, [8, 16]],
]);
// Encoders write 10 of them, and a browser may draw the whole picture again for each.
const MAX_SCANS = 100;
const [END, SCAN, ADOBE] = [0xd9, 0xda, 0xee];
// Baseline, extended and progressive. The others are not read by browsers.
const FRAMES = [0xc0, 0xc1, 0xc2];
const [CODES, QUANTITIES, RESTARTS] = [0xc4, 0xdb, 0xdd];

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
    if (!DEPTHS.get(bytes[25] as number)?.includes(bytes[24] as number)) refuse();
    return sized('image/png', bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  }
  if (bytes.readUInt16BE(0) !== 0xffd8) refuse();
  for (let at = 2; at + 10 <= bytes.length; ) {
    const marker = bytes[at + 1] as number;
    // Filling.
    if (bytes[at] === 0xff && marker === 0xff) {
      at++;
      continue;
    }
    if (FRAMES.includes(marker)) {
      // One component is grey, three are colours. Four are inks, whose values each reader takes in its own way.
      if (bytes[at + 4] !== 8 || ![1, 3].includes(bytes[at + 9] as number)) refuse();
      return sized('image/jpeg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
    }
    if (bytes[at] !== 0xff || !hasLength(marker) || marker === SCAN) refuse();
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

const isApplication = (marker: number) => marker >= 0xe0 && marker <= 0xef;
const hasLength = (marker: number) =>
  isApplication(marker) || marker === 0xfe || [...FRAMES, CODES, QUANTITIES, RESTARTS, SCAN].includes(marker);

/** Where each part of the file ends, whether it is kept, and whether it is the last one. */
type Part = { end: number; kept: boolean; last?: boolean };

function* pngParts(bytes: Buffer): Generator<Part> {
  const seen = new Set<string>();
  for (let at = PNG.length; ; ) {
    if (at + CHUNK > bytes.length) refuse();
    const name = bytes.toString('latin1', at + 4, at + 8);
    const length = bytes.readUInt32BE(at);
    const end = at + CHUNK + length;
    const most = PNG_PARTS.get(name);
    // A reader may skip only the names in lower case.
    if (most === undefined && !/^[a-z][A-Za-z]{3}$/.test(name)) refuse();
    if ((name === 'IHDR') !== (at === PNG.length)) refuse();
    if (most !== undefined && length > most) refuse();
    if (name === 'PLTE' && length % 3 !== 0) refuse();
    if (['PLTE', 'tRNS'].includes(name) && seen.has(name)) refuse();
    if (name === 'IEND' && !seen.has('IDAT')) refuse();
    seen.add(name);
    yield { end, kept: most !== undefined, last: name === 'IEND' };
    at = end;
  }
}

/** Whether a segment that is kept has the size that its first bytes tell: nothing follows what a reader takes. */
function isExact(marker: number, data: Buffer): boolean {
  if (marker === RESTARTS) return data.length === 2;
  if (FRAMES.includes(marker)) return data.length === 6 + 3 * (data[5] ?? 0);
  if (marker === SCAN) return (data[0] ?? 0) <= 3 && data.length === 4 + 2 * (data[0] ?? 0);
  // One table or more, each after a byte that tells its kind.
  let at = 0;
  while (at < data.length) {
    const kind = data[at] as number;
    // Four places for tables, of two kinds.
    if ((kind & 0xef) > 3) return false;
    if (marker === QUANTITIES) at += kind < 0x10 ? 65 : 129;
    else {
      // How many codes have 1 bit, 2 bits, up to 16.
      const count = data.subarray(at + 1, at + 17).reduce((sum, codes) => sum + codes, 0);
      if (count > 256) return false;
      at += 17 + count;
    }
  }
  return data.length > 0 && at === data.length;
}

function* jpegParts(bytes: Buffer): Generator<Part> {
  let [frames, scans] = [0, 0];
  for (let at = 2; ; ) {
    if (at + 2 > bytes.length || bytes[at] !== 0xff) refuse();
    const marker = bytes[at + 1] as number;
    if (marker === 0xff) {
      while (bytes[at + 1] === 0xff) at++;
      yield { end: at, kept: false };
      continue;
    }
    if (marker === END) {
      if (scans === 0) refuse();
      yield { end: at + 2, kept: true, last: true };
    }
    if (!hasLength(marker) || at + 4 > bytes.length) refuse();
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) refuse();
    let end = at + 2 + length;
    const skipped = isApplication(marker) || marker === 0xfe;
    if (!skipped && !isExact(marker, bytes.subarray(at + 4, end))) refuse();
    if (FRAMES.includes(marker) && ++frames > 1) refuse();
    if (marker === SCAN) {
      if (frames === 0 || ++scans > MAX_SCANS) refuse();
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
    yield { end, kept: adobe || !skipped };
    at = end;
  }
}

/**
 * The picture without its position, comments, profile and all that a reader may skip. Written over `bytes`. What does not
 * follow the structure to its very end is refused: a second file may hide there. One may still hide in the pixels: the
 * answer that serves them must let nothing run.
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
