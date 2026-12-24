// QR code of ISO/IEC 18004: byte mode, level M, versions 1 to 18.

// For each version, repair codewords in a block, and blocks.
const REPAIR = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13];

const range = (length: number) => Array.from({ length }, (_, i) => i);
const bit = (value: number, at: number) => ((value >> at) & 1) === 1;

// Positions of the alignment patterns, along both axes.
function centres(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  return [6, ...range(count - 1).map((i) => version * 4 + 10 - (count - 2 - i) * step)];
}

// Codewords, data and repair, once the modules of the patterns are taken off.
function codewords(version: number): number {
  const count = centres(version).length;
  const alignment = count === 0 ? 0 : (25 * count - 10) * count - 55;
  return ((16 * version + 128) * version + 64 - alignment - (version < 7 ? 0 : 36)) >> 3;
}

// Product in the field of 256 elements.
function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) product = (product << 1) ^ ((product >> 7) * 0x11d) ^ (bit(b, i) ? a : 0);
  return product;
}

// Reed-Solomon.
function repairOf(data: number[], degree: number): number[] {
  let divisor = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const scaled = divisor.map((c) => multiply(c, root));
    divisor = [...divisor, 0].map((c, j) => c ^ (scaled[j - 1] ?? 0));
    root = multiply(root, 2);
  }
  let rest = range(degree).map(() => 0);
  for (const byte of data) {
    const factor = byte ^ (rest[0] ?? 0);
    rest = [...rest.slice(1), 0].map((c, j) => c ^ multiply(divisor[j + 1] ?? 0, factor));
  }
  return rest;
}

// The value, followed by the remainder of its division by `divisor`, which has `length` bits after the first.
function protect(value: number, divisor: number, length: number): number {
  let rest = value;
  for (let i = 0; i < length; i++) rest = (rest << 1) ^ ((rest >> (length - 1)) * divisor);
  return (value << length) | rest;
}

