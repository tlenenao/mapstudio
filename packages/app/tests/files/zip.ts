import { constants, crc32, deflateRawSync } from 'node:zlib';

export type Entry = {
  name: string;
  data: string | Buffer;
  /** The compressed bytes, when they are not those of `data`. */
  packed?: Buffer;
  /** What the directory claims, when it lies. */
  size?: number;
  crc?: number;
  offset?: number;
  flags?: number;
  stored?: boolean;
};

/** Writes a ZIP file, honest or not. Dates and authors are left empty. */
export function zip(entries: readonly Entry[], claimedCount = entries.length): Buffer<ArrayBuffer> {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let position = 0;
  for (const { name, data, packed, size, crc, offset, flags = 0, stored = false } of entries) {
    const source = Buffer.from(data);
    const bytes = packed ?? (stored ? source : deflateRawSync(source));
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(flags, 2);
    common.writeUInt16LE(stored ? 0 : 8, 4);
    common.writeUInt32LE(crc ?? crc32(source), 10);
    common.writeUInt32LE(bytes.length, 14);
    common.writeUInt32LE(size ?? source.length, 18);
    common.writeUInt16LE(Buffer.byteLength(name), 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), common, Buffer.from(name), bytes]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset ?? position, 10);
    directory.push(
      Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, rest, Buffer.from(name)]),
    );
    files.push(local);
    position += local.length;
  }
  const listed = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(claimedCount, 8);
  end.writeUInt16LE(claimedCount, 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(position, 16);
  return Buffer.concat([...files, listed, end]);
}

/** The compressed bytes of so many megabytes of spaces: more than 1000 to 1, the most that Deflate allows. */
export function bomb(megabytes: number): Buffer {
  const segment = deflateRawSync(Buffer.alloc(1_000_000, ' '), { finishFlush: constants.Z_FULL_FLUSH });
  return Buffer.concat([...Array.from({ length: megabytes }, () => segment), Buffer.from([3, 0])]);
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export type Parts = {
  /** The content of each `sheetData`. */
  sheets: Record<string, string>;
  strings?: string;
  /** What comes before the `sheetData` of every sheet. */
  before?: string;
  /** Names of the hidden sheets. */
  hidden?: string[];
  styles?: string;
  date1904?: boolean;
  /** Prefix of the names, colon included. The content given must have it too. */
  prefix?: string;
  /** Targets written from the root of the file. */
  absolute?: boolean;
};

/** The entries of a workbook, which a test can then alter. */
export function workbook({
  sheets,
  strings,
  before = '',
  hidden = [],
  styles,
  date1904,
  prefix: p = '',
  absolute = false,
}: Parts): Entry[] {
  const root = (name: string, content: string) =>
    `${XML}<${p}${name} xmlns${p && `:${p.slice(0, -1)}`}="${MAIN}" xmlns:r="${OFFICE}">${content}</${p}${name}>`;
  const relation = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`;
  const relations = (content: string) => `${XML}<Relationships xmlns="${PACKAGE}">${content}</Relationships>`;
  const base = absolute ? '/xl/' : '';
  const names = Object.keys(sheets);
  const list = names.map(
    (name, i) =>
      `<${p}sheet name="${name}" sheetId="${i + 1}"${hidden.includes(name) ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`,
  );
  const links = names.map((_, i) =>
    relation(`rId${i + 1}`, 'worksheet', `${base}worksheets/sheet${i + 1}.xml`),
  );
  if (strings !== undefined) links.push(relation('strings', 'sharedStrings', `${base}sharedStrings.xml`));
  if (styles !== undefined) links.push(relation('styles', 'styles', `${base}styles.xml`));
  return [
    {
      name: '_rels/.rels',
      data: relations(relation('rId1', 'officeDocument', `${absolute ? '/' : ''}xl/workbook.xml`)),
    },
    {
      name: 'xl/workbook.xml',
      data: root(
        'workbook',
        `${date1904 ? `<${p}workbookPr date1904="1"/>` : ''}<${p}sheets>${list.join('')}</${p}sheets>`,
      ),
    },
    { name: 'xl/_rels/workbook.xml.rels', data: relations(links.join('')) },
    ...Object.values(sheets).map((content, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: root('worksheet', `${before}<${p}sheetData>${content}</${p}sheetData>`),
    })),
    ...(strings === undefined ? [] : [{ name: 'xl/sharedStrings.xml', data: root('sst', strings) }]),
    ...(styles === undefined ? [] : [{ name: 'xl/styles.xml', data: root('styleSheet', styles) }]),
  ];
}
