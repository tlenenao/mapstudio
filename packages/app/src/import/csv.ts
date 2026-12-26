import {
  type Cell,
  ImportError,
  MAX_COLUMNS,
  MAX_READ,
  MAX_TEXT,
  numberOf,
  type ReadResult,
  type Sheet,
  sheetOf,
  typeColumns,
} from './cells.ts';

// The first one wins between equals: "1,5;2,5" has as many commas on each line as semicolons.
const SEPARATORS = [';', '\t', '|', ','];
const SAMPLE_ROWS = 20;

/** The rows that hold something, or all of them, their cells as texts. An empty separator: one column. */
function* rowsOf(text: string, separator: string, keepBlanks = false): Generator<(string | null)[]> {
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
        if (end === -1) throw new ImportError('damaged', 'quote');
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
    if (filled || keepBlanks) yield row;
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
type Reading = { separator: string; text: string; ambiguous: number[] };
/** Not the first half of a quoted text: `x;"y` of `x;"y,z"`. */
const isWhole = (cell: string | null) => !/[;,|\t]"[^"]*$/.test(cell ?? '');
/** A comma that no decimal number holds. */
const hasPlainComma = ([row]: (string | null)[]) => /(?:^|\D),|,(?:\D|$)/.test(row ?? '');
/** The separator that cuts the most rows into the same number of cells, and the text to cut. */
function separatorOf(text: string): Reading {
  // The line that Excel reads and does not show.
  const [line, given] = /^"?sep=([^\r\n"])"?(?:\r\n|\r|\n|$)/i.exec(text) ?? [];
  if (line && given) return { separator: given, text: text.slice(line.length), ambiguous: [] };
  let best = { separator: '', share: 0 };
  let certain = false;
  for (const separator of SEPARATORS) {
    // The comma comes last: beside another separator, it is a decimal mark or belongs to a sentence,
    // unless every row has one that is not decimal.
    if (separator === ',' && certain && !sampleOf(text, '').every(hasPlainComma)) break;
    const rows = sampleOf(text, separator);
    // Half of a quotation in a cell: this separator was inside a quoted text.
    const cut = rows.filter((row) => row.length > 1 && row.every(isWhole));
    const counts = new Map<number, number>();
    for (const { length } of cut) counts.set(length, (counts.get(length) ?? 0) + 1);
    const share = Math.max(0, ...counts.values()) / (rows.length || 1);
    if (share > best.share) best = { separator, share };
    certain ||= cut.length > 0 && cut.length >= rows.length / 2;
  }
  const { separator } = best;
  if (separator === ',') {
    const rows = sampleOf(text, ',');
    const isDecimal = (row: (string | null)[]) => row.length === 2 && numberOf(row.join(',')) !== null;
    // One column of decimal numbers, or two of whole numbers.
    if (rows.every((row) => row.length === 1 || isDecimal(row)))
      return { separator: '', text, ambiguous: [0] };
    // The same, under a title that holds a comma.
    if (rows.length > 1 && rows.slice(1).every(isDecimal)) return { separator, text, ambiguous: [0, 1] };
  }
  return { separator, text, ambiguous: [] };
}

/** Texts only: `typeColumns` finds the numbers. No limit: meant for a text already in memory. */
export function parseCsv(text: string): Cell[][] {
  const reading = separatorOf(text);
  return [...rowsOf(reading.text, reading.separator)];
}

function tableOf({ separator, text, ambiguous }: Reading, name: string, keepBlanks = false): Sheet {
  const rows: Cell[][] = [];
  const found = { rows: 0, columns: 0 };
  let count = 0;
  for (const row of rowsOf(text, separator, keepBlanks)) {
    if (count++ < MAX_READ) rows.push(row.slice(0, MAX_COLUMNS));
    const width = row.findLastIndex((cell) => cell !== null) + 1;
    // The blank rows at the end are not part of the table.
    if (width > 0) found.rows = count;
    found.columns = Math.max(found.columns, width);
  }
  if (found.columns === 0) throw new ImportError('empty');
  const sheet = sheetOf(name, rows.slice(0, found.rows), found, keepBlanks);
  const typed = typeColumns(sheet.rows);
  return {
    ...sheet,
    rows: typed.rows,
    texts: sheet.rows,
    ambiguous: [...new Set([...ambiguous, ...typed.ambiguous])],
  };
}

/** The cells that a spreadsheet program copies: between tabulations only, blank rows kept in their place. */
export function readPasted(text: string): Sheet {
  if (text.length > MAX_TEXT) throw new ImportError('too-large', 'sheet');
  return tableOf({ separator: '\t', text, ambiguous: [] }, '', true);
}

function decode(bytes: Uint8Array): { text: string; guessedEncoding: boolean } {
  const order =
    bytes[0] === 0xff && bytes[1] === 0xfe ? 'le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'be' : '';
  const read = (encoding: string) => new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (order) {
    try {
      return { text: read(`utf-16${order}`), guessedEncoding: false };
    } catch {
      throw new ImportError('damaged', 'encoding');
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
  // No text holds a null character, unlike images and other binary files. A page is known by its first tag.
  if (
    text.includes('\0') ||
    /^\s*(?:%PDF-|\{\\rtf|<(?:!--|\?xml|!doctype|(?:html|head|meta|title|style|link|body|div|table)[\s/>]))/i.test(
      text,
    )
  )
    throw new ImportError('not-a-table');
  // Separators alone would make one column of them.
  if (!/[^\s;|,"]/.test(text)) throw new ImportError('empty');
  return { sheets: [tableOf(separatorOf(text), name)], leftOut: 0, guessedEncoding };
}
