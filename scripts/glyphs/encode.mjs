// The glyph files of maps: format and sources in README.md. Imports nothing: glyphs.mjs also loads it in a page.

/** Pixels around the drawing of each glyph. */
export const BORDER = 3;
/** Points of the drawing in a pixel of the field, on each side. Odd: one of them is at the centre of the pixel. */
export const SCALE = 9;
// Pixels for the 256 values, and the part of them outside the edge.
const RADIUS = 8;
const CUTOFF = 0.25;

// Distance of each pixel to the nearest point that is (1) or is not (0) ink, in points of the drawing.
function distances(ink, wanted, width, height) {
  const [columns, rows] = [width * SCALE, height * SCALE];
  const reach = RADIUS * SCALE;
  // To the nearest one of the same column.
  const vertical = new Uint16Array(columns * rows).fill(reach);
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] === wanted) vertical[i] = 0;
    else if (i >= columns) vertical[i] = Math.min(reach, vertical[i - columns] + 1);
  }
  for (let i = ink.length - columns - 1; i >= 0; i--)
    vertical[i] = Math.min(vertical[i], vertical[i + columns] + 1);

  const middle = (SCALE - 1) / 2;
  return Float64Array.from({ length: width * height }, (_, i) => {
    const x = (i % width) * SCALE + middle;
    const row = (Math.floor(i / width) * SCALE + middle) * columns;
    let nearest = reach ** 2;
    for (let column = Math.max(0, x - reach); column < Math.min(columns, x + reach); column++)
      nearest = Math.min(nearest, (column - x) ** 2 + vertical[row + column] ** 2);
    return Math.sqrt(nearest);
  });
}

/** The field of a drawing, one byte for each pixel. `ink` holds 1 or 0 for each point, SCALE × SCALE for a pixel. */
export function fieldOf(ink, width, height) {
  const toInk = distances(ink, 1, width, height);
  const toVoid = distances(ink, 0, width, height);
  return Uint8Array.from(toInk, (outside, i) => {
    // The edge is half a point before the first point of the other side.
    const distance = (outside > 0 ? outside - 0.5 : 0.5 - toVoid[i]) / SCALE;
    return 255 - Math.min(255, Math.max(0, Math.trunc((distance / RADIUS + CUTOFF) * 256)));
  });
}

function varint(value) {
  const bytes = [];
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    if (rest < 128) return [...bytes, rest];
    bytes.push((rest % 128) + 128);
  }
}
const number = (field, value) => [field * 8, ...varint(value)];
const signed = (field, value) => number(field, value < 0 ? -2 * value - 1 : 2 * value);
const block = (field, bytes) => [field * 8 + 2, ...varint(bytes.length), ...bytes];
const text = (field, value) => block(field, new TextEncoder().encode(value));

/** A file: the glyphs of a font in a range such as `0-255`. */
export function encodeGlyphs(name, range, glyphs) {
  const parts = glyphs.flatMap(({ id, bitmap, width, height, left, top, advance }) =>
    block(3, [
      ...number(1, id),
      ...(bitmap.length > 0 ? block(2, bitmap) : []),
      ...number(3, width),
      ...number(4, height),
      ...signed(5, left),
      ...signed(6, top),
      ...number(7, advance),
    ]),
  );
  return Uint8Array.from(block(1, [...text(1, name), ...text(2, range), ...parts]));
}

// The fields of a message, in their order: [number, value].
function fieldsOf(bytes) {
  const fields = [];
  let at = 0;
  const next = () => {
    for (let [value, unit] = [0, 1]; ; unit *= 128) {
      const byte = bytes[at++];
      if (byte === undefined) throw new Error('the file is cut');
      value += (byte % 128) * unit;
      if (byte < 128) return value;
    }
  };
  while (at < bytes.length) {
    const key = next();
    const value = next();
    if (key % 8 === 0) fields.push([key >> 3, value]);
    else if (key % 8 === 2 && at + value <= bytes.length) {
      fields.push([key >> 3, bytes.subarray(at, at + value)]);
      at += value;
    } else throw new Error('this is not a glyph file');
  }
  return fields;
}
const fromSigned = (value) => (value % 2 === 1 ? -(value + 1) / 2 : value / 2);

/** What a file holds: the inverse of `encodeGlyphs`. */
export function readGlyphs(bytes) {
  const [[, stack]] = fieldsOf(bytes);
  const fields = fieldsOf(stack);
  const decode = (wanted) => new TextDecoder().decode(fields.find(([field]) => field === wanted)[1]);
  const glyphs = fields
    .filter(([field]) => field === 3)
    .map(([, glyph]) => {
      const {
        1: id,
        2: bitmap,
        3: width,
        4: height,
        5: left,
        6: top,
        7: advance,
      } = Object.fromEntries(fieldsOf(glyph));
      return {
        ...{ id, bitmap: bitmap ?? new Uint8Array(), width, height },
        ...{ left: fromSigned(left), top: fromSigned(top), advance },
      };
    });
  return { name: decode(1), range: decode(2), glyphs };
}
