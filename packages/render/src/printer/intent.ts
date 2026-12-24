import { fileURLToPath } from 'node:url';

/** ISO Coated v2, made from the FOGRA39 data. */
export const DEFAULT_PROFILE = fileURLToPath(new URL('../../assets/ISOcoated_v2_bas.ICC', import.meta.url));

// The bytes of a gradient once drawn: a sheet of A3 with its bleed and its marks, in four inks, at 300 dpi. By
// default Ghostscript lowers the definition of any gradient of more than 256 kB.
const MAX_GRADIENT = 75_000_000;

// Quality of the pictures, which are all packed again: the best the filter offers, with all the details of colour.
const PICTURES = `<< /ColorImageDict << /QFactor 0.15 /Blend 1 /HSamples [1 1 1 1] /VSamples [1 1 1 1] >> >>
  setdistillerparams`;

// `PrinterProfile` is given as an option: a path is never written inside a program.
const intent = (condition: string) => `${PICTURES}
  [/_objdef {icc} /type /stream /OBJ pdfmark
  [{icc} << /N 4 >> /PUT pdfmark
  [{icc} PrinterProfile (r) file /PUT pdfmark
  [{Catalog} << /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX ${condition} /DestOutputProfile {icc} >>] >>
  /PUT pdfmark
  [/GTS_PDFXVersion (PDF/X-4) /Trapped /False /DOCINFO pdfmark`;

/** Options that turn a PDF into PDF/X-4 in the inks of `profile`, the path of an ICC profile. */
export function printerOptions(profile: string, from: string, to: string): string[] {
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
    '-dAutoFilterColorImages=false',
    '-dColorImageFilter=/DCTEncode',
    `-dMaxShadingBitmapSize=${MAX_GRADIENT}`,
    '-o',
    to,
    '-c',
    intent(condition),
    '-f',
    from,
  ];
}
