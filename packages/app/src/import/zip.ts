import { ImportError, MAX_COLUMNS, MAX_READ } from './cells.ts';

const MAX_BYTES = 50_000_000;
const MAX_ENTRIES = 200;
// Deflate gives at most 1032 bytes for one, and a sheet about 20.
const BOMB_RATIO = 200;
// One read gives up to 1032 times as much at once, before anything can stop it.
const STEP = 8192;
const damaged = () => new ImportError('damaged', 'archive');
const badXml = () => new ImportError('damaged', 'xml');

type Entry = { crc: number; packed: number; size: number; method: number; start: number };

// The directory at the end of the file, checked against the entries themselves.
function directoryOf(bytes: Uint8Array): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  // Followed only by its comment, of 65,535 bytes at most.
  const first = Math.max(0, end - 65_535);
  while (end >= first && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)) end--;
  if (end < first) throw damaged();
  const count = u16(end + 10);
  if (count > MAX_ENTRIES) throw new ImportError('too-large', 'entries');
  const entries = new Map<string, Entry>();
  const spans: [number, number][] = [];
  const directory = u32(end + 16);
  let at = directory;
  for (let i = 0; i < count; i++) {
    if (u32(at) !== 0x02014b50) throw damaged();
    if (u16(at + 8) & 1) throw new ImportError('encrypted');
    const [packed, size, offset] = [u32(at + 20), u32(at + 24), u32(at + 42)];
    const next = at + 46 + u16(at + 28);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, next)).toLowerCase();
    if (u32(offset) !== 0x04034b50 || entries.has(name)) throw damaged();
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    entries.set(name, { crc: u32(at + 16), packed, size, method: u16(at + 10), start });
    spans.push([offset, start + packed]);
    at = next + u16(at + 30) + u16(at + 32);
  }
  // Entries that share bytes: a bomb without any excessive ratio.
  spans.sort(([a], [b]) => a - b);
  if (spans.some(([, stop], i) => stop > (spans[i + 1]?.[0] ?? directory))) throw damaged();
  return entries;
}

