import { ImportError, type ReadResult } from './cells.ts';
import { readCsv } from './csv.ts';
import { openZip, pickElements, pickRows } from './zip.ts';

export type Question =
  /** Answered by a `ReadResult`, or by null for a workbook, whose parts come next. */
  | { file: File }
  /** Answered by null when the part does not exist, or by documents. */
  | { part: string; container: string; item: string; ranks?: readonly number[] }
  /** Answered by null when the part does not exist, or by `Rows`. */
  | { sheet: string };

const COMPOUND = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
let textOf: ReturnType<typeof openZip> | undefined;

// Old workbooks and protected ones are both compound files; the names of their streams are in UTF-16.
function refuseCompound(bytes: Uint8Array): never {
  const text = new TextDecoder('windows-1252').decode(bytes);
  const holds = (stream: string) => text.includes([...stream].join('\0'));
  if (holds('EncryptedPackage')) throw new ImportError('encrypted');
  throw new ImportError(holds('Workbook') || holds('Book') ? 'old-excel' : 'not-a-table');
}
async function open(file: File): Promise<ReadResult | null> {
  const buffer = await file.arrayBuffer().catch(() => {
    throw new ImportError('unreadable');
  });
  const bytes = new Uint8Array(buffer);
  if (COMPOUND.every((byte, i) => bytes[i] === byte)) refuseCompound(bytes);
  // "PK\x03\x04"
  if (![0x50, 0x4b, 3, 4].every((byte, i) => bytes[i] === byte))
    return readCsv(bytes, file.name.replace(/\.[^.]*$/, ''));
  textOf = openZip(bytes);
  return null;
}
async function answer(question: Question) {
  if ('file' in question) return open(question.file);
  const text = await textOf?.('sheet' in question ? question.sheet : question.part);
  if (typeof text !== 'string') return null;
  if ('sheet' in question) return pickRows(text);
  return pickElements(text, question.container, question.item, question.ranks);
}

globalThis.onmessage = async ({ data }: MessageEvent<Question>) => {
  try {
    postMessage({ value: await answer(data) });
  } catch (error) {
    const { code, detail } = error instanceof ImportError ? error : new ImportError('damaged');
    postMessage({ code, detail });
  }
};
