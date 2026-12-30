import { setImmediate } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import { expect, test } from 'vitest';
import { openZip } from '../../../app/src/import/zip.ts';
import { zipOf } from './zip.ts';

type Entry = { name: string; bytes: Uint8Array };
async function* from(entries: Iterable<Entry>): AsyncGenerator<Entry> {
  yield* entries;
}
const DATE = new Date('2025-01-15T10:20:30Z');
const whole = async (entries: Iterable<Entry>) =>
  new Uint8Array(Buffer.concat(await Array.fromAsync(zipOf(from(entries), DATE))));
const named = (...names: string[]) => names.map((name) => ({ name, bytes: Buffer.from(name) }));

// What the directory at the end says, against what comes before each file.
function filesOf(zip: Uint8Array) {
  const file = Buffer.from(zip);
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  let at = file.readUInt32LE(end + 16);
  const files = Array.from({ length: file.readUInt16LE(end + 10) }, () => {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const next = at + 46 + file.readUInt16LE(at + 28);
    const offset = file.readUInt32LE(at + 42);
    expect(file.readUInt32LE(offset)).toBe(0x04034b50);
    // Flags, method, date, checksum, sizes, lengths.
    const facts = file.subarray(at + 6, at + 32);
    expect(file.subarray(offset + 4, offset + 30).equals(facts)).toBe(true);
    const start = offset + 30 + file.readUInt16LE(offset + 26);
    const bytes = file.subarray(start, start + facts.readUInt32LE(14));
    expect(facts.readUInt16LE(2)).toBe(0x0800);
    expect(facts.readUInt16LE(4)).toBe(0);
    expect(facts.readUInt32LE(10)).toBe(crc32(bytes));
    const name = file.toString('utf8', at + 46, next);
    at = next;
    return { name, bytes, time: facts.readUInt16LE(6), day: facts.readUInt16LE(8) };
  });
  expect(at).toBe(end);
  return files;
}
const namesOf = async (...names: string[]) => filesOf(await whole(named(...names))).map(({ name }) => name);

test('three files, read by the application', async () => {
  const zip = await whole(named('a.pdf', 'Été 2.pdf', 'c.pdf'));
  const read = openZip(zip);
  for (const name of ['a.pdf', 'Été 2.pdf', 'c.pdf']) expect(await read(name)).toBe(name);
  expect(await read('d.pdf')).toBeNull();
  // Any byte, and none.
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  const files = filesOf(
    await whole([
      { name: 'all', bytes: all },
      { name: 'none', bytes: new Uint8Array() },
    ]),
  );
  expect(files.map(({ name, bytes }) => [name, [...bytes]])).toEqual([
    ['all', [...all]],
    ['none', []],
  ]);
});

test('cleans the names', async () => {
  expect(
    await namesOf('Été/à l’atelier.pdf', '../x.pdf', '.cache', 'a\\b\u0000\u001f\u007f\u0085.pdf', '...', ''),
  ).toEqual(['Été-à l’atelier.pdf', '-x.pdf', 'cache', 'a-b.pdf', '_', '_ (2)']);
  // The same letters, written in two ways, are one name on some systems.
  expect(await namesOf('\u00e9.pdf', 'e\u0301.pdf')).toEqual(['\u00e9.pdf', '\u00e9 (2).pdf']);
});

test('replaces what Windows refuses', async () => {
  expect(await namesOf('C:\\a.pdf', 'q?*<>|".pdf')).toEqual(['C--a.pdf', 'q------.pdf']);
  // The names of its devices, whatever comes after the dot; what it takes off the end.
  expect(await namesOf('CON', 'nul.pdf', 'Com1.a.pdf', 'LPT¹', 'console.pdf', 'a. .')).toEqual([
    ...['_CON', '_nul.pdf', '_Com1.a.pdf', '_LPT¹', 'console.pdf', 'a'],
  ]);
  // Reversed, it would show another extension.
  expect(await namesOf('a\u202Efdp.exe')).toEqual(['afdp.exe']);
});

