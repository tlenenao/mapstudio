import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { pdfToPng, pngSheet } from './png.ts';
import { documentOf } from './testing/documents.ts';

// Stands for Ghostscript: keeps its arguments and its input, and writes the smallest picture.
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
let folder: string;
const { signal } = new AbortController();
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'render-test-'));
  const script = `#!/bin/sh
printf '%s\\n' "$@" > ${folder}/args
for arg; do
  case "$arg" in
    -sOutputFile=*) echo ${PIXEL} | base64 -d > "\${arg#-sOutputFile=}" ;;
    *.pdf) cp "$arg" ${folder}/in.pdf ;;
  esac
done
`;
  await writeFile(join(folder, 'gs'), script);
  await chmod(join(folder, 'gs'), 0o755);
  vi.stubEnv('PATH', `${folder}:${process.env.PATH}`);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true });
});

async function pdfOf(width: number, height: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage([width, height + 2]).setMediaBox(0, 2, width, height);
  return pdf.save();
}
const read = async () => {
  const args = (await readFile(join(folder, 'args'), 'utf8')).trim().split('\n');
  return { args, input: await readFile(join(folder, 'in.pdf')) };
};

test.each([
  ['square', 810, 810, '-r192', '-g2160x2160'],
  ['banner', 1125, 375, '-r192', '-g3000x1000'],
  ['a4-portrait', 595.2756, 841.8898, '-r300', '-g2480x3508'],
  ['a3-landscape', 1190.5512, 841.8898, '-r300', '-g4961x3508'],
] as const)('a page of format %s has its exact size in pixels', async (format, width, height, dpi, size) => {
  const document = documentOf([], { format });
  const sheet = pngSheet(document);
  const pdf = await pdfOf(...sheet);
  const png = await pdfToPng(pdf, document, signal);
  const { args, input } = await read();
  // Holds the maps, which are read only in their own process.
  expect(input.equals(pdf)).toBe(true);
  expect(args).toEqual(
    expect.arrayContaining([
      '-dSAFER',
      '-sDEVICE=png16m',
      '-dTextAlphaBits=4',
      '-dGraphicsAlphaBits=4',
      '-dFIXEDMEDIA',
      dpi,
      size,
    ]),
  );
  // Whole pixels: a part of a pixel would leave a pale line at an edge.
  const pixels = sheet.map((points) => (points / 72) * Number(dpi.slice(2)));
  expect(`-g${pixels.map((n) => n.toFixed(3)).join('x')}`).toBe(size.replace(/\d+/g, '$&.000'));
  for (const [i, points] of [width, height].entries())
    expect(Math.abs((sheet[i] ?? 0) - points)).toBeLessThan(0.4);
  expect(Buffer.from(png).includes('Creation Time')).toBe(true);
});
test('nothing of the document reaches the arguments', async () => {
  await pdfToPng(
    await pdfOf(810, 810),
    documentOf([], { format: 'square', title: '-sDEVICE=pdfwrite' }),
    signal,
  );
  expect((await read()).args.join(' ')).not.toContain('pdfwrite');
});
test('a document without a page is refused, not taken for an A4', async () => {
  const document = { ...documentOf(), pages: [] } as unknown as ReturnType<typeof documentOf>;
  await expect(pdfToPng(await pdfOf(595, 842), document, signal)).rejects.toThrow();
});
test('a picture given up is not made', async () => {
  const reason = new Error('given up');
  const png = pdfToPng(await pdfOf(595, 842), documentOf(), AbortSignal.abort(reason));
  await expect(png).rejects.toBe(reason);
});
