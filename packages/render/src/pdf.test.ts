import { PDFName, PDFRawStream, PDFRef } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { loadPdf } from './pdf.ts';

// The length of the stream: in its dictionary, in an object, or in one packed with others, as Ghostscript does.
type Length = 'direct' | 'object' | 'packed';
function fileOf(
  data: string,
  { between = '', length = 'packed' as Length, size = data.length } = {},
): Uint8Array {
  const packed = `5 0 ${size}`;
  const lengths = {
    direct: '',
    object: `5 0 obj\n${size}\nendobj`,
    packed: `6 0 obj\n<</Type/ObjStm/N 1/First 4/Length ${packed.length}>>stream\n${packed}\nendstream\nendobj`,
  };
  return Buffer.from(
    [
      '%PDF-1.6',
      '1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj',
      '2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj',
      '3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Contents 4 0 R>>\nendobj',
      `4 0 obj\n<</Length ${length === 'direct' ? size : '5 0 R'}>>stream\n${data}${between}endstream\nendobj`,
      lengths[length],
      'trailer\n<</Size 7/Root 1 0 R>>\nstartxref\n0\n%%EOF\n',
    ].join('\n'),
    'latin1',
  );
}
const dataOf = async (file: Uint8Array) => {
  const stream = (await loadPdf(file)).context.lookup(PDFRef.of(4));
  if (!(stream instanceof PDFRawStream)) throw new Error('Not a stream');
  return Buffer.from(stream.contents).toString('latin1');
};

describe('loadPdf', () => {
  for (const end of ['', '\n', '\r', '\r\n', '\n\n', ' '])
    for (const between of ['', '\n', '\r\n'])
      it(`keeps a stream that ends with ${JSON.stringify(end)}, then ${JSON.stringify(between)}`, async () => {
        const data = `0 0 9 9 re f${end}`;
        for (const length of ['direct', 'object', 'packed'] as const) {
          const file = fileOf(data, { between, length });
          expect(await dataOf(file)).toBe(data);
          // Neither when it is written again.
          for (const useObjectStreams of [false, true])
            expect(await dataOf(await (await loadPdf(file)).save({ useObjectStreams }))).toBe(data);
        }
      });
  it('keeps the words of a stream in its data', async () => {
    const data = '(stream) Tj (endstream) Tj (endstream) Tj\n';
    expect(await dataOf(fileOf(data))).toBe(data);
  });
  it('looks for the end when the length is wrong or missing', async () => {
    const data = '0 0 9 9 re f';
    for (const length of ['direct', 'object', 'packed'] as const)
      for (const size of [0, 3, -5, 99999])
        expect(await dataOf(fileOf(data, { between: '\n', length, size }))).toBe(data);
  });
  it('leaves the metadata as they are', async () => {
    expect((await loadPdf(fileOf(''))).context.trailerInfo.Info).toBeUndefined();
    expect((await loadPdf(fileOf(''))).catalog.has(PDFName.of('Metadata'))).toBe(false);
  });
});
