import type { ComputedDocument } from '@mapstudio/core';
import type { Making } from './browsers.ts';
import { printLayers } from './export-pdf.ts';
import { failure } from './failure.ts';
import { type MapFrame, overlay } from './overlay.ts';
import { TOO_LONG } from './printer/black.ts';
import { MARKS } from './printer/boxes.ts';
import { type PrinterResult, toPrinterPdf } from './printer.ts';

type Failed = Error & { block?: string; code?: string; statusCode?: number };
/**
 * The page with its bleed and its crop marks, in the inks of `profile`: the path of an ICC profile. When the maps
 * make it fail, says which one, if one of them fails alone and if there is time left. A page too long to convert is
 * refused at once.
 */
export async function exportPrinterPdf(
  making: Making,
  document: ComputedDocument,
  profile?: string,
): Promise<PrinterResult> {
  const { signal } = making;
  const { below, above, maps } = await printLayers(making, document, { marks: MARKS });
  const convertWith = async (some: readonly MapFrame[]) => {
    const input = { below, above, maps: some, offset: document.bleed + MARKS, band: MARKS };
    return toPrinterPdf(making, above ? await overlay(input, signal) : below, document, profile);
  };
  try {
    return await convertWith(maps);
  } catch (error) {
    const { block: named, code, message, statusCode } = error as Failed;
    // Too large a file is made of everything on the page.
    if (signal.aborted || maps.length === 0 || named !== undefined || statusCode === 413 || code === TOO_LONG)
      throw error;
    const fails = (some: readonly MapFrame[]) =>
      convertWith(some).then(
        () => false,
        () => true,
      );
    // Not the maps: the page, the profile or Ghostscript itself. Or no time left to know.
    if (await fails([])) throw error;
    let block = maps.length === 1 ? maps[0]?.id : undefined;
    if (!block)
      for (const map of maps) {
        const isBad = await fails([map]);
        if (signal.aborted) break;
        if (isBad) {
          block = map.id;
          break;
        }
      }
    throw Object.assign(failure(422, message), { cause: error, block });
  }
}