/** Gives the text of an entry, null when there is none. The limit holds for all the texts together. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): (name: string) => Promise<string | null> {
  let entries: Map<string, Entry>;
  try {
    entries = directoryOf(bytes);
  } catch (error) {
    // An address beyond the file.
    throw error instanceof ImportError ? error : damaged();
  }
  let total = 0;
  return async (name) => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    const { crc, packed, size, method, start } = entry;
    if (method !== 8 && !(method === 0 && packed === size)) throw damaged();
    const content = bytes.subarray(start, start + packed);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const texts: string[] = [];
    let read = 0;
    const add = (chunk: Uint8Array) => {
      read += chunk.length;
      total += chunk.length;
      if (read > size) throw damaged();
      if (total > MAX_BYTES)
        throw size > packed * BOMB_RATIO ? damaged() : new ImportError('too-large', 'unpacked');
      texts.push(decoder.decode(chunk, { stream: true }));
    };
    try {
      if (method === 0) {
        // ponytail: the checksum of a stored entry is not checked; needs a CRC-32 written here.
        add(content);
      } else {
        // As a gzip file, so that the platform checks the checksum and the size.
        const head = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0]);
        const tail = new DataView(new ArrayBuffer(8));
        tail.setUint32(0, crc, true);
        tail.setUint32(4, size, true);
        let at = 0;
        const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
          start: (controller) => controller.enqueue(head),
          pull: (controller) => {
            if (at < content.length) controller.enqueue(content.slice(at, at + STEP));
            else {
              controller.enqueue(new Uint8Array(tail.buffer));
              controller.close();
            }
            at += STEP;
          },
        });
        // Leaving the loop on an error cancels the stream.
        for await (const chunk of source.pipeThrough(new DecompressionStream('gzip'))) add(chunk);
      }
      texts.push(decoder.decode());
    } catch (error) {
      throw error instanceof ImportError ? error : damaged();
    }
    return texts.join('');
  };
}

// What follows cuts the XML into short documents, for the only parser of the platform, which holds the page
// while it works. Each search goes forward only, so that no text is slow to refuse.

// Characters of one document, and of all those of one answer.
const MAX_SLICE = 200_000;
const MAX_ANSWER = 10_000_000;
const SLICE_ROWS = 200;

/** Position after the ">" of the tag that starts here. An attribute may hold one. */
function tagEnd(text: string, start: number): number {
  const marks = /["'>]/g;
  marks.lastIndex = start;
  for (let mark = marks.exec(text); mark; mark = marks.exec(text)) {
    if (mark[0] === '>') return marks.lastIndex;
    const close = text.indexOf(mark[0], marks.lastIndex);
    if (close === -1) break;
    marks.lastIndex = close + 1;
  }
  throw badXml();
}
/** An element, as written; `inside`: where its content starts, or its length when it has none. */
type Found = { start: number; xml: string; inside: number };
/**
 * The elements of this name, prefix included. None holds another one of the same name in these files.
 * The searches go to the end of `text`: give a slice, which costs nothing, rather than the whole file each time.
 */
function* elementsOf(text: string, name: string): Generator<Found> {
  let end = 0;
  for (;;) {
    const start = text.indexOf(`<${name}`, end);
    if (start === -1) return;
    end = start + name.length + 1;
    if (!/[\s/>]/.test(text[end] ?? '')) continue;
    const open = tagEnd(text, start);
    if (text[open - 2] === '/') end = open;
    else {
      const close = text.indexOf(`</${name}>`, open);
      if (close === -1) throw badXml();
      end = close + name.length + 3;
    }
    yield { start, xml: text.slice(start, end), inside: open - start };
  }
}
const firstOf = (text: string, name: string): Found | undefined =>
  elementsOf(text, name).next().value ?? undefined;

/** The content of an element, and what to write around a part of it to make a document. */
function openContainer(text: string, container: string) {
  const root = /<(?![?!])/.exec(text)?.index ?? -1;
  // A comment may come first, but nothing in these files needs a document type.
  if (root === -1 || /<!doctype/i.test(text.slice(0, root))) throw badXml();
  const name = /[\w.:-]{1,200}/y;
  name.lastIndex = root + 1;
  const rootName = name.exec(text)?.[0] ?? '';
  const prefix = rootName.slice(0, rootName.indexOf(':') + 1);
  const found = firstOf(text.slice(root), prefix + container);
  if (!found || found.inside === found.xml.length) return null;
  // The searches would not tell what is inside a comment.
  if (found.xml.includes('<!--')) throw badXml();
  const inRoot = found.start === 0;
  const tail = `</${prefix}${container}>`;
  return {
    prefix,
    body: found.xml.slice(found.inside, -tail.length),
    head: (inRoot ? '' : text.slice(root, tagEnd(text, root))) + found.xml.slice(0, found.inside),
    tail: inRoot ? tail : `${tail}</${rootName}>`,
  };
}
function createSlices(head: string, tail: string, part: 'row' | 'cell') {
  const slices: string[] = [];
  let parts: string[] = [];
  let length = 0;
  let total = 0;
  const flush = () => {
    if (parts.length === 0) return;
    slices.push(head + parts.join('') + tail);
    total += head.length;
    if (total > MAX_ANSWER) throw new ImportError('too-large', 'sheet');
    parts = [];
    length = 0;
  };
  return {
    add(xml: string) {
      if (xml.length > MAX_SLICE) throw new ImportError('too-large', part);
      total += xml.length;
      if (total > MAX_ANSWER) throw new ImportError('too-large', 'sheet');
      if (length + xml.length > MAX_SLICE || parts.length === SLICE_ROWS) flush();
      parts.push(xml);
      length += xml.length;
    },
    end() {
      flush();
      return slices;
    },
  };
}

/** The elements of this name in the container, or only those of these ranks, in increasing order. */
export function pickElements(
  text: string,
  container: string,
  item: string,
  ranks?: readonly number[],
): string[] {
  const place = openContainer(text, container);
  if (!place) return [];
  const slices = createSlices(place.head, place.tail, 'cell');
  let rank = 0;
  let next = 0;
  for (const { xml } of elementsOf(place.body, place.prefix + item)) {
    if (ranks && next === ranks.length) break;
    if (!ranks || ranks[next] === rank) {
      slices.add(xml);
      next++;
    }
    rank++;
  }
  return slices.end();
}

/** Rank of the column of a cell, from 0, or null when the cell does not say it. */
export function columnOf(reference: string): number | null {
  const [letters] = /^[A-Z]{1,3}(?=\d)/.exec(reference) ?? [];
  if (!letters) return null;
  return [...letters].reduce((rank, letter) => rank * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

/** `rows`, `columns`: those that hold something in the whole sheet. `cols`: the descriptions of the columns. */
export type Rows = { slices: string[]; rows: number; columns: number; cols: string[] };
/** The rows to keep, without the cells beyond the last column to keep. */
export function pickRows(text: string): Rows {
  const cols = pickElements(text, 'cols', 'col');
  const place = openContainer(text, 'sheetData');
  if (!place) return { slices: [], rows: 0, columns: 0, cols };
  const { prefix, body, head, tail } = place;
  const slices = createSlices(head, tail, 'row');
  // A value, a text, or a formula that no program has computed.
  const isFilled = (cell: Found) => {
    const content = cell.xml.slice(cell.inside);
    const value = firstOf(content, `${prefix}v`);
    if (value && value.inside < value.xml.length && value.xml[value.inside] !== '<') return true;
    // A formula computed, whose text is empty.
    if (value && /\st=["']str["']/.test(cell.xml.slice(0, cell.inside))) return false;
    return !!(firstOf(content, `${prefix}is`) ?? firstOf(content, `${prefix}f`));
  };
  let rows = 0;
  let columns = 0;
  for (const row of elementsOf(body, `${prefix}row`)) {
    const cells = row.xml.slice(row.inside);
    let stop = -1;
    let width = 0;
    let column = 0;
    for (const cell of elementsOf(cells, `${prefix}c`)) {
      const [, reference = ''] = /\sr=["']([A-Z]{1,3}\d)/.exec(cell.xml.slice(0, cell.inside)) ?? [];
      column = columnOf(reference) ?? column;
      if (column >= MAX_COLUMNS && stop === -1) stop = row.inside + cell.start;
      column++;
      if (isFilled(cell)) width = Math.max(width, column);
    }
    if (width === 0) continue;
    columns = Math.max(columns, width);
    if (rows++ < MAX_READ) slices.add(stop === -1 ? row.xml : `${row.xml.slice(0, stop)}</${prefix}row>`);
  }
  return { slices: slices.end(), rows, columns, cols };
}
