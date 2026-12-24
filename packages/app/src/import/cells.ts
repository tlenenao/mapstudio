export type Cell = string | number | null;
export type Sheet = {
  name: string;
  /** All of the same length. The rows without any value are left out. */
  rows: Cell[][];
  /** What was there beyond the limits. */
  cut: { rows: number; columns: number } | null;
  /** Ranks of the columns whose numbers can be read in two ways: "1,234". */
  ambiguous: number[];
  /** Cells that are empty, or hold U+FFFD, because their value is an error, was never computed or cannot be stored. */
  unreadable: number;
};
/** `leftOut`: number of sheets beyond the limit. */
export type ReadResult = { sheets: Sheet[]; leftOut: number; guessedEncoding: boolean };
export type ReadFailure = 'too-large' | 'not-a-table' | 'encrypted' | 'old-excel' | 'damaged' | 'empty';

export class ImportError extends Error {
  override name = 'ImportError';
  readonly code: ReadFailure;
  constructor(code: ReadFailure) {
    super(code);
    this.code = code;
  }
}

export const MAX_ROWS = 500;
export const MAX_COLUMNS = 20;
// The longest cell of a spreadsheet program.
const MAX_CELL = 32_767;
// Characters of one sheet. One shared text in each cell weighs little in the file and much once written out.
const MAX_TEXT = 2_000_000;

// What the schemas of the definition refuse: see `bounded`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters to replace.
const UNSTORABLE = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffe\uffff]/g;
export const cleanText = (text: string): string => text.toWellFormed().replace(UNSTORABLE, '\ufffd');
const isStorable = (value: number) => value === 0 || (Math.abs(value) >= 1e-30 && Math.abs(value) <= 1e30);

const numberPattern = (decimal: string, thousands: string) =>
  new RegExp(
    `^[-\u2212]?(?:0|[1-9]\\d{0,14}|[1-9]\\d{0,2}([ \u00a0\u2009\u202f'’${thousands}])\\d{3}(?:\\1\\d{3}){0,3})(?:${decimal}\\d+)?[ \u00a0\u2009\u202f]?%?$`,
  );
const COMMA = numberPattern(',', '.');
const POINT = numberPattern('\\.', ',');

function readNumber(text: string, decimal: ',' | '.'): number | null {
  // At most 15 digits before the mark, which a number keeps exactly.
  if (text.length > 64 || !(decimal === ',' ? COMMA : POINT).test(text)) return null;
  const [whole = '', fraction = '0'] = text.replace('\u2212', '-').split(decimal);
  const value = Number(`${whole.replace(/[^\d-]/g, '')}.${fraction.replace(/\D/g, '')}`);
  return isStorable(value) ? value + 0 : null;
}
/** Null: not a number. "1,234" and "1.234" are read as in French; only `typeColumns` can tell better. */
export function numberOf(text: string): number | null {
  const trimmed = text.trim();
  return readNumber(trimmed, ',') ?? readNumber(trimmed, '.');
}

// A postal code, a reference: as numbers, they would lose their first zero or their last digits.
const CODE = /^(?:0\d+|\d{16,})$/;
/** Turns the texts that are numbers into numbers. The marks of a whole column decide for each of its cells. */
export function typeColumns(rows: readonly Cell[][]): { rows: Cell[][]; ambiguous: number[] } {
  const typed = rows.map((row) => [...row]);
  const ambiguous: number[] = [];
  const width = Math.max(0, ...rows.map((row) => row.length));
  for (let column = 0; column < width; column++) {
    const texts = rows.map((row) => `${row[column] ?? ''}`.trim());
    if (texts.some((text) => CODE.test(text))) continue;
    const readings = texts.map((text) => [readNumber(text, ','), readNumber(text, '.')] as const);
    const commas = readings.some(([comma, point]) => comma !== null && point === null);
    const points = readings.some(([comma, point]) => comma === null && point !== null);
    const unsure = readings.some(([comma, point]) => comma !== null && point !== null && comma !== point);
    const numbers = texts.filter((_, i) => readings[i]?.some((value) => value !== null));
    const percents = numbers.filter((text) => text.endsWith('%')).length;
    if ((commas && points) || (unsure && !commas && !points) || (percents > 0 && percents < numbers.length))
      ambiguous.push(column);
    typed.forEach((row, i) => {
      const [comma = null, point = null] = readings[i] ?? [];
      const value = points && !commas ? (point ?? comma) : (comma ?? point);
      if (value !== null) row[column] = value;
    });
  }
  return { rows: typed, ambiguous };
}

