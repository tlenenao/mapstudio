import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ComputedDocument, convert, FORMATS } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import { exportTimeout } from './export-pdf.ts';
import { runGhostscript, withTempFolder } from './files.ts';
import { pngWithMetadata } from './metadata.ts';

// Twice the pixels of a screen format; the usual definition of a printer.
const DPI = { screen: 192, print: 300 };

/** From the final PDF of `exportPdf`, whose sheet is painted a little beyond the edges of the page. */
export async function pdfToPng(pdf: Uint8Array, document: ComputedDocument): Promise<Uint8Array> {
  const format = FORMATS[document.pages[0]?.format ?? 'a4-portrait'];
  const dpi = DPI[format.medium];
  const [width, height] = [format.width, format.height].map((mm) =>
    Math.round((convert(mm, 'mm', 'pt') / 72) * dpi),
  ) as [number, number];
  // Whole pixels, from the top left corner: a part of a pixel would leave a pale line at an edge.
  const file = await PDFDocument.load(pdf, { updateMetadata: false });
  const page = file.getPage(0);
  const box = page.getMediaBox();
  const [w, h] = [(width / dpi) * 72, (height / dpi) * 72];
  page.setMediaBox(box.x, box.y + box.height - h, w, h);
  const input = await file.save();
  return withTempFolder(async (folder) => {
    const [from, to] = [join(folder, 'page.pdf'), join(folder, 'page.png')];
    await writeFile(from, input);
    const smooth = ['-dTextAlphaBits=4', '-dGraphicsAlphaBits=4'];
    const size = [`-r${dpi}`, `-g${width}x${height}`, '-dFIXEDMEDIA'];
    await runGhostscript(
      ['-sDEVICE=png16m', ...smooth, ...size, `-sOutputFile=${to}`, from],
      exportTimeout(document),
    );
    return pngWithMetadata(await readFile(to), document);
  });
}
