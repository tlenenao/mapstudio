import { deflateRawSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { bomb, type Entry, workbook, zip } from '../../tests/files/zip.ts';
import { openZip, pickElements, pickRows } from './zip.ts';

const failure = (code: string, detail?: string) =>
  expect.objectContaining({ name: 'ImportError', code, ...(detail && { detail }) });
const one = (entry: Partial<Entry>) => zip([{ name: 'a.xml', data: '<a>é</a>', ...entry }]);

test('reads compressed and stored entries, whatever the case of their name', async () => {
  const text = 'é'.repeat(100_000);
  const file = openZip(
    zip([
      { name: 'A.xml', data: text },
      { name: 'b/c.xml', data: '\uFEFF<b/>', stored: true },
    ]),
  );
  expect(await file('a.xml')).toBe(text);
  expect(await file('B/c.xml')).toBe('<b/>');
  expect(await file('constructor')).toBe(null);
});
test.each([
  ['a size that is too small', { size: 3 }],
  ['a size that is too large', { size: 300 }],
  ['a wrong checksum', { crc: 1 }],
  ['a stored entry of another size', { stored: true, size: 3 }],
  ['an address beyond the file', { offset: 1_000_000 }],
  ['an address of 4 GB', { offset: 0xffffffff }],
  ['an address that is not an entry', { offset: 3 }],
  ['bytes that are not compressed', { packed: Buffer.from('not compressed') }],
  ['a compressed content that stops', { packed: deflateRawSync('<a>é</a>').subarray(0, 4) }],
  ['a text that is not UTF-8', { data: Buffer.from('<a>é</a>', 'latin1') }],
])('refuses %s', async (_, entry) => {
  await expect((async () => openZip(one(entry))('a.xml'))()).rejects.toThrow(failure('damaged', 'archive'));
});
test('refuses entries that overlap or share a name, a cut file, and a false count', () => {
  const data = 'x'.repeat(100);
  expect(() =>
    openZip(
      zip([
        { name: 'a', data },
        { name: 'b', data, offset: 0 },
      ]),
    ),
  ).toThrow(failure('damaged'));
  expect(() =>
    openZip(
      zip([
        { name: 'a', data },
        { name: 'A', data },
      ]),
    ),
  ).toThrow(failure('damaged'));
  const whole = zip([{ name: 'a', data }]);
  expect(() => openZip(whole.subarray(0, -30))).toThrow(failure('damaged'));
  expect(() => openZip(whole.subarray(0, 40))).toThrow(failure('damaged'));
  expect(() => openZip(zip([{ name: 'a', data }], 2))).toThrow(failure('damaged'));
});
test('refuses an entry that runs into the directory', () => {
  const file = zip([{ name: 'a', data: 'x'.repeat(100) }]);
  // The compressed size, in the directory: 20 bytes after its signature.
  const at = file.indexOf('PK\x01\x02', 0, 'latin1') + 20;
  file.writeUInt32LE(file.readUInt32LE(at) + 1, at);
  expect(() => openZip(file)).toThrow(failure('damaged', 'archive'));
});
test('refuses more than 200 entries, and a protected one', () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ name: `${i}`, data: '' }));
  expect(() => openZip(zip(many))).toThrow(failure('too-large', 'entries'));
  expect(() => openZip(zip(many.slice(1)))).not.toThrow();
  expect(() => openZip(one({ flags: 1 }))).toThrow(failure('encrypted'));
});
test.each([
  ['that lies about its size', 1000],
  ['that tells its size', 1_000_000_000],
])('stops a bomb of 1 GB %s', async (_, size) => {
  const file = openZip(one({ packed: bomb(1000), size }));
  const before = process.memoryUsage().arrayBuffers;
  const start = performance.now();
  await expect(file('a.xml')).rejects.toThrow(failure('damaged'));
  expect(performance.now() - start).toBeLessThan(2000);
  // Far below 1 GB: the reading stopped on the way.
  expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(200_000_000);
});
test('the 50 MB hold for all the entries together', async () => {
  // Digits that hardly repeat: a large workbook, not a bomb.
  let seed = 1;
  const digits = Buffer.alloc(1_000_000);
  for (let i = 0; i < digits.length; i++) {
    seed = (seed * 48271) % 2147483647;
    digits[i] = 48 + (seed % 10);
  }
  const data = Buffer.concat(Array.from({ length: 20 }, () => digits));
  const packed = deflateRawSync(data, { level: 1 });
  const file = openZip(zip(['a', 'b', 'c'].map((name) => ({ name, data, packed }))));
  expect((await file('a'))?.length).toBe(20_000_000);
  await file('b');
  await expect(file('c')).rejects.toThrow(failure('too-large', 'unpacked'));
});