const DAY = 86_400_000;
/** The date of a day of a workbook, or null when there is none. */
export function dateOfSerial(serial: number, from1904: boolean): string | null {
  const day = Math.floor(serial);
  // Excel counts a 29th of February 1900, the day 60, which never was.
  if (!(from1904 ? day >= 0 && day <= 2_957_003 : day >= 1 && day <= 2_958_465 && day !== 60)) return null;
  const origin = from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30);
  return new Date(origin + day * DAY).toISOString().slice(0, 10);
}
/** `code`: null for the formats that every workbook knows without writing them. Hours alone are not a date. */
export function isDateFormat(id: number, code?: string): boolean {
  if (code === undefined)
    return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
  if (code.length > 255 || /^(?:general|standard)$/i.test(code) || /\[[hms]+\]/i.test(code)) return false;
  // Without the quoted texts, the escaped characters and the conditions.
  const [marks = ''] = code.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, '').split(';');
  return /[yd]/i.test(marks) || (/m/i.test(marks) && !/[hs]/i.test(marks));
}

/** `found`: rows and columns that hold something in the file, those not given included. */
export function sheetOf(name: string, given: readonly Cell[][], found = { rows: 0, columns: 0 }): Sheet {
  let unreadable = 0;
  let length = 0;
  const cellOf = (cell: Cell): Cell => {
    if (typeof cell === 'number') {
      if (isStorable(cell)) return cell + 0;
      unreadable++;
      return null;
    }
    if (cell === null) return null;
    length += cell.length;
    if (cell.length > MAX_CELL || length > MAX_TEXT) throw new ImportError('too-large');
    if (cell.trim() === '') return null;
    const text = cleanText(cell);
    if (text !== cell) unreadable++;
    return text;
  };
  const rows = given
    .slice(0, MAX_ROWS)
    .map((row) => Array.from(row.slice(0, MAX_COLUMNS), (cell) => cellOf(cell ?? null)))
    .filter((row) => row.some((cell) => cell !== null));
  const width = Math.max(0, ...rows.map((row) => row.findLastIndex((cell) => cell !== null) + 1));
  const cut = {
    rows: Math.max(0, found.rows - MAX_ROWS),
    columns: Math.max(0, found.columns - MAX_COLUMNS),
  };
  return {
    name: cleanText(name),
    rows: rows.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? null)),
    cut: cut.rows || cut.columns ? cut : null,
    ambiguous: [],
    unreadable,
  };
}

/** `guessed`: the author must confirm. A name that is missing is an empty text. */
export function headerOf(rows: readonly Cell[][]): { header: string[]; body: Cell[][]; guessed: boolean } {
  const [first = [], ...body] = rows;
  const width = Math.max(0, ...rows.map((row) => row.length));
  const isYear = (cell: Cell) => Number.isInteger(cell) && Number(cell) >= 1900 && Number(cell) <= 2100;
  const texts = first.filter((cell) => typeof cell === 'string').length;
  if (texts === 0 || !first.every((cell) => typeof cell !== 'number' || isYear(cell)))
    return { header: Array(width).fill(''), body: [...rows], guessed: true };
  const overNumbers = body.some((row) => row.some((cell) => typeof cell === 'number'));
  return {
    header: Array.from({ length: width }, (_, column) => `${first[column] ?? ''}`),
    body,
    guessed: texts < width || !overNumbers,
  };
}
