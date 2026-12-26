import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ComputedDocument, type ExportWarning, MAX_FILE_BYTES } from '@mapstudio/core';
import { PDFArray, PDFDict, type PDFDocument, PDFName, PDFNumber, type PDFPage, PDFString } from 'pdf-lib';
import type { Making } from './browsers.ts';
import { formatOf } from './export-pdf.ts';
import { failure, tooLarge } from './failure.ts';
import { runGhostscript, withTempFolder } from './files.ts';
import { setPdfMetadata } from './metadata.ts';
import { loadPdf } from './pdf.ts';
import { blackenPdf, TOO_LONG } from './printer/black.ts';
import { type Box, MARKS, pageBoxes } from './printer/boxes.ts';
import { DEFAULT_PROFILE, printerOptions } from './printer/intent.ts';
import { countObjects, everything, INKS, verifyPrinterPdf } from './printer/verify.ts';
import { runThread } from './thread.ts';

export type PrinterResult = { pdf: Uint8Array; warnings: ExportWarning[] };

const name = PDFName.of;
// Points. Chromium rounds the size of a sheet.
const ROUNDING = 1.5;

function setBoxes(page: PDFPage, document: ComputedDocument): void {
  const sheet = page.getMediaBox();
  const { media, bleed, trim } = pageBoxes(formatOf(document), document.bleed, MARKS);
  const [, , width, height] = media;
  if (Math.abs(sheet.width - width) > ROUNDING || Math.abs(sheet.height - height) > ROUNDING)
    throw new Error('The sheet has no room for the bleed and the marks, or too much');
  // From the top, where the page starts.
  const shift = sheet.y + sheet.height - height;
  const place = ([x0, y0, x1, y1]: Box) =>
    [sheet.x + x0, shift + y0, x1 - x0, y1 - y0] as [number, number, number, number];
  page.setMediaBox(...place(media));
  page.setBleedBox(...place(bleed));
  page.setTrimBox(...place(trim));
}

// The layers of the maps need a name for their settings, and none that a reader changes by itself.
function nameLayers(pdf: PDFDocument): void {
  const settings = pdf.catalog.lookupMaybe(name('OCProperties'), PDFDict)?.lookupMaybe(name('D'), PDFDict);
  settings?.set(name('Name'), PDFString.of('Default'));
  settings?.delete(name('AS'));
}

// Chromium writes one for each link. Paper has none, and with any annotation Ghostscript gives up PDF/X.
function removeLinks({ node }: PDFPage): void {
  const annots = node.Annots();
  for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--)
    if (annots?.lookupMaybe(i, PDFDict)?.lookup(name('Subtype')) === name('Link')) annots.remove(i);
}

// Whether the four inks that replace a spot colour are the black one alone, as strong as it. Its greys then stay in it.
function isBlackInk(space: PDFArray): boolean {
  const tint = space.lookup(3);
  if (space.lookup(2) !== name('DeviceCMYK') || !(tint instanceof PDFDict)) return false;
  const is = (key: string, value: string) => String(tint.lookup(name(key))) === value;
  return is('FunctionType', '2') && is('N', '1') && is('C0', '[ 0 0 0 0 ]') && is('C1', '[ 0 0 0 1 ]');
}
// A spot colour would ask for a fifth ink. Ghostscript converts a list of inks (DeviceN), and leaves a single one
// (Separation) as it is. It takes a list with one of the four for something else, black for cyan: all get other names.
// ponytail: under a palette, it converts neither. `verifyPrinterPdf` then refuses the file.
function mixSpotColours(pdf: PDFDocument): void {
  for (const space of everything(pdf)) {
    if (!(space instanceof PDFArray) || space.size() < 4) continue;
    const [family, inks] = [space.lookup(0), space.lookup(1)];
    if (family !== name('Separation') && family !== name('DeviceN')) continue;
    const names = inks instanceof PDFArray ? inks.asArray().map((_, i) => inks.lookup(i)) : [inks];
    const [first] = names;
    const isOurs = names.length === 1 && (INKS.has(first) || isBlackInk(space));
    space.set(0, name(isOurs ? 'Separation' : 'DeviceN'));
    const renamed = names.map((ink, i) => (ink === name('None') ? 'None' : `Ink${i}`));
    space.set(1, isOurs ? (INKS.has(first) ? (first as PDFName) : name('Black')) : pdf.context.obj(renamed));
    // What it says of each ink, by its name.
    if (space.size() > 4) space.remove(4);
  }
}

