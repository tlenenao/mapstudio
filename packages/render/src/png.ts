import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ComputedDocument, convert } from '@mapstudio/core';
import { formatOf, type Sheet } from './export-pdf.ts';
import { runGhostscript, withTempFolder } from './files.ts';
import { pngWithMetadata } from './metadata.ts';

// Twice the pixels of a screen format; the usual definition of a printer.
const DPI = { screen: 192, print: 300 };

function pixelsOf(document: ComputedDocument): { dpi: number; width: number; height: number } {
  const { medium, ...format } = formatOf(document);
  const dpi = DPI[medium];
  const [width, height] = [format.width, format.height].map((mm) =>
    Math.round((convert(mm, 'mm', 'pt') / 72) * dpi),
  ) as [number, number];
  return { dpi, width, height };
}
/**
 * The sheet to give to `exportPdf`. Whole pixels: a part of a pixel would leave a pale line at an edge. The page is
 * painted a little beyond its edges.
 */
export function pngSheet(document: ComputedDocument): Sheet {
  const { dpi, width, height } = pixelsOf(document);
  return [(width / dpi) * 72, (height / dpi) * 72];
}

/** From a PDF of `exportPdf` on a `pngSheet`. */
export async function pdfToPng(
  pdf: Uint8Array,
  document: ComputedDocument,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const { dpi, width, height } = pixelsOf(document);
  return withTempFolder(async (folder) => {
    const [from, to] = [join(folder, 'page.pdf'), join(folder, 'page.png')];
    await writeFile(from, pdf);
    const smooth = ['-dTextAlphaBits=4', '-dGraphicsAlphaBits=4'];
    const size = [`-r${dpi}`, `-g${width}x${height}`, '-dFIXEDMEDIA'];
    await runGhostscript(['-sDEVICE=png16m', ...smooth, ...size, `-sOutputFile=${to}`, from], signal);
    return pngWithMetadata(await readFile(to), document);
  });
}
