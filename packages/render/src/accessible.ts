// Adds to the tagged PDF of Chromium what PDF/UA-1 and PDF/A-2u ask for, and what Chromium leaves out (ADR-50, ADR-51).
// Passing the automatic checks does not make a page accessible: only a person with a screen reader can tell.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  type ComputedDocument,
  type ComputedPage,
  drawnRuns,
  type FrozenParagraph,
  heaviestMap,
  isCut,
  svgToString,
} from '@mapstudio/core';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  type PDFObject,
  type PDFPage,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import { failure } from './failure.ts';
import { type Archived, type ArchiveFacts, element, setPdfMetadata, sourcesText } from './metadata.ts';
import { OPERATORS } from './overlay.ts';
import { loadPdf } from './pdf.ts';
import { runThread } from './thread.ts';

export type { ArchiveFacts };

const name = PDFName.of;
// All that the pages are made of, together. Read at about 10 MB per second.
const MAX_UNPACKED = 32 * 1024 * 1024;
const TOO_HEAVY = new Set(['ERR_WORKER_OUT_OF_MEMORY', 'ERR_BUFFER_TOO_LARGE'] as (string | undefined)[]);

type Operator = { name: string; operands: string[]; start: number; end: number };
// White space and comments, start of a string, dictionary, hexadecimal string, bracket, name, word.
// White space is that of PDF: a byte 0 is one, a no-break space is not.
const TOKEN =
  /[\0\t\n\f\r ]+|%[^\r\n]*|\(|<<|>>|<[\dA-Fa-f\0\t\n\f\r ]*>|[[\]]|\/[^\0\t\n\f\r ()<>[\]{}/%]*|[^\0\t\n\f\r ()<>[\]{}/%]+/y;
const BLANK = /^[\0\t\n\f\r %]/;
const OPERAND = /^(?:[(<>[\]/]|[-+.\d]|(?:true|false|null)$)/;

// After the opening parenthesis of a string: the position after the closing one. Parentheses nest.
function stringEnd(source: string, from: number): number {
  let depth = 1;
  for (let at = from; at < source.length; at++) {
    const char = source[at];
    if (char === '\\') at++;
    else if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return at + 1;
  }
  throw new Error('Content of the page: a string without an end');
}
// One character per byte (latin1). A string is one operand: what it holds is never an operator.
function* operators(source: string): Generator<Operator> {
  let operands: string[] = [];
  let start = -1;
  for (let at = 0; at < source.length; ) {
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(source)?.[0];
    if (token === undefined) throw new Error('Content of the page: unreadable');
    const end = token === '(' ? stringEnd(source, at + 1) : at + token.length;
    if (!BLANK.test(token)) {
      if (start < 0) start = at;
      if (OPERAND.test(token)) operands.push(source.slice(at, end));
      else {
        yield { name: token, operands, start, end };
        operands = [];
        start = -1;
      }
    }
    at = end;
  }
  if (operands.length > 0) throw new Error('Content of the page: its end is missing');
}

const PATHS = new Set(['m', 're']);
const PAINTS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'sh', 'Do', 'Tj', 'TJ', "'", '"']);
/**
 * Marks as an artifact all that is painted outside the tags. Nothing else changes: the marks do not paint.
 * `holdsTags`: whether a drawing, called by its name, holds tags. It is then left as it is: its inside is marked.
 */
