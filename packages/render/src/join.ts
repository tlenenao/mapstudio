// Joins PDF files into one, with their tags: `copyPages` of pdf-lib leaves the tags behind.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { svgToString } from '@mapstudio/core';
import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import type { Browsers } from './browsers.ts';
import { failure } from './failure.ts';
import { element, SOURCES_BETWEEN } from './metadata.ts';
import { loadPdf } from './pdf.ts';
import { everything } from './printer/verify.ts';
import { runThread } from './thread.ts';

const name = PDFName.of;
// pdf-lib holds every part and the result: about five times the parts. More is for several volumes.
export const MAX_PARTS = 30;
export const MAX_JOINED_BYTES = 75 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
// All that is read of a file. Anything else would be lost without a word.
const KNOWN = new Set(
  `Type Version Extensions Pages PageMode PageLayout MarkInfo StructTreeRoot Outlines ViewerPreferences Lang Metadata
  OutputIntents OCProperties`.split(/\s+/),
);
const KNOWN_TAGS = new Set(['Type', 'K', 'ParentTree', 'ParentTreeNextKey', 'IDTree', 'RoleMap']);
const onlyKnown = (dict: PDFDict, known: Set<string>) => {
  for (const key of dict.keys())
    if (!known.has(key.decodeText())) throw new Error(`A file with ${key.decodeText()} cannot be joined`);
};
const sha256 = (...parts: (string | Uint8Array)[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};
const textOf = (stream: PDFObject | undefined) =>
  stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8') : '';
const refIn = (dict: PDFDict, key: string): PDFRef => {
  const ref = dict.get(name(key));
  if (!(ref instanceof PDFRef)) throw new Error(`${key} is not an object of its own`);
  return ref;
};
const listOf = (dict: PDFDict, key: string): PDFObject[] => {
  const value = dict.lookup(name(key));
  if (value instanceof PDFArray) return value.asArray();
  return value ? [dict.get(name(key)) as PDFObject] : [];
};

async function open(bytes: Uint8Array): Promise<PDFDocument> {
  // pdf-lib reads what is left of a file that was cut.
  if (!Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).subarray(-1024).includes('%%EOF'))
    throw new Error('A file without its end');
  const file = await loadPdf(bytes, { throwOnInvalidObject: true });
  if (file.getPageCount() === 0) throw new Error('A file without a page');
  onlyKnown(file.catalog, KNOWN);
  // It leaves out, without a word, an object whose start it cannot read.
  for (const holder of everything(file))
    for (const value of holder instanceof PDFArray ? holder.asArray() : holder.values())
      if (value instanceof PDFRef && !file.context.lookup(value))
        throw new Error('A file with a missing object');
  return file;
}

