import { decodePDFRawStream, PDFDict, type PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib';

/**
 * The fonts draw U+2019 and U+02BC with one glyph, and Chromium notes the second: « l’été » is then copied, searched
 * and read aloud with a letter that nobody typed. French only uses the first. In the ToUnicode table of each font.
 */
export function fixApostrophes(pdf: PDFDocument): void {
  const { context } = pdf;
  for (const [, font] of context.enumerateIndirectObjects()) {
    if (!(font instanceof PDFDict) || font.get(PDFName.of('Type')) !== PDFName.of('Font')) continue;
    const ref = font.get(PDFName.of('ToUnicode'));
    const stream = context.lookup(ref);
    if (!(ref instanceof PDFRef && stream instanceof PDFRawStream)) continue;
    const table = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    // « <glyph> <character> », one to a line. The `pdf` job fails if Chromium writes it in another way.
    const fixed = table.replace(/^(<[\dA-F]+> )<02BC>$/gim, '$1<2019>');
    if (fixed !== table) context.assign(ref, context.flateStream(fixed));
  }
}
