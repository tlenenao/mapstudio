import {
  type Cell,
  dateOfSerial,
  ImportError,
  isDateFormat,
  MAX_COLUMNS,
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
/** A text of the shared table, or a number that its format may turn into a date. */
type Raw = Cell | { text: number } | { serial: number; style: number };
type Relation = { id: string; type: string; target: string };

function parse(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) throw new ImportError('damaged');
  return document;
}
// Programs do not agree on the prefixes, and the strict variant has its own namespaces.
const named = (parent: Document | Element, name: string) => parent.getElementsByTagNameNS('*', name);
const childOf = (parent: Element, name: string) =>
  [...parent.children].find(({ localName }) => localName === name);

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
  // A formula that no program has computed.
  if (value === undefined) return childOf(cell, 'f') ? Number.NaN : null;
  if (value.trim() === '') return null;
  if (type === 'str') return unescapeText(value);
  if (type === 's') return { text: Number(value) };
  if (type === 'b') return /^(?:1|true)$/.test(value.trim()) ? 'VRAI' : 'FAUX';
  if (type === 'd') return /^\d{4}-\d\d-\d\d/.exec(value)?.[0] ?? Number.NaN;
  if (type === 'e') return Number.NaN;
  return { serial: Number(value), style: Number(cell.getAttribute('s') ?? 0) };
}
function rowOf(row: Element): Raw[] {
  const cells: Raw[] = [];
  let column = 0;
  for (const cell of row.children) {
    if (cell.localName !== 'c') continue;
    column = columnOf(cell.getAttribute('r') ?? '') ?? column;
    if (column < MAX_COLUMNS) cells[column] = rawOf(cell);
    column++;
  }
  return Array.from(cells, (cell) => cell ?? null);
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
  const listed: { name: string; id: string }[] = [];
  const exists = await each(book, 'sheets', 'sheet', (element) => {
    const id = [...element.attributes].find(({ localName }) => localName === 'id')?.value ?? '';
    listed.push({ name: element.getAttribute('name') ?? '', id });
  });
  if (!exists) throw new ImportError('damaged');
  if (listed.length === 0) throw new ImportError('not-a-table');
  let from1904 = false;
  await each(book, 'workbook', 'workbookPr', (element) => {
    from1904 = /^(?:1|true)$/.test(element.getAttribute('date1904') ?? '');
  });
  const relations = await relationsOf(book);
  const partOf = (type: string) => relations.find((relation) => relation.type === type)?.target;

  const tables = listed.flatMap(({ name, id }) => {
    const relation = relations.find((candidate) => candidate.id === id);
    if (!relation) throw new ImportError('damaged');
    // The others hold a chart or a dialog.
    return relation.type === 'worksheet' ? [{ name, part: relation.target }] : [];
  });
  const found: { name: string; rows: Raw[][]; total: Rows }[] = [];
  const texts = new Map<number, string | null>();
  const dates = new Map<number, boolean>();
  for (const { name, part } of tables.slice(0, MAX_SHEETS)) {
    const total = await ask<Rows | null>({ sheet: part });
    if (!total) throw new ImportError('damaged');
    const rows: Raw[][] = [];
    for (const slice of total.slices) {
      for (const element of named(parse(slice), 'row')) rows.push(rowOf(element));
      await pause();
    }
    for (const cell of rows.flat()) {
      if (typeof cell !== 'object' || cell === null) continue;
      if ('text' in cell) texts.set(cell.text, null);
      else dates.set(cell.style, false);
    }
    found.push({ name, rows, total });
  }

  // Only what the cells kept refer to.
  const ranksOf = (map: Map<number, unknown>) =>
    [...map.keys()].filter(Number.isInteger).sort((a, b) => a - b);
  const strings = partOf('sharedStrings');
  if (strings && texts.size > 0)
    await each(strings, 'sst', 'si', (element, rank) => texts.set(rank, textOf(element)), ranksOf(texts));
  const styles = partOf('styles');
  if (styles && dates.size > 0) {
    const codes = new Map<number, string>();
    await each(styles, 'numFmts', 'numFmt', (element) => {
      codes.set(Number(element.getAttribute('numFmtId')), element.getAttribute('formatCode') ?? '');
    });
    const visit = (element: Element, rank: number) => {
      const id = Number(element.getAttribute('numFmtId') ?? 0);
      dates.set(rank, isDateFormat(id, codes.get(id)));
    };
    await each(styles, 'cellXfs', 'xf', visit, ranksOf(dates));
  }

  const cellOf = (cell: Raw): Cell => {
    if (typeof cell !== 'object' || cell === null) return cell;
    if ('text' in cell) return texts.get(cell.text) ?? Number.NaN;
    return dates.get(cell.style) ? (dateOfSerial(cell.serial, from1904) ?? Number.NaN) : cell.serial;
  };
  const sheets: Sheet[] = [];
  for (const { name, rows, total } of found) {
    sheets.push(
      sheetOf(
        name,
        rows.map((row) => row.map(cellOf)),
        total,
      ),
    );
    await pause();
  }
  if (sheets.every(({ rows, unreadable }) => rows.length === 0 && unreadable === 0))
    throw new ImportError('empty');
  return { sheets, leftOut: Math.max(0, tables.length - MAX_SHEETS), guessedEncoding: false };
}