test('at most 255 bytes, with the end of the name, and no half of a character', async () => {
  const long = '🔧'.repeat(200);
  const names = await namesOf(`${long}.pdf`, `${long}.pdf`, 'é'.repeat(130));
  expect(names).toEqual([`${'🔧'.repeat(62)}.pdf`, `${'🔧'.repeat(61)} (2).pdf`, 'é'.repeat(127)]);
  for (const name of names) expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
});

test('never gives a name twice, whatever the case', async () => {
  expect(await namesOf('a.pdf', 'a.pdf', 'A.pdf')).toEqual(['a.pdf', 'a (2).pdf', 'A (3).pdf']);
  expect(await namesOf('a (2).pdf', 'a.pdf', 'a.pdf', 'b', 'b')).toEqual([
    ...['a (2).pdf', 'a.pdf', 'a (3).pdf'],
    ...['b', 'b (2)'],
  ]);
});

test('without a file: an empty archive that can be read', async () => {
  const zip = await whole([]);
  expect(filesOf(zip)).toEqual([]);
  expect(await openZip(zip)('a')).toBeNull();
});

test('the date of the job, in UTC, and the same bytes for the same files', async () => {
  const [file] = filesOf(await whole(named('a')));
  expect([file?.day, file?.time]).toEqual([(45 << 9) | (1 << 5) | 15, (10 << 11) | (20 << 5) | 15]);
  expect(await whole(named('a', 'b'))).toEqual(await whole(named('a', 'b')));
  // Before the first day of the format.
  await expect(zipOf(from([]), new Date('1979-12-31T23:59:59Z')).next()).rejects.toThrow('date');
  await expect(zipOf(from([]), new Date(Number.NaN)).next()).rejects.toThrow('date');
});

test('closes its source when the reader stops', async () => {
  let closed = false;
  async function* source() {
    try {
      for (;;) yield { name: 'a.pdf', bytes: Buffer.from('a') };
    } finally {
      closed = true;
    }
  }
  for await (const _ of zipOf(source(), DATE)) break;
  expect(closed).toBe(true);
});

test('stops before the file that the format cannot count', async () => {
  let read = 0;
  function* many() {
    for (; ; read++) yield { name: `${read}`, bytes: new Uint8Array() };
  }
  let written = 0;
  const run = async () => {
    for await (const chunk of zipOf(from(many()), DATE))
      if (chunk.length > 4 && chunk.readUInt32LE() === 0x04034b50) written++;
  };
  await expect(run()).rejects.toThrow('65535');
  expect([read, written]).toEqual([65_535, 65_535]);
});

test('stops before the file that would pass 4 GB', async () => {
  // Never read: only its length counts, until the checksum.
  const bytes = new Uint8Array(1024 ** 3);
  const sizes: number[] = [];
  const run = async () => {
    for await (const chunk of zipOf(from(Array(5).fill({ name: 'a', bytes })), DATE))
      sizes.push(chunk.length);
  };
  await expect(run()).rejects.toThrow('4 GB');
  expect(sizes.filter((size) => size === bytes.length)).toHaveLength(3);
}, 60_000);

test('300 files of 1 MB: less than 20 MB more in memory', async () => {
  const MB = 1024 * 1024;
  async function* source() {
    for (let i = 0; i < 300; i++) yield { name: `${i}.pdf`, bytes: Buffer.alloc(MB, i) };
  }
  // What is still held, not what waits to be collected.
  const { setFlagsFromString } = await import('node:v8');
  const { runInNewContext } = await import('node:vm');
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const held = async () => {
    // The bytes of a buffer are given back after the collection, by another thread.
    for (let i = 0; i < 3; i++) {
      collect();
      await setImmediate();
    }
    const { heapUsed, arrayBuffers } = process.memoryUsage();
    return heapUsed + arrayBuffers;
  };
  const before = await held();
  let [most, files, total] = [0, 0, 0];
  for await (const chunk of zipOf(source(), DATE)) {
    total += chunk.length;
    if (chunk.length === MB && files++ % 20 === 19) most = Math.max(most, (await held()) - before);
  }
  expect(files).toBe(300);
  expect(total).toBeGreaterThan(300 * MB);
  expect(most).toBeLessThan(20 * MB);
}, 60_000);