// What changes although the conversion succeeds. Our own drawings hold neither: they come from a map.
function warningsOf(pdf: PDFDocument): ExportWarning[] {
  const warnings = new Set<ExportWarning>();
  const plain = [undefined, name('Normal'), name('Compatible')];
  for (const dict of everything(pdf)) {
    if (dict instanceof PDFArray) continue;
    if (dict.has(name('ShadingType'))) warnings.add('gradient-rasterized');
    const faint = ['ca', 'CA'].some((key) => {
      const alpha = dict.lookup(name(key));
      return alpha instanceof PDFNumber && alpha.asNumber() < 1;
    });
    const mask = dict.lookup(name('SMask'));
    if (faint || (mask && mask !== name('None')) || !plain.includes(dict.lookup(name('BM')) as PDFName))
      warnings.add('transparency-shift');
  }
  return [...warnings].sort();
}

/** The map to blame, when the page that holds too much has only one. */
function blame(error: unknown, { pages }: ComputedDocument): unknown {
  const { code, page = -1 } = error as { code?: string; page?: number };
  const maps = pages[page]?.blocks.filter(
    ({ content }) => content.kind === 'map' && content.files.pdf !== null,
  );
  return code === TOO_LONG && maps?.length === 1
    ? Object.assign(error as Error, { block: maps[0]?.id })
    : error;
}
/** What Ghostscript gets, from the sheets as printed. */
export async function prepare(printed: Uint8Array, document: ComputedDocument) {
  const source = await loadPdf(printed);
  const pages = source.getPages();
  if (pages.length !== document.pages.length)
    throw new Error(`${pages.length} pages to convert instead of ${document.pages.length}`);
  const warnings = warningsOf(source);
  mixSpotColours(source);
  try {
    blackenPdf(source);
  } catch (error) {
    throw blame(error, document);
  }
  for (const page of pages) setBoxes(page, document);
  nameLayers(source);
  for (const page of pages) removeLinks(page);
  setPdfMetadata(source, document);
  const before = await source.save();
  // What is too long to check is refused now, not after Ghostscript.
  const written = await loadPdf(before);
  try {
    if (pages.some((_, i) => countObjects(written, false, i).isHidden)) warnings.push('hidden-content');
  } catch (error) {
    throw blame(error, document);
  }
  return { before, warnings: warnings.sort() };
}

// The maps come from outside: their files are read in a process of their own, with a limit on its memory. `signal` is
// the only limit on its time.
const TASKS = { prepare, verify: verifyPrinterPdf };
type Tasks = typeof TASKS;
async function inProcess<Name extends keyof Tasks>(
  signal: AbortSignal,
  task: Name,
  ...input: Parameters<Tasks[Name]>
): Promise<Awaited<ReturnType<Tasks[Name]>>> {
  return runThread<Awaited<ReturnType<Tasks[Name]>>>(import.meta.url, { task, input }, signal, {
    label: 'the printer PDF',
    refuse: (code) =>
      code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? Object.assign(failure(422, 'The page needs too much memory to convert'), { code: TOO_LONG })
        : undefined,
  });
}

// For the log. Said before the work: Ghostscript would fail later, and a map would be blamed.
async function checkProfile(profile: string): Promise<void> {
  const file = await readFile(profile).catch((cause) => {
    throw new Error('PRINTER_ICC_FILE cannot be read', { cause });
  });
  // Its class, then its inks.
  if (file.toString('latin1', 12, 20) !== 'prtrCMYK')
    throw new Error('PRINTER_ICC_FILE is not the CMYK profile of a printer');
}

/**
 * A PDF declared as PDF/X-4, not validated, in the inks of `profile`, from sheets printed with their bleed and a
 * band of `MARKS` around it, maps included. Fails rather than give a file in which something was lost: see
 * `verifyPrinterPdf` for what is checked.
 */
export async function toPrinterPdf(
  { signal }: Pick<Making, 'signal'>,
  printed: Uint8Array,
  document: ComputedDocument,
  profile = DEFAULT_PROFILE,
): Promise<PrinterResult> {
  await checkProfile(profile);
  const { before, warnings } = await inProcess(signal, 'prepare', printed, document);
  const pdf = await withTempFolder(async (folder) => {
    const [from, to] = [join(folder, 'page.pdf'), join(folder, 'printer.pdf')];
    await writeFile(from, before);
    await runGhostscript(printerOptions(profile, document.metadata, from, to), signal);
    if ((await stat(to)).size > MAX_FILE_BYTES) throw tooLarge();
    return readFile(to);
  });
  const problems = await inProcess(signal, 'verify', before, pdf);
  if (problems.length > 0)
    throw new Error('The printer PDF is not as expected', { cause: new Error(problems.join('; ')) });
  return { pdf, warnings };
}

// For `runThread`.
export const apart = ({ task, input }: { task: keyof Tasks; input: unknown[] }) =>
  (TASKS[task] as (...input: unknown[]) => unknown)(...input);
