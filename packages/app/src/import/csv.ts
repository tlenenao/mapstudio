import {
  type Cell,
  ImportError,
  MAX_COLUMNS,
  MAX_ROWS,
  numberOf,
  type ReadResult,
  sheetOf,
  typeColumns,
} from './cells.ts';

// The first one wins between equals: "1,5;2,5" has as many commas on each line as semicolons.
const SEPARATORS = [';', '\t', '|', ','];
const SAMPLE_ROWS = 20;

/** The rows that hold something, all their cells as texts. An empty separator: one column. */
function* rowsOf(text: string, separator: string): Generator<(string | null)[]> {
  let at = 0;
  while (at < text.length) {
    const row: (string | null)[] = [];
    let filled = false;
    for (;;) {
      let cell = '';
      if (text[at] === '"') {
        let end = text.indexOf('"', at + 1);
        while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
        // The rest of the file would become one cell.
        if (end === -1) throw new ImportError('damaged');
        cell = text.slice(at + 1, end).replaceAll('""', '"');
        at = end + 1;
      }
      const start = at;
      while (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') at++;
      cell += text.slice(start, at);
      const empty = cell.trim() === '';
      row.push(empty ? null : cell);
      filled ||= !empty;
      if (at === text.length || text[at] !== separator) break;
      at++;
    }
    at += text.startsWith('\r\n', at) ? 2 : 1;
    if (filled) yield row;
  }
}

function sampleOf(text: string, separator: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  try {
    for (const row of rowsOf(text, separator)) if (rows.push(row) === SAMPLE_ROWS) break;
  } catch {
    // Not closed with this separator: judged on what comes before.
  }
  return rows;
}
/** The separator that cuts the most rows into the same number of cells. */
function separatorOf(text: string): { separator: string; guessed: boolean } {
  let best = { separator: '', share: 0 };
  for (const separator of SEPARATORS) {
    const widths = sampleOf(text, separator).map((row) => row.length);
    const counts = new Map<number, number>();
    for (const width of widths) if (width > 1) counts.set(width, (counts.get(width) ?? 0) + 1);
    const share = Math.max(0, ...counts.values()) / (widths.length || 1);
    if (share > best.share) best = { separator, share };
  }
  // One column of decimal numbers, or two of whole numbers.
  const isDecimal = (row: (string | null)[]) => row.length === 2 && numberOf(row.join(',')) !== null;
  if (best.separator === ',' && sampleOf(text, ',').every((row) => row.length === 1 || isDecimal(row)))
    return { separator: '', guessed: true };
  return { separator: best.separator, guessed: false };
}

/** Texts only: `typeColumns` finds the numbers. No limit: meant for a text already in memory. */
export const parseCsv = (text: string): Cell[][] => [...rowsOf(text, separatorOf(text).separator)];

function decode(bytes: Uint8Array): { text: string; guessedEncoding: boolean } {
  const order =
    bytes[0] === 0xff && bytes[1] === 0xfe ? 'le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'be' : '';
  const read = (encoding: string) => new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (order) {
    try {
      return { text: read(`utf-16${order}`), guessedEncoding: false };
    } catch {
      throw new ImportError('damaged');
    }
  }
  try {
    return { text: read('utf-8'), guessedEncoding: false };
  } catch {
    return { text: read('windows-1252'), guessedEncoding: true };
  }
}

export function readCsv(bytes: Uint8Array, name: string): ReadResult {
  const { text, guessedEncoding } = decode(bytes);
  // No text holds a null character, unlike images and other binary files.
  if (text.includes('\0') || /^\s*(?:%PDF-|\{\\rtf|<\?xml|<!doctype|<html)/i.test(text))
    throw new ImportError('not-a-table');
  // Separators alone would make one column of them.
  if (!/[^\s;|,"]/.test(text)) throw new ImportError('empty');
  const { separator, guessed } = separatorOf(text);
  const rows: Cell[][] = [];
  const found = { rows: 0, columns: 0 };
  for (const row of rowsOf(text, separator)) {
    found.columns = Math.max(found.columns, row.findLastIndex((cell) => cell !== null) + 1);
    if (found.rows++ < MAX_ROWS) rows.push(row.slice(0, MAX_COLUMNS));
  }
  if (rows.length === 0) throw new ImportError('empty');
  const sheet = sheetOf(name, rows, found);
  const typed = typeColumns(sheet.rows);
  return {
    sheets: [{ ...sheet, rows: typed.rows, ambiguous: guessed ? [0] : typed.ambiguous }],
    leftOut: 0,
    guessedEncoding,
  };
}
