import { fileURLToPath } from 'node:url';
import type { ComputedDocument } from '@mapstudio/core';

/** ISO Coated v2, made from the FOGRA39 data. */
export const DEFAULT_PROFILE = fileURLToPath(new URL('../../assets/ISOcoated_v2_bas.ICC', import.meta.url));

// The bytes of a gradient once drawn, in four inks. Ghostscript draws it at 720 dpi, then halves it until it is small
// enough, 256 kB by default: this is the largest sheet, A3 with 10 mm of bleed and its marks, at 360 dpi.
const MAX_GRADIENT = 125_000_000;

// All pictures are packed again: the best quality of the filter, with all the details of colour. Ghostscript chooses
// between that and a filter without loss. It must: told which one to use, it leaves out, without a word, every gradient
// of 512 kB or more (10.08.1, `setup_image_compression`).
const PICTURES = `<< /ColorACSImageDict << /QFactor 0.15 /Blend 1 /HSamples [1 1 1 1] /VSamples [1 1 1 1] >> >>
  setdistillerparams`;

// `PrinterProfile` is given as an option: a path is never written inside a program.
const intent = (condition: string, date: string, revision: number) => `${PICTURES}
  [/_objdef {icc} /type /stream /OBJ pdfmark
  [{icc} << /N 4 >> /PUT pdfmark
  [{icc} PrinterProfile (r) file /PUT pdfmark
  [{Catalog} << /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX ${condition} /DestOutputProfile {icc} >>] >>
  /PUT pdfmark
  [/GTS_PDFXVersion (PDF/X-4) /Trapped /False /CreationDate (${date}) /ModDate (${date}) /Revision (${revision})
  /DOCINFO pdfmark`;

/**
 * Options that turn a PDF into one declared as PDF/X-4, not validated, in the inks of `profile`, the path of an ICC
 * profile. Ghostscript keeps the title and the author of the file, not its date nor its revision.
 */
export function printerOptions(
  profile: string,
  metadata: ComputedDocument['metadata'],
  from: string,
  to: string,
): string[] {
  // Digits only.
  const date = `D:${new Date(metadata.date).toISOString().slice(0, 19).replace(/\D/g, '')}Z`;
  // The name is that of a registered printing condition: it would be false for the profile of someone else.
  const condition =
    profile === DEFAULT_PROFILE
      ? '/OutputConditionIdentifier (FOGRA39) /RegistryName (http://www.color.org) /Info (ISO Coated v2)'
      : '/OutputConditionIdentifier (Custom) /Info (See the embedded profile)';
  return [
    `--permit-file-read=${profile}`,
    '-sDEVICE=pdfwrite',
    '-dPDFX=4',
    '-dCompatibilityLevel=1.6',
    '-sColorConversionStrategy=CMYK',
    '-sProcessColorModel=DeviceCMYK',
    `-sOutputICCProfile=${profile}`,
    `-sPrinterProfile=${profile}`,
    '-dAutoRotatePages=/None',
    '-dDownsampleColorImages=false',
    '-dDownsampleGrayImages=false',
    '-dDownsampleMonoImages=false',
    `-dMaxShadingBitmapSize=${MAX_GRADIENT}`,
    '-o',
    to,
    '-c',
    intent(condition, date, metadata.revision),
    '-f',
    from,
  ];
}
