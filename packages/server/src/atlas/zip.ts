import { crc32 } from 'node:zlib';

// Bytes in UTF-8, what most file systems take.
export const MAX_NAME = 255;
const MAX_FILES = 65_535;
// Above, sizes and places need zip64. This very number announces it.
const MAX_BYTES = 0xffffffff;

/** What a file may have of a name, wherever it is in its own. */
export const readable = (name: string): string =>
  name
    .toWellFormed()
    // Not seen, such as what writes from right to left.
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '')
    .normalize()
    // Windows takes none of them.
    .replace(/[/\\:*?"<>|]/g, '-');
/** The most of a text in so many bytes, without half of a character. */
export const cutTo = (text: string, bytes: number): string =>
  text.slice(0, new TextEncoder().encodeInto(text, new Uint8Array(Math.max(bytes, 0))).read);
const clean = (name: string): string =>
  readable(name)
    // Nor a dot or a space at the end, nor the names of its devices.
    .replace(/^\.+|[. ]+$/g, '')
    .replace(/^(?=(con|prn|aux|nul|(com|lpt)[\d¹²³])(\.|$))/i, '_') || '_';

/** Gives each name once: Windows does not tell `a` from `A`. */
function createNames(): (name: string) => string {
  // How many times each one was asked for.
  const used = new Map<string, number>();
  return (name) => {
    const cleaned = clean(name);
    const extension = /\.\w{1,8}$/.exec(cleaned)?.[0] ?? '';
    const stem = cleaned.slice(0, cleaned.length - extension.length);
    const numbered = (suffix: string) => {
      const end = suffix + extension;
      return cutTo(stem, MAX_NAME - Buffer.byteLength(end)) + end;
    };
    const first = numbered('');
    let count = used.get(first.toLowerCase()) ?? 0;
    let given = first;
    // Another file may have this very number in its own name.
    do {
      count++;
      if (count > 1) given = numbered(` (${count})`);
    } while (count > 1 && used.has(given.toLowerCase()));
    used.set(first.toLowerCase(), count);
    if (given !== first) used.set(given.toLowerCase(), 1);
    return given;
  };
}

/**
 * A ZIP file, piece by piece, holding one entry at a time. Nothing is compressed: a PDF already is. `date`: that of
 * the job, written in UTC, so that the same entries give the same bytes. Throws before the entry that would be one
 * too many, or that would pass 4 GB: what was already sent is then not a ZIP file.
 */
export async function* zipOf(
  entries: AsyncIterable<{ name: string; bytes: Uint8Array }>,
  date: Date,
): AsyncGenerator<Buffer> {
  const year = date.getUTCFullYear() - 1980;
  if (!(year >= 0 && year < 128)) throw new Error('A ZIP file cannot hold this date');
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = (year << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const nameOf = createNames();
  const directory: Buffer[] = [];
  let position = 0;
  // Of the directory and of its end.
  let rest = 22;
  for await (const { name, bytes } of entries) {
    if (directory.length === MAX_FILES) throw new Error(`More than ${MAX_FILES} files`);
    const title = Buffer.from(nameOf(name));
    const length = 30 + title.length + bytes.length;
    rest += 46 + title.length;
    if (position + length + rest >= MAX_BYTES) throw new Error('More than 4 GB');
    // What the entry and the directory both say.
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);
    // The name is in UTF-8.
    facts.writeUInt16LE(0x0800, 2);
    facts.writeUInt16LE(time, 6);
    facts.writeUInt16LE(day, 8);
    facts.writeUInt32LE(crc32(bytes), 10);
    facts.writeUInt32LE(bytes.length, 14);
    facts.writeUInt32LE(bytes.length, 18);
    facts.writeUInt16LE(title.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(position, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\0'), facts, place, title]));
    yield Buffer.concat([Buffer.from('PK\x03\x04'), facts, title]);
    yield Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    position += length;
  }
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(rest - end.length, 12);
  end.writeUInt32LE(position, 16);
  yield Buffer.concat([...directory, end]);
}