// The smallest version, and the codewords in the order they are drawn.
function encode(text: string): { version: number; stream: number[] } {
  const bytes = (encodeURIComponent(text.toWellFormed()).match(/%..|./g) ?? []).map((part) =>
    part.length === 1 ? part.charCodeAt(0) : Number.parseInt(part.slice(1), 16),
  );
  const index = REPAIR.findIndex((repair, i) => {
    const header = i < 9 ? 12 : 20;
    return header + bytes.length * 8 <= (codewords(i + 1) - repair * (BLOCKS[i] ?? 0)) * 8;
  });
  if (index < 0) throw new Error('A QR code holds 560 bytes at most');
  const [version, degree, count] = [index + 1, REPAIR[index] ?? 0, BLOCKS[index] ?? 0];

  const binary = (value: number, length: number) => value.toString(2).padStart(length, '0');
  const bits = `0100${binary(bytes.length, version < 10 ? 8 : 16)}${bytes.map((b) => binary(b, 8)).join('')}0000`;
  const capacity = codewords(version) - degree * count;
  const written = bits.match(/.{8}/g)?.map((byte) => Number.parseInt(byte, 2)) ?? [];
  const data = range(capacity).map((i) => written[i] ?? ((i - written.length) % 2 === 0 ? 0xec : 0x11));

  // The last blocks hold one more codeword.
  const short = Math.floor(capacity / count);
  const longer = count - (capacity % count);
  const blocks = range(count).map((i) => {
    const start = i * short + Math.max(0, i - longer);
    return data.slice(start, start + short + (i < longer ? 0 : 1));
  });
  const repairs = blocks.map((block) => repairOf(block, degree));
  const interleave = (lists: number[][], length: number) =>
    range(length).flatMap((i) => lists.flatMap((list) => list[i] ?? []));
  return { version, stream: [...interleave(blocks, short + 1), ...interleave(repairs, degree)] };
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// How hard the code is to read, by the four rules of the standard.
function penalty(modules: boolean[][]): number {
  const rows = modules.map((row) => row.map(Number).join(''));
  const columns = modules.map((_, x) => rows.map((row) => row[x]).join(''));
  let score = 0;
  for (const line of [...rows, ...columns]) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
    score += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  rows.forEach((row, y) => {
    for (let x = 1; x < row.length; x++)
      if (/^(?:0000|1111)$/.test(row.slice(x - 1, x + 1) + (rows[y + 1] ?? '').slice(x - 1, x + 1)))
        score += 3;
  });
  const share = rows.join('').replaceAll('0', '').length / modules.length ** 2;
  return score + 10 * Math.floor(Math.abs(share - 0.5) * 20);
}

/** Modules of the QR code of a text, by rows; true is dark. Throws beyond 560 bytes in UTF-8. */
export function qrOf(text: string): boolean[][] {
  const { version, stream } = encode(text);
  const size = version * 4 + 17;
  // Undefined: free for the data.
  const patterns: (boolean | undefined)[][] = range(size).map(() => range(size).map(() => undefined));
  const set = (grid: (boolean | undefined)[][], x: number, y: number, dark: boolean) => {
    const row = grid[y];
    if (row && x >= 0 && x < size) row[x] = dark;
  };
  const square = (cx: number, cy: number, radius: number, light: number[]) => {
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++)
        set(patterns, cx + dx, cy + dy, !light.includes(Math.max(Math.abs(dx), Math.abs(dy))));
  };
  const drawFormat = (grid: (boolean | undefined)[][], mask: number) => {
    // Level M is written 00.
    const format = protect(mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = bit(format, i);
      const near = i < 6 ? i : i < 8 ? i + 1 : 14 - i;
      if (i < 8) set(grid, 8, near, dark);
      else set(grid, i === 8 ? 7 : near, 8, dark);
      if (i < 8) set(grid, size - 1 - i, 8, dark);
      else set(grid, 8, size - 15 + i, dark);
    }
    set(grid, 8, size - 8, true);
  };

  for (let i = 0; i < size; i++) {
    set(patterns, 6, i, i % 2 === 0);
    set(patterns, i, 6, i % 2 === 0);
  }
  const last = size - 7;
  for (const x of centres(version))
    for (const y of centres(version))
      if (!((x === 6 && (y === 6 || y === last)) || (x === last && y === 6))) square(x, y, 2, [1]);
  square(3, 3, 4, [2, 4]);
  square(size - 4, 3, 4, [2, 4]);
  square(3, size - 4, 4, [2, 4]);
  drawFormat(patterns, 0);
  if (version >= 7) {
    const written = protect(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const [far, near] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(patterns, far, near, bit(written, i));
      set(patterns, near, far, bit(written, i));
    }
  }

  // The data goes up then down, by columns two modules wide, from the right; the vertical timing line is skipped.
  const plain = patterns.map((row) => row.map((dark) => dark ?? false));
  let at = 0;
  for (let pair = 0; pair < (size - 1) / 2; pair++) {
    const right = size - 1 - pair * 2;
    const x = right <= 6 ? right - 1 : right;
    for (let i = 0; i < size * 2; i++) {
      const step = Math.floor(i / 2);
      const [column, y] = [x - (i % 2), pair % 2 === 0 ? size - 1 - step : step];
      if (patterns[y]?.[column] !== undefined) continue;
      set(plain, column, y, bit(stream[at >> 3] ?? 0, 7 - (at % 8)));
      at++;
    }
  }

  const candidates = MASKS.map((inverts, mask) => {
    const modules = plain.map((row, y) =>
      row.map((dark, x) => (patterns[y]?.[x] === undefined && inverts(x, y) ? !dark : dark)),
    );
    drawFormat(modules, mask);
    return { modules, score: penalty(modules) };
  });
  return candidates.reduce((best, other) => (other.score < best.score ? other : best)).modules;
}
