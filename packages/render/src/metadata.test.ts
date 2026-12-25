import { crc32, deflateSync } from 'node:zlib';
import { PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { expect, test } from 'vitest';
import { pngWithMetadata, setPdfMetadata } from './metadata.ts';
import { documentOf } from './testing/documents.ts';

const document = documentOf();
const { title, metadata } = document;

async function pdf(facts = {}): Promise<Uint8Array> {
  const file = await PDFDocument.create();
  file.addPage();
  setPdfMetadata(file, { title, metadata: { ...metadata, ...facts } });
  return file.save();
}
test('a PDF tells its title, author, date and revision', async () => {
  const read = await PDFDocument.load(await pdf(), { updateMetadata: false });
  expect(read.getTitle()).toBe(title);
  expect(read.getAuthor()).toBe(metadata.author);
  expect(read.getCreationDate()?.toISOString()).toBe(metadata.date);
  expect(read.getModificationDate()?.toISOString()).toBe(metadata.date);
  const info = read.context.lookup(read.context.trailerInfo.Info, PDFDict);
  expect(info.lookup(PDFName.of('Revision'), PDFHexString).decodeText()).toBe('7');
  expect(info.has(PDFName.of('Sources'))).toBe(false);
});
test('a PDF tells the sources of its data, if there are any', async () => {
  const infoOf = async (facts: object) => {
    const { context } = await PDFDocument.load(await pdf(facts), { updateMetadata: false });
    return context.lookup(context.trailerInfo.Info, PDFDict);
  };
  const info = await infoOf({ sources: ['Registre', 'Enquête (1)'] });
  expect(info.lookup(PDFName.of('Sources'), PDFHexString).decodeText()).toBe('Registre ; Enquête (1)');
  expect((await infoOf({ sources: [] })).has(PDFName.of('Sources'))).toBe(false);
});
test('two calls give the same PDF', async () => {
  const first = await pdf();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(Buffer.from(await pdf()).equals(first)).toBe(true);
});

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}
const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const PIXEL = [
  chunk('IHDR', Buffer.from('00000001000000010800000000', 'hex')),
  chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
  chunk('IEND', Buffer.alloc(0)),
];
function chunksOf(png: Uint8Array): { type: string; data: Buffer }[] {
  const file = Buffer.from(png);
  expect(file.subarray(0, 8)).toEqual(SIGNATURE);
  const chunks = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    const body = file.subarray(at + 4, at + 8 + length);
    expect(file.readUInt32BE(at + 8 + length)).toBe(crc32(body));
    chunks.push({ type: body.subarray(0, 4).toString('latin1'), data: body.subarray(4) });
    at += length + 12;
  }
  return chunks;
}
test('a PNG tells its title, author, date and revision, and keeps its picture', () => {
  const png = pngWithMetadata(Buffer.concat([SIGNATURE, ...PIXEL]), document);
  const chunks = chunksOf(png);
  expect(chunks.map(({ type }) => type)).toEqual(['IHDR', 'iTXt', 'iTXt', 'iTXt', 'iTXt', 'IDAT', 'IEND']);
  const texts = chunks
    .filter(({ type }) => type === 'iTXt')
    .map(({ data }) => {
      const end = data.indexOf(0);
      // Not compressed, without a language or a translated keyword.
      expect([...data.subarray(end, end + 5)]).toEqual([0, 0, 0, 0, 0]);
      return [data.subarray(0, end).toString('latin1'), data.subarray(end + 5).toString('utf8')];
    });
  expect(texts).toEqual([
    ['Title', title],
    ['Author', metadata.author],
    ['Creation Time', metadata.date],
    ['Revision', '7'],
  ]);
  expect(Buffer.from(pngWithMetadata(Buffer.concat([SIGNATURE, ...PIXEL]), document)).equals(png)).toBe(true);
});
test('refuses what is not a PNG', () => {
  expect(() => pngWithMetadata(Buffer.from('%PDF-1.7 and more than a signature'), document)).toThrow('PNG');
});