test('takes the elements of one part of a file, each slice a document of its own', () => {
  const text =
    '<?xml version="1.0"?><!-- x --><s:a xmlns:s="urn:x"><s:l><s:i n="0"/></s:l><s:list count="3"><s:i n="a>b"/><s:item/> <s:i n=\'"\'>1</s:i><s:i>2</s:i></s:list><s:i/></s:a>';
  const wrap = (content: string) => `<s:a xmlns:s="urn:x"><s:list count="3">${content}</s:list></s:a>`;
  expect(pickElements(text, 'list', 'i')).toEqual([wrap('<s:i n="a>b"/><s:i n=\'"\'>1</s:i><s:i>2</s:i>')]);
  expect(pickElements(text, 'list', 'i', [0, 2, 9])).toEqual([wrap('<s:i n="a>b"/><s:i>2</s:i>')]);
  expect(pickElements(text, 'none', 'i')).toEqual([]);
  expect(pickElements('<a><list/><i/></a>', 'list', 'i')).toEqual([]);
  // The root itself.
  expect(pickElements('<a><b/><i/></a>', 'a', 'i')).toEqual(['<a><i/></a>']);
});
test('no slice is long', () => {
  const slices = pickElements(`<a>${`<i>${'x'.repeat(1000)}</i>`.repeat(1000)}</a>`, 'a', 'i');
  expect(slices.length).toBeGreaterThan(4);
  expect(Math.max(...slices.map((slice) => slice.length))).toBeLessThan(210_000);
  expect(() => pickElements(`<a><i>${'x'.repeat(300_000)}</i></a>`, 'a', 'i')).toThrow(failure('too-large'));
});
test.each([
  ['a document type', '<!DOCTYPE a><a><i/></a>'],
  [
    'a document type with entities',
    '<?xml version="1.0"?>\n<!DOCTYPE a [<!ENTITY e "<i/>">]><a><i>&e;</i></a>',
  ],
  ['a document type after a comment', '<!-- a --><!doctype a><a><i/></a>'],
  ['a comment among the elements', '<a><!-- <i/> --><i/></a>'],
  ['no element', 'texte'],
  ['a root without an end', '<a><i/>'],
  ['an element without an end', '<a><i></a>'],
  ['a tag without an end', '<a><i n="</a>'],
])('refuses %s', (_, text) => {
  expect(() => pickElements(text, 'a', 'i')).toThrow(failure('damaged', 'xml'));
});

const sheetXml = (rows: string) =>
  workbook({ sheets: { a: rows } })
    .find(({ name }) => name.includes('sheet1'))
    ?.data.toString() ?? '';
test('keeps the first 500 rows under their names and 20 columns that hold something, and counts the others', () => {
  const row = (r: number, ...columns: string[]) =>
    `<row r="${r}">${columns.map((column) => `<c r="${column}${r}"><v>1</v></c>`).join('')}</row>`;
  const rows = Array.from({ length: 502 }, (_, i) => row(i + 1, 'A', 'T', 'U', 'W'));
  const found = pickRows(sheetXml(rows.join('')));
  expect([found.rows, found.columns, found.slices.length]).toEqual([502, 23, 3]);
  const sent = found.slices.join('');
  expect(sent.match(/<row/g)).toHaveLength(501);
  expect(sent).toContain('r="T1"');
  expect(sent).not.toContain('r="U1"');
  expect(found.slices.every((slice) => slice.endsWith('</row></sheetData></worksheet>'))).toBe(true);
});
test('a cell with a style alone is not counted, a formula never computed is', () => {
  const styled = '<row r="900" s="1"/><row r="901"><c r="ZZ901" s="1"/></row>';
  expect(pickRows(sheetXml(styled))).toMatchObject({ rows: 0, columns: 0, slices: [] });
  const cells = (cell: string) => pickRows(sheetXml(`<row><c/>${cell}</row>`));
  expect(cells('<c><f>1+1</f></c>')).toMatchObject({ rows: 1, columns: 2 });
  expect(cells('<c><f>1+1</f><v></v></c>')).toMatchObject({ rows: 1, columns: 2 });
  expect(cells('<c><f>1+1</f><v/></c>')).toMatchObject({ rows: 1, columns: 2 });
  // Computed: its value is an empty text.
  expect(cells('<c t="str"><f>""</f><v></v></c>')).toMatchObject({ rows: 0, columns: 0 });
  expect(pickRows('<worksheet/>')).toMatchObject({ rows: 0, slices: [], cols: [] });
});
test('gives the descriptions of the columns', () => {
  const text = sheetXml('').replace(
    '<sheetData>',
    '<cols><col min="1" max="2" hidden="1"/></cols><sheetData>',
  );
  expect(pickRows(text).cols).toEqual([
    expect.stringContaining('<cols><col min="1" max="2" hidden="1"/></cols>'),
  ]);
});
test('a row or an answer that is too long is refused', () => {
  const cell = (length: number) => `<row><c t="str"><v>${'x'.repeat(length)}</v></c></row>`;
  expect(() => pickRows(sheetXml(cell(200_000)))).toThrow(failure('too-large', 'row'));
  expect(() => pickRows(sheetXml(cell(190_000).repeat(60)))).toThrow(failure('too-large', 'sheet'));
  // What is written around each slice counts too.
  const head = `<a x="${'x'.repeat(150_000)}">`;
  expect(pickElements(`${head}<i/></a>`, 'a', 'i')).toHaveLength(1);
  expect(() => pickElements(`${head}${'<i/>'.repeat(20_000)}</a>`, 'a', 'i')).toThrow(
    failure('too-large', 'sheet'),
  );
});
test.each([
  ['rows', '<row>'],
  ['closed rows', '<row></row>'],
  ['cells', '<row><c><v>1</v></c></row>'],
  ['marks', '<'],
  ['quotation marks', '<row a="'],
  ['names', '<rowrow'],
  ['nested elements', '<c>'],
])('stays fast with 10 MB of %s', (_, unit) => {
  const text = sheetXml(unit.repeat(10_000_000 / unit.length));
  const start = performance.now();
  try {
    expect(pickRows(text).slices.length).toBeLessThan(10);
  } catch (error) {
    expect(error).toMatchObject({ name: 'ImportError' });
  }
  expect(performance.now() - start).toBeLessThan(8000);
});