export function markArtifacts(
  source: string,
  holdsTags: (drawing: string) => boolean,
): { content: string; tagged: boolean; pieces: string[] } {
  let [content, copied, path, tagged] = ['', 0, -1, false];
  // The numbers by which the tags name what they hold.
  const pieces: string[] = [];
  // For each open mark: is what it holds told to readers, or an artifact? Chromium also marks the characters of a
  // ligature or of a special space, inside a tag or not.
  const marks: boolean[] = [];
  for (const { name, operands, start, end } of operators(source)) {
    const marking = name === 'BMC' || name === 'BDC';
    if (path >= 0 && (marking || name === 'EMC'))
      throw new Error('Content of the page: a mark inside a path');
    if (marking) {
      if (operands[1]?.startsWith('/')) throw new Error('Content of the page: a mark described elsewhere');
      const number = operands.indexOf('/MCID') + 1;
      const tag = number > 0;
      if (tag) pieces.push(operands[number] ?? '');
      tagged ||= tag;
      marks.push(tag || operands[0] === '/Artifact' || marks.at(-1) === true);
    } else if (name === 'EMC') {
      if (marks.pop() === undefined) throw new Error('Content of the page: a mark that was never opened');
    } else if (name === 'BI') {
      // Its data can hold anything. Chromium never writes one.
      throw new Error('Content of the page: a picture written inside it');
    } else if (!OPERATORS.has(name)) {
      // Readers cut it in two, each in its own way.
      throw new Error('Content of the page: an unknown operator');
    } else if (PATHS.has(name)) {
      if (path < 0) path = start;
    } else if (name === 'n') path = -1;
    else if (PAINTS.has(name)) {
      const from = path < 0 ? start : path;
      path = -1;
      if (marks.at(-1)) continue;
      if (name === 'Do' && holdsTags(operands[0]?.slice(1) ?? '')) {
        tagged = true;
        continue;
      }
      content += `${source.slice(copied, from)}/Artifact BMC\n${source.slice(from, end)}\nEMC\n`;
      copied = end;
    }
  }
  if (marks.length > 0) throw new Error('Content of the page: a mark left open');
  return { content: content + source.slice(copied), tagged, pieces };
}
// The page, and the drawings it is made of. Without tags, a drawing is an artifact as a whole: it stays as it is.
// Gives the pieces that the tags can name, with the stream that holds each. `read` and `size` are those of all the pages.
// `read`: whether each drawing holds tags. Null: its reading is not over.
function markPage(page: PDFDict, read: Map<PDFRef, boolean | null>, size: { left: number }): Set<string> {
  const { context } = page;
  const pieces = new Set<string>();
  const unpack = (stream: PDFRawStream) => {
    const bytes =
      stream.dict.get(name('Filter')) === name('FlateDecode')
        ? inflateSync(stream.contents, { maxOutputLength: Math.max(size.left, 1) })
        : decodePDFRawStream(stream).decode();
    size.left -= bytes.length;
    return bytes;
  };
  const mark = (ref: PDFObject | undefined, dict: PDFDict): boolean => {
    const stream = context.lookup(ref);
    if (stream instanceof PDFArray) throw new Error('The content of the page is in several pieces');
    if (!(ref instanceof PDFRef && stream instanceof PDFRawStream))
      throw new Error('The page has no content');
    const known = read.get(ref);
    if (known === null) throw new Error('A drawing that draws itself');
    if (known !== undefined) return known;
    read.set(ref, null);
    const source = Buffer.from(unpack(stream)).toString('latin1');
    const { content, tagged, ...marked } = markArtifacts(source, (key) => {
      const drawings = dict.lookup(name('Resources'), PDFDict).lookup(name('XObject'), PDFDict);
      const drawing = drawings.lookup(name(key));
      if (!(drawing instanceof PDFRawStream)) throw new Error(`Drawing ${key} is missing`);
      return (
        drawing.dict.get(name('Subtype')) === name('Form') && mark(drawings.get(name(key)), drawing.dict)
      );
    });
    for (const piece of marked.pieces) pieces.add(`${ref} ${piece}`);
    if (tagged || dict === page) {
      stream.dict.set(name('Filter'), name('FlateDecode'));
      stream.dict.delete(name('DecodeParms'));
      context.assign(ref, PDFRawStream.of(stream.dict, deflateSync(Buffer.from(content, 'latin1'))));
    }
    read.set(ref, tagged);
    return tagged;
  };
  mark(page.get(name('Contents')), page);
  return pieces;
}