// What two files must share, as only that of the first one stays: what they claim to be, their inks, their language.
function kindOf({ catalog }: PDFDocument): string {
  const xmp = textOf(catalog.lookup(name('Metadata')));
  const claims = xmp.match(/(?:pdfaid|pdfuaid|pdfxid):\w+(?:>|=["'])[^<"']*/g) ?? [];
  const intents = catalog.lookupMaybe(name('OutputIntents'), PDFArray);
  const inks = Array.from({ length: intents?.size() ?? 0 }, (_, i) => {
    const intent = intents?.lookup(i, PDFDict);
    const profile = intent?.lookup(name('DestOutputProfile'));
    const bytes = profile instanceof PDFRawStream ? decodePDFRawStream(profile).decode() : '';
    return [...['S', 'OutputConditionIdentifier'].map((key) => `${intent?.get(name(key))}`), sha256(bytes)];
  });
  const language = catalog.lookup(name('Lang'));
  return JSON.stringify([
    [...new Set(claims)].sort(),
    inks,
    language instanceof PDFHexString ? language.decodeText() : (language?.toString() ?? null),
    catalog.has(name('StructTreeRoot')),
  ]);
}

type Tags = {
  ref: PDFRef;
  root: PDFDict;
  top: PDFRef;
  document: PDFDict;
  parents: [number, PDFObject][];
  // The headers of tables, by the names that the cells call them. In hexadecimal: any byte can be there.
  ids: [string, PDFObject][];
};
const hexOf = (id: PDFObject | undefined): string => {
  if (!(id instanceof PDFString || id instanceof PDFHexString))
    throw new Error('A tag whose name is not a text');
  return Buffer.from(id.asBytes()).toString('hex');
};
// The pairs of a tree of numbers or of names, one after the other.
const leavesOf = (tree: PDFDict, key: 'Nums' | 'Names'): PDFObject[] => [
  ...listOf(tree, key),
  ...listOf(tree, 'Kids').flatMap((branch) => leavesOf(tree.context.lookup(branch, PDFDict), key)),
];
const pairsOf = <Key>(leaves: PDFObject[], read: (key: PDFObject) => Key): [Key, PDFObject][] =>
  leaves.flatMap((key, i): [Key, PDFObject][] =>
    i % 2 === 0 ? [[read(key), leaves[i + 1] as PDFObject]] : [],
  );
function tagsOf({ catalog, context }: PDFDocument): Tags | null {
  if (!catalog.has(name('StructTreeRoot'))) return null;
  const ref = refIn(catalog, 'StructTreeRoot');
  const root = context.lookup(ref, PDFDict);
  onlyKnown(root, KNOWN_TAGS);
  const [top, ...more] = listOf(root, 'K');
  const document = context.lookup(top);
  if (
    more.length > 0 ||
    !(top instanceof PDFRef && document instanceof PDFDict && document.get(name('S')) === name('Document'))
  )
    throw new Error('The tags are not those of one document');
  const parents = pairsOf(leavesOf(root.lookup(name('ParentTree'), PDFDict), 'Nums'), (key) =>
    context.lookup(key, PDFNumber).asNumber(),
  );
  const names = root.lookupMaybe(name('IDTree'), PDFDict);
  const ids = pairsOf(names ? leavesOf(names, 'Names') : [], (id) => hexOf(context.lookup(id)));
  return { ref, root, top, document, parents, ids };
}
// Each file numbers from 0 the places that its tags name. Gives the first number that is free after them.
function shiftParents(file: PDFDocument, tags: Tags | null, by: number): number {
  let next = by;
  for (const entry of tags?.parents ?? []) {
    entry[0] += by;
    next = Math.max(next, entry[0] + 1);
  }
  for (const dict of everything(file)) {
    if (dict instanceof PDFArray) continue;
    for (const key of ['StructParents', 'StructParent']) {
      const number = dict.lookup(name(key));
      if (!(number instanceof PDFNumber)) continue;
      dict.set(name(key), PDFNumber.of(number.asNumber() + by));
      next = Math.max(next, number.asNumber() + by + 1);
    }
  }
  return next;
}
// Chromium gives the same names in each file: a cell would find the header of another one.
function renameIds(file: PDFDocument, tags: Tags | null, part: number): void {
  if (!tags?.ids.length) return;
  const prefix = Buffer.from(`${part}-`).toString('hex');
  const renamed = (id: PDFObject | undefined) => PDFHexString.of(prefix + hexOf(file.context.lookup(id)));
  for (const entry of tags.ids) entry[0] = prefix + entry[0];
  for (const dict of everything(file)) {
    if (dict instanceof PDFArray) continue;
    // A tag, then what a cell says of its headers.
    if (dict.has(name('S')) && dict.has(name('P')) && dict.has(name('ID')))
      dict.set(name('ID'), renamed(dict.get(name('ID'))));
    if (dict.get(name('O')) === name('Table') && dict.has(name('Headers')))
      dict.set(name('Headers'), file.context.obj(listOf(dict, 'Headers').map(renamed)));
  }
}
function addRoles(root: PDFDict, theirs: PDFDict): void {
  const roles = root.lookupMaybe(name('RoleMap'), PDFDict) ?? root.context.obj({});
  for (const [key, role] of theirs.lookupMaybe(name('RoleMap'), PDFDict)?.entries() ?? []) {
    if ((roles.get(key) ?? role) !== role) throw new Error(`The tag ${key.decodeText()} has two meanings`);
    roles.set(key, role);
  }
  root.set(name('RoleMap'), roles);
}

// The bookmarks of a file, or one for the whole of it.
function bookmarksOf(file: PDFDocument, title: string): { ref: PDFRef; items: PDFRef[] } {
  const { catalog, context } = file;
  if (!catalog.has(name('Outlines'))) catalog.set(name('Outlines'), context.register(context.obj({})));
  const ref = refIn(catalog, 'Outlines');
  const outlines = context.lookup(ref, PDFDict);
  const items: PDFRef[] = [];
  for (let item = outlines.get(name('First')); item instanceof PDFRef; )
    item = context.lookup(items[items.push(item) - 1], PDFDict).get(name('Next'));
  if (items.length === 0) {
    const item = context.obj({ Parent: ref, Dest: [file.getPage(0).ref, 'Fit'] });
    item.set(name('Title'), PDFHexString.fromText(file.getTitle() || title));
    items.push(context.register(item));
  }
  return { ref, items };
}
function linkBookmarks(context: PDFContext, ref: PDFRef, items: PDFRef[]): void {
  const outlines = context.lookup(ref, PDFDict);
  let count = 0;
  items.forEach((item, i) => {
    const dict = context.lookup(item, PDFDict);
    for (const [key, near] of [
      ['Prev', items[i - 1]],
      ['Next', items[i + 1]],
    ] as const)
      if (near) dict.set(name(key), near);
    // Below zero: closed.
    count += 1 + Math.max(0, dict.lookupMaybe(name('Count'), PDFNumber)?.asNumber() ?? 0);
  });
  outlines.set(name('First'), items[0] as PDFRef);
  outlines.set(name('Last'), items.at(-1) as PDFRef);
  outlines.set(name('Count'), PDFNumber.of(count));
}

const LAYERS = ['ON', 'OFF', 'Order', 'Locked', 'RBGroups', 'AS'];
// Without its settings, a layer that must stay hidden would show.
function addLayers({ catalog, context }: PDFDocument, theirs: PDFDict | undefined): void {
  if (!theirs) return;
  const key = name('OCProperties');
  const ours = catalog.lookupMaybe(key, PDFDict);
  if (!ours) {
    catalog.set(key, theirs);
    return;
  }
  const [settings, more] = [ours, theirs].map((layers) => layers.lookup(name('D'), PDFDict)) as [
    PDFDict,
    PDFDict,
  ];
  if (settings.get(name('BaseState')) !== more.get(name('BaseState')))
    throw new Error('The layers do not start in the same state');
  const add = (to: PDFDict, from: PDFDict, key: string) => {
    if (from.has(name(key))) to.set(name(key), context.obj([...listOf(to, key), ...listOf(from, key)]));
  };
  add(ours, theirs, 'OCGs');
  for (const key of LAYERS) add(settings, more, key);
}

// What the files say of their data. Each has its own: a first one without any figure has none.
type Facts = Record<'info' | 'sources' | 'dates', Set<string>>;
function addFacts({ info, sources, dates }: Facts, { catalog, context }: PDFDocument): void {
  const told = context.lookupMaybe(context.trailerInfo.Info, PDFDict)?.lookup(name('Sources'));
  const xmp = textOf(catalog.lookup(name('Metadata')));
  const add = (to: Set<string>, words = '') => {
    for (const one of words.split(SOURCES_BETWEEN)) if (one) to.add(one);
  };
  if (told instanceof PDFHexString || told instanceof PDFString) add(info, told.decodeText());
  // Left as XML writes them.
  add(sources, /<dc:source>([^<]*)/.exec(xmp)?.[1]);
  const list = /<dc:date>.*?<\/dc:date>/s.exec(xmp)?.[0] ?? '';
  for (const [, date = ''] of list.matchAll(/<rdf:li>([^<]*)/g)) dates.add(date);
}

const XMP_TITLE = /(<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]*>)[^<]*(<\/rdf:li>.*?<\/dc:title>)/s;
const XMP_FACTS = /<dc:source>.*?<\/dc:source>|<dc:date>.*?<\/dc:date>/gs;
function describe(file: PDFDocument, title: string, { info, sources, dates }: Facts): void {
  file.setTitle(title);
  const { catalog, context } = file;
  if (info.size > 0)
    context
      .lookup(context.trailerInfo.Info, PDFDict)
      .set(name('Sources'), PDFHexString.fromText([...info].join(SOURCES_BETWEEN)));
  if (!catalog.has(name('Metadata'))) return;
  const ref = refIn(catalog, 'Metadata');
  const old = textOf(context.lookup(ref)).replace(XMP_FACTS, '');
  if (!XMP_TITLE.test(old)) throw new Error('The description of the file has no title');
  const [, written] = /^<t>(.*)<\/t>$/s.exec(svgToString(element('t', {}, [title]))) ?? [];
  const facts = [
    sources.size > 0 ? `<dc:source>${[...sources].join(SOURCES_BETWEEN)}</dc:source>` : '',
    dates.size > 0
      ? `<dc:date><rdf:Seq>${[...dates].map((date) => `<rdf:li>${date}</rdf:li>`).join('')}</rdf:Seq></dc:date>`
      : '',
  ].join('');
  const xmp = old.replace(XMP_TITLE, (_, before, after) => before + written + after + facts);
  context.assign(ref, context.stream(Buffer.from(xmp), { Type: 'Metadata', Subtype: 'XML' }));
}

function checkSize(lengths: readonly number[]): void {
  if (lengths.length > MAX_PARTS || lengths.reduce((sum, length) => sum + length, 0) > MAX_JOINED_BYTES)
    throw failure(413, 'Too many files to join, or too heavy ones');
}

/**
 * One file of all the pages, in order, with their tags, bookmarks and layers. What describes a file is that of the first
 * one, but its title, and the sources and dates of the data, which are those of all. The same parts give the same bytes. Refuses what it does not expect: files of different kinds,
 * and whatever it would lose.
 */
export async function joinPdfs(parts: readonly Uint8Array[], title: string): Promise<Uint8Array> {
  const [first, ...others] = parts;
  if (!first) throw new Error('No file to join');
  checkSize(parts.map(({ length }) => length));
  const file = await open(first);
  const { catalog, context } = file;
  const kind = kindOf(file);
  const tags = tagsOf(file);
  let next = shiftParents(file, tags, 0);
  if (others.length > 0) renameIds(file, tags, 0);
  const outline = others.length > 0 ? bookmarksOf(file, title) : null;
  const facts: Facts = { info: new Set(), sources: new Set(), dates: new Set() };
  addFacts(facts, file);

  // By what they hold: a profile or a font that all the files have is written once.
  const written = new Map<string, PDFRef>();
  const streamsOf = (part: PDFDocument) =>
    part.context.enumerateIndirectObjects().flatMap(([ref, stream]): [PDFRef, string][] => {
      if (!(stream instanceof PDFRawStream)) return [];
      // Set again when the file is written. In some files, it is an object of its own.
      stream.dict.delete(name('Length'));
      const dict = stream.dict.toString();
      return / \d+ R\b/.test(dict) ? [] : [[ref, sha256(dict, stream.contents)]];
    });
  for (const [ref, hash] of streamsOf(file)) written.set(hash, ref);

  for (const [i, bytes] of others.entries()) {
    const part = await open(bytes);
    if (kindOf(part) !== kind) throw new Error('Files of different kinds cannot be joined');
    addFacts(facts, part);
    const theirs = tagsOf(part);
    next = shiftParents(part, theirs, next);
    renameIds(part, theirs, i + 1);
    const bookmarks = bookmarksOf(part, title);
    const streams = streamsOf(part);

    // One for all the part, so that the tags find the pages already copied. It takes as copied what `known` holds.
    const copier = PDFObjectCopier.for(part.context, context);
    // biome-ignore lint/complexity/useLiteralKeys: private for the types
    const known = copier['traversedObjects'];
    for (const [ref, hash] of streams) {
      const same = written.get(hash);
      if (same) known.set(ref, same);
    }
    if (outline) known.set(bookmarks.ref, outline.ref);
    for (const { ref } of part.getPages()) {
      const page = copier.copy(ref);
      const above = catalog.insertLeafNode(page, catalog.Pages().Count().asNumber());
      context.lookup(page, PDFDict).set(name('Parent'), above);
    }
    if (tags && theirs) {
      known.set(theirs.ref, tags.ref);
      known.set(theirs.top, tags.top);
      const kids = listOf(theirs.document, 'K').map((kid) => copier.copy(kid));
      tags.document.set(name('K'), context.obj([...listOf(tags.document, 'K'), ...kids]));
      for (const [key, parent] of theirs.parents) tags.parents.push([key, copier.copy(parent)]);
      for (const [id, tag] of theirs.ids) tags.ids.push([id, copier.copy(tag)]);
      addRoles(tags.root, theirs.root);
    }
    outline?.items.push(...bookmarks.items.map((item) => copier.copy(item)));
    const layers = part.catalog.lookupMaybe(name('OCProperties'), PDFDict);
    addLayers(file, layers && copier.copy(layers));
    for (const [ref, hash] of streams) {
      const copy = known.get(ref);
      if (copy instanceof PDFRef) written.set(hash, copy);
    }
  }

  if (tags) {
    const numbers = tags.parents
      .sort(([a], [b]) => a - b)
      .flatMap(([key, parent]) => [PDFNumber.of(key), parent]);
    tags.root.set(name('ParentTree'), context.register(context.obj({ Nums: numbers })));
    tags.root.set(name('ParentTreeNextKey'), PDFNumber.of(next));
    if (tags.ids.length > 0) {
      const names = tags.ids
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .flatMap(([id, tag]) => [PDFHexString.of(id), tag]);
      tags.root.set(name('IDTree'), context.register(context.obj({ Names: names })));
    }
  }
  if (outline) linkBookmarks(context, outline.ref, outline.items);
  describe(file, title, facts);
  const id = PDFHexString.of(sha256(title, ...parts.map((part) => sha256(part))).slice(0, 32));
  context.trailerInfo.ID = context.obj([id, id]);
  return file.save();
}

/** The parts of `body`, that has them end to end. `lengths`: checked against the size it tells, which Node holds it to. */
export async function readParts(
  body: Readable,
  lengths: readonly number[],
  signal: AbortSignal,
): Promise<Uint8Array[]> {
  const whole = new Uint8Array(lengths.reduce((sum, length) => sum + length, 0));
  let read = 0;
  const { promise: late, reject } = Promise.withResolvers<never>();
  late.catch(() => {});
  const stop = () => reject(signal.reason);
  signal.addEventListener('abort', stop);
  try {
    signal.throwIfAborted();
    // The end of the time leaves the body open: to destroy it would cut the answer too.
    const pieces = body.iterator({ destroyOnReturn: false });
    for (;;) {
      const { done, value } = await Promise.race([pieces.next(), late]);
      if (done) break;
      whole.set(value, read);
      read += value.length;
    }
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  let end = 0;
  return lengths.map((length) => {
    end += length;
    return whole.subarray(end - length, end);
  });
}

let joining = false;
/**
 * `joinPdfs` in a process of its own, for the renderer only: the service has not this memory. It takes the place of an
 * export, so that there is never more than one beside it. A second one is refused with 503. `lengths`: those
 * of the parts, in bytes. `read` gives the parts, asked for only once all this is checked and the place is taken: a
 * joining that is refused holds nothing. They are empty afterwards.
 */
export async function joinFiles(
  browsers: Pick<Browsers, 'make'>,
  lengths: readonly number[],
  read: (signal: AbortSignal) => Promise<readonly Uint8Array[]>,
  title: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  checkSize(lengths);
  if (joining) throw failure(503, 'Files are already being joined');
  joining = true;
  try {
    return await browsers.make(
      async ({ signal }) => {
        const parts = await read(signal);
        // Node keeps small buffers in one block, that cannot leave.
        const own = parts.map((part) => (part.length < Buffer.poolSize ? new Uint8Array(part) : part));
        return runThread<Uint8Array>(import.meta.url, { parts: own, title }, signal, {
          label: 'the joining',
          refuse: (code) =>
            code === 'ERR_WORKER_OUT_OF_MEMORY' ? failure(413, 'The files are too heavy to join') : undefined,
          transfer: [...new Set(own.map(({ buffer }) => buffer as ArrayBuffer))],
        });
      },
      { timeoutMs: TIMEOUT_MS, signal },
    );
  } finally {
    joining = false;
  }
}
// For `runThread`.
export const apart = ({ parts, title }: { parts: Uint8Array[]; title: string }) => joinPdfs(parts, title);
