import {
  type Cell,
  dateOfSerial,
  type Format,
  formatOf,
  ImportError,
  isStorable,
  type Loss,
  MAX_COLUMNS,
  percentOf,
  type ReadResult,
  type Sheet,
  sheetOf,
} from './cells.ts';
import type { Question } from './read.worker.ts';
import { columnOf, type Rows } from './zip.ts';

export type Ask = <T>(question: Question) => Promise<T>;
/** Lets the page answer the person. Rejects once the reading is cancelled. */
export type Pause = () => Promise<void>;

const MAX_SHEETS = 20;
/** A text of the shared table, a number that its format changes, or a date with its time. */
type Raw = Cell | { text: number } | { serial: number; style: number } | { date: string; timed: boolean };
type Row = { cells: Raw[]; hidden: boolean };
type Relation = { id: string; type: string; target: string };

function parse(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) throw new ImportError('damaged', 'xml');
  return document;
}
// Programs do not agree on the prefixes, and the strict variant has its own namespaces.
const named = (parent: Document | Element, name: string) => parent.getElementsByTagNameNS('*', name);
const childOf = (parent: Element, name: string) =>
  [...parent.children].find(({ localName }) => localName === name);

const isTrue = (value: string | null | undefined) => value === '1' || value === 'true';

// Excel writes some characters as "_x000D_".
const unescapeText = (text: string) =>
  text.replace(/_x([\dA-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
/** Without the phonetic guides, which repeat the text. */
const textOf = (element: Element | undefined) =>
  element
    ? unescapeText(
        [...named(element, 't')]
          .filter(({ parentElement }) => parentElement?.localName !== 'rPh')
          .map(({ textContent }) => textContent)
          .join(''),
      )
    : null;

/** NaN: a value that cannot be read, which `sheetOf` counts. */
function rawOf(cell: Element): Raw {
  const type = cell.getAttribute('t');
  if (type === 'inlineStr') return textOf(childOf(cell, 'is'));
  const value = childOf(cell, 'v')?.textContent;
  // A formula that no program has computed, unless its result is an empty text.
  if (!value?.trim())
    return childOf(cell, 'f') && (type !== 'str' || value === undefined) ? Number.NaN : null;
  if (type === 'str') return unescapeText(value);
  if (type === 's') return { text: Number(value) };
  if (type === 'b') return isTrue(value.trim()) ? 'VRAI' : 'FAUX';
  if (type === 'd') {
    const [, date, time = ''] = /^(\d{4}-\d\d-\d\d)(T.*)?$/.exec(value) ?? [];
    return date ? { date, timed: /[1-9]/.test(time) } : Number.NaN;
  }
  if (type === 'e') return Number.NaN;
  return { serial: Number(value), style: Number(cell.getAttribute('s') ?? 0) };
}
function rowOf(row: Element): Row {
  const cells: Raw[] = [];
  let column = 0;
  for (const cell of row.children) {
    if (cell.localName !== 'c') continue;
    column = columnOf(cell.getAttribute('r') ?? '') ?? column;
    if (column < MAX_COLUMNS) cells[column] = rawOf(cell);
    column++;
  }
  return { cells: Array.from(cells, (cell) => cell ?? null), hidden: isTrue(row.getAttribute('hidden')) };
}

export async function readWorkbook(ask: Ask, pause: Pause): Promise<ReadResult> {
  /** Reads elements by slices, never two in the same task. */
  async function each(
    part: string,
    container: string,
    item: string,
    visit: (element: Element, rank: number) => void,
    ranks?: readonly number[],
  ) {
    const slices = await ask<string[] | null>({ part, container, item, ...(ranks && { ranks }) });
    let rank = 0;
    for (const slice of slices ?? []) {
      for (const element of named(parse(slice), item)) {
        visit(element, ranks?.[rank] ?? rank);
        rank++;
      }
      await pause();
    }
    return slices !== null;
  }
  async function relationsOf(part: string): Promise<Relation[]> {
    const relations: Relation[] = [];
    const name = part.replace(/[^/]*$/, (file) => `_rels/${file}.rels`);
    await each(name, 'Relationships', 'Relationship', (element) => {
      if (element.getAttribute('TargetMode') === 'External') return;
      const { pathname } = new URL(element.getAttribute('Target') ?? '', `http://file.example/${part}`);
      relations.push({
        id: element.getAttribute('Id') ?? '',
        // The last word is the same in the two variants of the format.
        type: element.getAttribute('Type')?.split('/').at(-1) ?? '',
        target: decodeURIComponent(pathname.slice(1)),
      });
    });
    return relations;
  }

  const book = (await relationsOf('')).find(({ type }) => type === 'officeDocument')?.target;
  // The binary variant of the format ends with ".bin".
  if (!book || /\.bin$/i.test(book)) throw new ImportError('not-a-table');
  const listed: { name: string; id: string; hidden: boolean }[] = [];
  const exists = await each(book, 'sheets', 'sheet', (element) => {
    const id = [...element.attributes].find(({ localName }) => localName === 'id')?.value ?? '';
    // "hidden" or "veryHidden".
    const hidden = /hidden/i.test(element.getAttribute('state') ?? '');
    listed.push({ name: element.getAttribute('name') ?? '', id, hidden });
  });
  if (!exists) throw new ImportError('damaged', 'archive');
  if (listed.length === 0) throw new ImportError('not-a-table');
  let from1904 = false;
  await each(book, 'workbook', 'workbookPr', (element) => {
    from1904 = isTrue(element.getAttribute('date1904'));
  });
  const relations = await relationsOf(book);
  const partOf = (type: string) => relations.find((relation) => relation.type === type)?.target;

  const tables = listed.flatMap(({ name, id, hidden }) => {
    const relation = relations.find((candidate) => candidate.id === id);
    if (!relation) throw new ImportError('damaged', 'archive');
    // The others hold a chart or a dialog.
    return relation.type === 'worksheet' ? [{ name, hidden, part: relation.target }] : [];
  });
  const found: {
    sheet: Sheet;
    rows: Row[];
    total: Pick<Rows, 'rows' | 'columns'>;
    hiddenColumns: Set<number>;
  }[] = [];
  const texts = new Map<number, string | null>();
  const formats = new Map<number, Format>();
  /** A sheet that is too large by itself does not refuse the others. */
  function refused(sheet: Sheet, error: unknown): Sheet {
    if (!(error instanceof ImportError && ['sheet', 'row', 'cell'].includes(error.detail ?? ''))) throw error;
    return { ...sheet, refused: error.detail };
  }
  for (const { name, hidden, part } of tables.slice(0, MAX_SHEETS)) {
    const blank = sheetOf(name, []);
    const sheet = { ...blank, hidden: { ...blank.hidden, sheet: hidden } };
    let total: Rows | null;
    try {
      total = await ask<Rows | null>({ sheet: part });
    } catch (error) {
      found.push({
        sheet: refused(sheet, error),
        rows: [],
        total: { rows: 0, columns: 0 },
        hiddenColumns: new Set(),
      });
      continue;
    }
    if (!total) throw new ImportError('damaged', 'archive');
    const hiddenColumns = new Set<number>();
    for (const slice of total.cols) {
      for (const element of named(parse(slice), 'col')) {
        if (!isTrue(element.getAttribute('hidden'))) continue;
        const last = Math.min(Number(element.getAttribute('max')), MAX_COLUMNS);
        for (let rank = Math.max(1, Number(element.getAttribute('min'))); rank <= last; rank++)
          hiddenColumns.add(rank - 1);
      }
      await pause();
    }
    const rows: Row[] = [];
    for (const slice of total.slices) {
      for (const element of named(parse(slice), 'row')) rows.push(rowOf(element));
      await pause();
    }
    for (const cell of rows.flatMap(({ cells }) => cells)) {
      if (typeof cell !== 'object' || cell === null) continue;
      if ('text' in cell) texts.set(cell.text, null);
      else if ('style' in cell) formats.set(cell.style, null);
    }
    found.push({ sheet, rows, total, hiddenColumns });
  }

  // Only what the cells kept refer to.
  const ranksOf = (map: Map<number, unknown>) =>
    [...map.keys()].filter(Number.isInteger).sort((a, b) => a - b);
  const strings = partOf('sharedStrings');
  if (strings && texts.size > 0)
    await each(strings, 'sst', 'si', (element, rank) => texts.set(rank, textOf(element)), ranksOf(texts));
  const styles = partOf('styles');
  if (styles && formats.size > 0) {
    const codes = new Map<number, string>();
    await each(styles, 'numFmts', 'numFmt', (element) => {
      codes.set(Number(element.getAttribute('numFmtId')), element.getAttribute('formatCode') ?? '');
    });
    const visit = (element: Element, rank: number) => {
      const id = Number(element.getAttribute('numFmtId') ?? 0);
      formats.set(rank, formatOf(id, codes.get(id)));
    };
    await each(styles, 'cellXfs', 'xf', visit, ranksOf(formats));
  }

  function finish({ sheet, rows, total, hiddenColumns }: (typeof found)[number]): Sheet {
    const lost = new Map<string, { column: number; kind: Loss }>();
    const lose = (column: number, kind: Loss) => lost.set(`${column} ${kind}`, { column, kind });
    const ambiguous = new Set<number>();
    const percents = new Set<number>();
    const plain = new Set<number>();
    const cellOf = (cell: Raw, column: number, row: number): Cell => {
      if (typeof cell !== 'object' || cell === null) return cell;
      if ('text' in cell) return texts.get(cell.text) ?? Number.NaN;
      if ('date' in cell) {
        if (cell.timed) lose(column, 'time');
        return cell.date;
      }
      const { serial } = cell;
      const format = formats.get(cell.style) ?? null;
      if (format === 'date') {
        if (serial % 1 !== 0) lose(column, 'time');
        return dateOfSerial(serial, from1904) ?? Number.NaN;
      }
      if (typeof format === 'number' && Number.isSafeInteger(serial) && serial >= 0)
        return `${serial}`.padStart(format, '0');
      if (format === 'duration') lose(column, 'duration');
      if (Number.isInteger(serial) && !Number.isSafeInteger(serial)) ambiguous.add(column);
      if (format === 'unsure') ambiguous.add(column);
      // The first row may be a header, a year above percentages, but a percentage is none.
      if (format === 'percent') percents.add(column);
      else if (row > 0) plain.add(column);
      return format === 'percent' ? percentOf(serial) : serial;
    };
    // Beside texts, "12 %" must not become "12".
    const writtenOf = (cell: Raw, value: Cell): Cell =>
      typeof value === 'number' &&
      isStorable(value) &&
      typeof cell === 'object' &&
      cell !== null &&
      'style' in cell &&
      formats.get(cell.style) === 'percent'
        ? `${value} %`.replace('.', ',')
        : value;
    const cells = rows.map((row, i) => row.cells.map((cell, column) => cellOf(cell, column, i)));
    const read = sheetOf(sheet.name, cells, total);
    const writtenCells = () =>
      cells.map((row, i) => row.map((value, column) => writtenOf(rows[i]?.cells[column] ?? null, value)));
    for (const column of percents) if (plain.has(column)) ambiguous.add(column);
    const width = read.rows[0]?.length ?? 0;
    return {
      ...read,
      ...(percents.size > 0 && { texts: sheetOf(sheet.name, writtenCells(), total).rows }),
      ambiguous: [...ambiguous].sort((a, b) => a - b),
      hidden: {
        sheet: sheet.hidden.sheet,
        rows: rows.filter((row) => row.hidden).length,
        columns: [...hiddenColumns].filter((column) => column < width).length,
      },
      lost: [...lost.values()].sort((a, b) => a.column - b.column),
    };
  }
  const sheets: Sheet[] = [];
  for (const item of found) {
    try {
      sheets.push(item.sheet.refused ? item.sheet : finish(item));
    } catch (error) {
      sheets.push(refused(item.sheet, error));
    }
    await pause();
  }
  if (sheets.every(({ rows, unreadable }) => rows.length === 0 && unreadable === 0)) {
    const detail = sheets.find((sheet) => sheet.refused)?.refused;
    throw detail ? new ImportError('too-large', detail) : new ImportError('empty');
  }
  return { sheets, leftOut: Math.max(0, tables.length - MAX_SHEETS), guessedEncoding: false };
}