const kidsOf = (tag: PDFDict): PDFObject[] => {
  const kids = tag.lookup(name('K'));
  return kids instanceof PDFArray ? kids.asArray() : [tag.get(name('K'))].filter((kid) => kid !== undefined);
};
// Not a piece of the page, which has no type.
const tagOf = (kid: PDFObject, { context }: PDFDict): PDFDict | undefined => {
  const found = context.lookup(kid);
  return found instanceof PDFDict && found.has(name('S')) ? found : undefined;
};
const typeOf = (tag: PDFDict) => tag.lookup(name('S'), PDFName).decodeText();
// In reading order.
function tagsIn(tag: PDFDict): PDFDict[] {
  return kidsOf(tag).flatMap((kid) => {
    const child = tagOf(kid, tag);
    return child ? [child, ...tagsIn(child)] : [];
  });
}
// Chromium makes one child of each line. Together, they are the body of the item.
function wrapBody(item: PDFDict): void {
  const lines = kidsOf(item).filter((kid) => {
    const child = tagOf(kid, item);
    return child && !['Lbl', 'LBody'].includes(typeOf(child));
  });
  const first = lines[0] && tagOf(lines[0], item);
  if (!first) return;
  // The words would then come before all the lines.
  if (kidsOf(item).some((kid) => !tagOf(kid, item)))
    throw new Error('A list item with words outside its lines');
  const { context } = item;
  const body = context.obj({ Type: 'StructElem', S: 'LBody', K: lines });
  body.set(name('P'), first.get(name('P')) as PDFObject);
  const ref = context.register(body);
  for (const line of lines) tagOf(line, item)?.set(name('P'), ref);
  item.set(name('K'), context.obj([...kidsOf(item).filter((kid) => !lines.includes(kid)), ref]));
}

// As Chromium writes them. The only tags that can hold several pages.
const GROUPS = ['Document', 'NonStruct'];
/**
 * Each tag must hold what it names, on the page that it says: Chromium says nothing of what it drops. A tag without a
 * page is on that of its parent. Gives the number of the page of each tag, from 0: the first one for a group.
 */
function placeTags(root: PDFDict, pages: PDFPage[], pieces: Set<string>[]): Map<PDFDict, number> {
  const places = new Map<PDFDict, number>();
  let last = 0;
  const place = (tag: PDFDict, inherited?: PDFObject): Set<number> => {
    const own = tag.get(name('Pg')) ?? inherited;
    const held = new Set<number>();
    let isGroup = GROUPS.includes(typeOf(tag));
    for (const kid of kidsOf(tag)) {
      const child = tagOf(kid, tag);
      if (child) {
        for (const at of place(child, own)) held.add(at);
        continue;
      }
      isGroup = false;
      const piece = tag.context.lookup(kid);
      const [ref, stream, number] =
        piece instanceof PDFDict
          ? [piece.get(name('Pg')) ?? own, piece.get(name('Stm')), piece.get(name('MCID'))]
          : [own, undefined, piece];
      const at = pages.length === 1 ? 0 : pages.findIndex((page) => page.ref === ref);
      const holder = stream ?? pages[at]?.node.get(name('Contents'));
      if (!pieces[at]?.has(`${holder} ${number}`)) throw new Error('A tag without its content');
      if (at < last) throw new Error('The tags are not in the order of the pages');
      last = at;
      held.add(at);
    }
    if (held.size > 1 && !isGroup) throw new Error('A tag on several pages');
    places.set(tag, Math.min(...(held.size > 0 ? held : [last])));
    return held;
  };
  for (const kid of kidsOf(root)) {
    const tag = tagOf(kid, root);
    if (tag) place(tag);
  }
  return places;
}
// The texts of a page of the document against its tags. Also makes whole, for a reader, the words cut at the end of a line.
function readTexts(tags: PDFDict[], { blocks }: ComputedPage): void {
  const found = tags.filter((tag) => /^(H\d|P|LI)$/.test(typeOf(tag)));
  const paragraphs = blocks.flatMap(({ content }): readonly FrozenParagraph[] =>
    content.kind === 'text' ? content.paragraphs : content.kind === 'drawing' ? content.caption : [],
  );
  // Chromium makes a tag of spaces, but not of a line break.
  const isPrinted = ({ text }: { text: string }) => /[^\n]/.test(text);
  const written = paragraphs.filter(({ lines }) => lines.some(({ runs }) => runs.some(isPrinted)));
  if (found.length < written.length)
    throw new Error(`The page only has the tags of ${found.length} of the ${written.length} texts`);
  if (found.length > written.length) return;
  written.forEach(({ tag, lines }, i) => {
    const text = found[i] as PDFDict;
    if (typeOf(text) !== tag.toUpperCase()) return;
    // Chromium gives a tag of its own to each run.
    const pieces = tagsIn(text).filter((piece) => kidsOf(piece).every((kid) => !tagOf(kid, piece)));
    const runs = lines.flatMap(({ runs }, j) =>
      drawnRuns(runs).flatMap((run, k, { length }) =>
        isPrinted(run) ? [k === length - 1 && isCut(runs, lines[j + 1])] : [],
      ),
    );
    if (pieces.length < runs.length)
      throw new Error(`Text ${i + 1} only has ${pieces.length} of its ${runs.length} pieces`);
    if (pieces.length > runs.length) return;
    pieces.forEach((piece, j) => {
      if (!runs[j]) return;
      piece.set(name('S'), name('Span'));
      piece.set(name('ActualText'), PDFHexString.fromText('\u00ad'));
    });
  });
}

