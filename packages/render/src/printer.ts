import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { ComputedDocument } from '@mapstudio/core';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString } from 'pdf-lib';
import type { Making } from './browsers.ts';
import { formatOf } from './export-pdf.ts';
import { failure } from './failure.ts';
import { runGhostscript, withTempFolder } from './files.ts';
import { setPdfMetadata } from './metadata.ts';
import { blackenPdf } from './printer/black.ts';
import { type Box, MARKS, pageBoxes } from './printer/boxes.ts';
import { DEFAULT_PROFILE, printerOptions } from './printer/intent.ts';
import { countObjects, everything, resultTooLong, verifyPrinterPdf } from './printer/verify.ts';

export type PrinterWarning = 'gradient-rasterized' | 'transparency-shift';
export type PrinterResult = { pdf: Uint8Array; warnings: PrinterWarning[] };

const name = PDFName.of;
// Points. Chromium rounds the size of a sheet.
const ROUNDING = 1.5;

function setBoxes(pdf: PDFDocument, document: ComputedDocument): void {
  const page = pdf.getPage(0);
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
function removeLinks(pdf: PDFDocument): void {
  const annots = pdf.getPage(0).node.Annots();
  for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--)
    if (annots?.lookupMaybe(i, PDFDict)?.lookup(name('Subtype')) === name('Link')) annots.remove(i);
}

// What changes although the conversion succeeds. Our own drawings hold neither: they come from a map.
function warningsOf(pdf: PDFDocument): PrinterWarning[] {
  const warnings = new Set<PrinterWarning>();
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

// Bytes. Outside the heap of the thread too. An A3 sheet covered by a photograph takes 20 MB.
const MAX_RESULT = 128 * 1024 * 1024;
// 32 is enough for every real page of the trials, 256 for the longest drawing that is read.
const MAX_HEAP_MB = 256;

/** What Ghostscript gets, from a sheet as printed. */
export async function prepare(printed: Uint8Array, document: ComputedDocument) {
  const source = await PDFDocument.load(printed, { updateMetadata: false });
  if (source.getPageCount() !== 1) throw new Error(`${source.getPageCount()} pages to convert`);
  const warnings = warningsOf(source);
  blackenPdf(source);
  setBoxes(source, document);
  nameLayers(source);
  removeLinks(source);
  setPdfMetadata(source, document);
  const before = await source.save();
  // What is too long to check is refused now, not after Ghostscript.
  countObjects(await PDFDocument.load(before, { updateMetadata: false }));
  return { before, warnings };
}

// The maps come from outside: their files are read in a thread of their own, with a limit on its memory. `signal` is
// the only limit on its time.
const TASKS = { prepare, verify: verifyPrinterPdf };
type Tasks = typeof TASKS;
async function inThread<Name extends keyof Tasks>(
  signal: AbortSignal,
  task: Name,
  ...input: Parameters<Tasks[Name]>
): Promise<Awaited<ReturnType<Tasks[Name]>>> {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<Awaited<ReturnType<Tasks[Name]>>>();
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { printer: { task, input } },
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
  });
  const stopped = () => reject(signal.reason);
  signal.addEventListener('abort', stopped);
  worker.once('message', resolve);
  worker.once('error', (error: NodeJS.ErrnoException) =>
    reject(
      error.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? failure(422, 'The page needs too much memory to convert')
        : error,
    ),
  );
  // Without effect after a result or an error.
  worker.once('exit', () => reject(new Error('The thread of the printer PDF stopped')));
  try {
    return await promise;
  } finally {
    signal.removeEventListener('abort', stopped);
    await worker.terminate();
  }
}

/**
 * A PDF declared as PDF/X-4, not validated, in the inks of `profile`, from one sheet printed with its bleed and a band
 * of `MARKS` around it, maps included. Fails rather than give a file in which something was lost: see
 * `verifyPrinterPdf` for what is checked.
 */
export async function toPrinterPdf(
  { signal }: Pick<Making, 'signal'>,
  printed: Uint8Array,
  document: ComputedDocument,
  profile = DEFAULT_PROFILE,
): Promise<PrinterResult> {
  const { before, warnings } = await inThread(signal, 'prepare', printed, document);
  const pdf = await withTempFolder(async (folder) => {
    const [from, to] = [join(folder, 'page.pdf'), join(folder, 'printer.pdf')];
    await writeFile(from, before);
    await runGhostscript(printerOptions(profile, document.metadata, from, to), signal);
    if ((await stat(to)).size > MAX_RESULT) throw resultTooLong();
    return readFile(to);
  });
  const problems = await inThread(signal, 'verify', before, pdf);
  if (problems.length > 0)
    throw new Error('The printer PDF is not as expected', { cause: new Error(problems.join('; ')) });
  return { pdf, warnings };
}

if (!isMainThread && workerData?.printer) {
  const { task, input } = workerData.printer;
  parentPort?.postMessage(await (TASKS[task as keyof Tasks] as (...input: unknown[]) => unknown)(...input));
}