const words = (text: string | undefined) => text?.replace(/\s+/g, ' ').trim();
// Chromium drops, without a word, the figure of a drawing that paints nothing or whose text it does not find.
function checkFigures(tags: PDFDict[], { blocks }: ComputedPage): void {
  const found = tags
    .filter((tag) => typeOf(tag) === 'Figure')
    .map((tag) => words(tag.lookupMaybe(name('Alt'), PDFString, PDFHexString)?.decodeText()));
  // The page does not use the alternative of a text.
  const drawn = blocks.filter(({ alt, content }) => alt !== null && content.kind !== 'text');
  drawn.forEach(({ id, alt }, i) => {
    if (found[i] === undefined || found[i] === '' || found[i] !== words(alt as string))
      throw new Error(`Block ${id}: its figure or its alternative text is missing`);
  });
  if (found.length > drawn.length) throw new Error('An unexpected figure');
}

const PROFILE = new URL('../assets/sRGB-v2-magic.icc', import.meta.url);
const NAMESPACES = {
  'xmlns:rdf': 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
  'xmlns:xmp': 'http://ns.adobe.com/xap/1.0/',
  'xmlns:xmpMM': 'http://ns.adobe.com/xap/1.0/mm/',
  'xmlns:pdfaid': 'http://www.aiim.org/pdfa/ns/id/',
  'xmlns:pdfuaid': 'http://www.aiim.org/pdfua/ns/id/',
  'xmlns:pdfaExtension': 'http://www.aiim.org/pdfa/ns/extension/',
  'xmlns:pdfaSchema': 'http://www.aiim.org/pdfa/ns/schema#',
  'xmlns:pdfaProperty': 'http://www.aiim.org/pdfa/ns/property#',
};
type Child = Parameters<typeof element>[2];
function xmpOf({ title, language, metadata }: ComputedDocument & Archived): string {
  const list = (kind: 'Alt' | 'Bag' | 'Seq', attributes: object, content: Child) => [
    element(`rdf:${kind}`, {}, [element('rdf:li', attributes, content)]),
  ];
  const record = { 'rdf:parseType': 'Resource' };
  // PDF/A does not know the schema of PDF/UA: it must be described.
  const schema = [
    element('pdfaSchema:schema', {}, ['PDF/UA identification schema']),
    element('pdfaSchema:namespaceURI', {}, [NAMESPACES['xmlns:pdfuaid']]),
    element('pdfaSchema:prefix', {}, ['pdfuaid']),
    element(
      'pdfaSchema:property',
      {},
      list('Seq', record, [
        element('pdfaProperty:name', {}, ['part']),
        element('pdfaProperty:valueType', {}, ['Integer']),
        element('pdfaProperty:category', {}, ['internal']),
        element('pdfaProperty:description', {}, ['Part of ISO 14289']),
      ]),
    ),
  ];
  const dateOf = (iso: string) => `${new Date(iso).toISOString().slice(0, 19)}Z`;
  const date = dateOf(metadata.date);
  const sources = sourcesText(metadata);
  const description = element('rdf:Description', { 'rdf:about': '' }, [
    element('dc:title', {}, list('Alt', { 'xml:lang': 'x-default' }, [title])),
    ...(metadata.author ? [element('dc:creator', {}, list('Seq', {}, [metadata.author]))] : []),
    // Properties that PDF/A knows: nothing to describe.
    ...(sources ? [element('dc:source', {}, [sources])] : []),
    ...(metadata.dataDate ? [element('dc:date', {}, list('Seq', {}, [dateOf(metadata.dataDate)]))] : []),
    element('dc:language', {}, list('Bag', {}, [language])),
    element('xmp:CreateDate', {}, [date]),
    element('xmp:ModifyDate', {}, [date]),
    element('xmpMM:VersionID', {}, [String(metadata.revision)]),
    element('pdfuaid:part', {}, ['1']),
    element('pdfaid:part', {}, ['2']),
    element('pdfaid:conformance', {}, ['U']),
    element('pdfaExtension:schemas', {}, list('Bag', record, schema)),
  ]);
  const meta = element('x:xmpmeta', { 'xmlns:x': 'adobe:ns:meta/' }, [
    element('rdf:RDF', NAMESPACES, [description]),
  ]);
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n${svgToString(meta)}\n<?xpacket end="r"?>`;
}

/**
 * `pdf`: the pages of `document`, printed by Chromium with its tags. The same two give the same bytes.
 * Refuses what it does not expect, rather than give a file that would not pass the checks.
 * `facts`: until the document holds them.
 */
export async function makeAccessible(
  pdf: Uint8Array,
  document: ComputedDocument,
  facts?: ArchiveFacts,
): Promise<Uint8Array> {
  const described = { ...document, metadata: { ...document.metadata, ...facts } };
  const file = await loadPdf(pdf, { throwOnInvalidObject: true });
  const { catalog, context } = file;
  const pages = file.getPages();
  if (pages.length !== document.pages.length)
    throw new Error(`${pages.length} pages instead of ${document.pages.length}`);
  const root = catalog.lookup(name('StructTreeRoot'));
  if (!(root instanceof PDFDict)) throw new Error('The page has no tags');
  // A document has none. Each one would need a description.
  if (pages.some(({ node }) => node.has(name('Annots')))) throw new Error('The page has links');

  const tags = tagsIn(root);
  const [read, size] = [new Map<PDFRef, boolean | null>(), { left: MAX_UNPACKED }];
  const pieces = pages.map(({ node }) => markPage(node, read, size));
  const places = placeTags(root, pages, pieces);
  document.pages.forEach((page, i) => {
    const own = tags.filter((tag) => places.get(tag) === i);
    checkFigures(own, page);
    readTexts(own, page);
  });
  for (const tag of tags) if (typeOf(tag) === 'LI') wrapBody(tag);
  // The first title must be of the first level, and the blocks can be in any order: raises those before the main one.
  for (const title of tags.filter((tag) => /^H\d$/.test(typeOf(tag)))) {
    if (typeOf(title) === 'H1') break;
    title.set(name('S'), name('H1'));
  }
  root.set(name('RoleMap'), context.obj({ Strong: 'Span', Em: 'Span' }));

  setPdfMetadata(file, described);
  const xmp = context.stream(Buffer.from(xmpOf(described)), { Type: 'Metadata', Subtype: 'XML' });
  catalog.set(name('Metadata'), context.register(xmp));
  catalog.set(name('Lang'), PDFHexString.fromText(document.language));
  catalog.set(name('ViewerPreferences'), context.obj({ DisplayDocTitle: true }));
  const intent = context.obj({
    ...{ Type: 'OutputIntent', S: 'GTS_PDFA1' },
    ...{ OutputConditionIdentifier: PDFString.of('sRGB'), Info: PDFString.of('sRGB') },
    DestOutputProfile: context.register(context.flateStream(await readFile(PROFILE), { N: 3 })),
  });
  catalog.set(name('OutputIntents'), context.obj([intent]));
  const id = createHash('sha256').update(JSON.stringify(described)).digest('hex').slice(0, 32);
  context.trailerInfo.ID = context.obj([PDFHexString.of(id), PDFHexString.of(id)]);
  return file.save();
}

/**
 * `makeAccessible` in a thread of its own: a heavy map would hold the service for seconds. `signal` is the only limit on
 * its time: rejects with its reason, once the thread has ended. Too heavy, names the heaviest map.
 */
export async function accessible(
  pdf: Uint8Array,
  document: ComputedDocument,
  signal: AbortSignal,
): Promise<Uint8Array> {
  return runThread(import.meta.url, { accessible: { pdf, document } }, signal, {
    label: 'the accessible PDF',
    refuse: (code) =>
      TOO_HEAVY.has(code)
        ? Object.assign(failure(422, 'The page is too heavy to describe'), { block: heaviestMap(document) })
        : undefined,
  });
}
if (!isMainThread && workerData?.accessible) {
  const { pdf, document } = workerData.accessible;
  parentPort?.postMessage(await makeAccessible(pdf, document));
}
