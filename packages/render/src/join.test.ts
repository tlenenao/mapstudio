import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import type { Making } from './browsers.ts';
import { joinFiles, joinPdfs, MAX_JOINED_BYTES, MAX_PARTS } from './join.ts';
import { sheetPdf } from './testing/printer-pdf.ts';

const name = PDFName.of;
const TITLE = 'Atlas <1> & « 2 » $1';
const xmpOf = (
  claims: string,
  title = '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Old</rdf:li></rdf:Alt></dc:title>',
) => `<rdf:RDF><rdf:Description>${title}${claims}</rdf:Description></rdf:RDF>`;
const ACCESSIBLE = '<pdfuaid:part>1</pdfuaid:part><pdfaid:part>2</pdfaid:part>';

type Options = {
  tagged?: boolean;
  language?: string;
  xmp?: string | null;
  profile?: string;
  roles?: Record<string, string>;
  bookmarks?: boolean;
  change?: (pdf: PDFDocument, context: PDFContext) => void;
};
// A file as `makeAccessible` gives it: a page for each text, with one tag.
async function partOf(
  texts: string[],
  {
    tagged = true,
    language = 'fr',
    xmp = xmpOf(ACCESSIBLE),
    profile = 'profile',
    roles = { Strong: 'Span' },
    bookmarks = false,
    change,
  }: Options = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { catalog, context } = pdf;
  pdf.setTitle(`Part ${texts[0]}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const [root, top] = [context.nextRef(), context.nextRef()];
  const tags = texts.map((text, i) => {
    const page = pdf.addPage([300, 200]);
    page.node.set(name('StructParents'), PDFNumber.of(i));
    page.node.setFontDictionary(name('F1'), font.ref);
    const content = `/P <</MCID 0>> BDC BT /F1 12 Tf 20 100 Td (${text}) Tj ET EMC`;
    page.node.set(name('Contents'), context.register(context.flateStream(content)));
    return tagged
      ? context.register(context.obj({ Type: 'StructElem', S: 'P', P: top, Pg: page.ref, K: 0 }))
      : page.ref;
  });
  if (tagged) {
    const parents = context.register(context.obj({ Nums: tags.flatMap((tag, i) => [i, [tag]]) }));
    context.assign(
      root,
      context.obj({ Type: 'StructTreeRoot', K: top, ParentTree: parents, RoleMap: roles }),
    );
    // Chromium does not make a list of a single child.
    context.assign(
      top,
      context.obj({
        Type: 'StructElem',
        S: 'Document',
        P: root,
        K: tags.length === 1 ? (tags[0] as PDFRef) : tags,
      }),
    );
    catalog.set(name('StructTreeRoot'), root);
    catalog.set(name('MarkInfo'), context.obj({ Marked: true }));
  }
  if (bookmarks) {
    const outlines = context.nextRef();
    const refs = texts.map(() => context.nextRef());
    texts.forEach((text, i) => {
      const item = context.obj({
        Parent: outlines,
        Dest: [pdf.getPage(i).ref, 'Fit'],
        SE: tags[i] as PDFRef,
      });
      item.set(name('Title'), PDFHexString.fromText(`Mark ${text}`));
      if (refs[i - 1]) item.set(name('Prev'), refs[i - 1] as PDFRef);
      if (refs[i + 1]) item.set(name('Next'), refs[i + 1] as PDFRef);
      context.assign(refs[i] as PDFRef, item);
    });
    context.assign(
      outlines,
      context.obj({ First: refs[0] as PDFRef, Last: refs.at(-1) as PDFRef, Count: refs.length }),
    );
    catalog.set(name('Outlines'), outlines);
  }
  catalog.set(name('Lang'), PDFHexString.fromText(language));
  if (xmp !== null)
    catalog.set(
      name('Metadata'),
      context.register(context.stream(Buffer.from(xmp), { Type: 'Metadata', Subtype: 'XML' })),
    );
  const icc = context.register(context.flateStream(profile, { N: 3 }));
  catalog.set(
    name('OutputIntents'),
    context.obj([{ Type: 'OutputIntent', S: 'GTS_PDFA1', DestOutputProfile: icc }]),
  );
  change?.(pdf, context);
  return pdf.save();
}
const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false });
const joined = async (parts: Uint8Array[]) => load(await joinPdfs(parts, TITLE));

type Node = { role?: string; id?: string; children?: Node[] };
/** By PDF.js, which goes from each page to its tags by the tree of the parents. */
async function readPdf(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const { items } = await page.getTextContent({ includeMarkedContent: true });
    const words = new Map<string | undefined, string>();
    let open: string | undefined;
    for (const item of items)
      if ('str' in item) words.set(open, (words.get(open) ?? '') + item.str);
      else open = item.type.startsWith('begin') ? item.id : undefined;
    const read = ({ role, id, children }: Node): string =>
      children ? `${role}(${children.map(read).join()})` : (words.get(id) ?? 'nothing');
    const tree = (await page.getStructTree()) as Node | null;
    pages.push({ text: [...words.values()].join(''), tags: tree && read(tree) });
  }
  const outline = [];
  for (const { title, dest } of (await pdf.getOutline()) ?? [])
    outline.push([title, await pdf.getPageIndex((dest as { num: number; gen: number }[])[0] as never)]);
  const { info, metadata } = await pdf.getMetadata();
  const layers = await pdf.getOptionalContentConfig();
  await pdf.loadingTask.destroy();
  return { pages, outline, title: (info as { Title: string }).Title, xmp: metadata?.get('dc:title'), layers };
}
const pagesOf = async (parts: Uint8Array[]) => (await readPdf(await joinPdfs(parts, TITLE))).pages;
const rootOf = (pdf: PDFDocument) => pdf.catalog.lookup(name('StructTreeRoot'), PDFDict);

test('three tagged files of two pages: every text in its order, with its tag on its page', async () => {
  const parts = [await partOf(['a', 'b']), await partOf(['c', 'd']), await partOf(['e', 'f'])];
  expect(await pagesOf(parts)).toEqual(
    [...'abcdef'].map((text) => ({ text, tags: `Root(Document(P(${text})))` })),
  );
  const pdf = await joined(parts);
  const root = rootOf(pdf);
  const top = root.lookup(name('K'), PDFDict);
  expect(top.get(name('P'))).toBe(pdf.catalog.get(name('StructTreeRoot')));
  const kids = top
    .lookup(name('K'))
    ?.toString()
    .match(/\d+ 0 R/g);
  expect(kids).toHaveLength(6);
  for (let i = 0; i < 6; i++) {
    const kid = (top.lookup(name('K')) as unknown as { lookup(i: number): PDFDict }).lookup(i);
    expect(kid.get(name('P'))).toBe(root.get(name('K')));
    expect(kid.get(name('Pg'))).toBe(pdf.getPage(i).ref);
  }
});

test('one file of one page each, whose only tag is not in a list', async () => {
  const pages = await pagesOf([await partOf(['a']), await partOf(['b'])]);
  expect(pages.map(({ tags }) => tags)).toEqual(['Root(Document(P(a)))', 'Root(Document(P(b)))']);
});

test('numbers the places of the tags without a repeat, and finds them all', async () => {
  // As the annotation of a link, which has a number of its own.
  const change = (pdf: PDFDocument, context: PDFContext) => {
    const tag = rootOf(pdf).lookup(name('K'), PDFDict).get(name('K')) as PDFRef;
    const link = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', StructParent: 1 }));
    pdf.getPage(0).node.set(name('Annots'), context.obj([link]));
    // In branches, as large files have them.
    const branch = (from: number, parent: PDFRef | PDFRef[]) => context.obj({ Nums: [from, parent] });
    rootOf(pdf).set(name('ParentTree'), context.obj({ Kids: [branch(0, [tag]), branch(1, tag)] }));
  };
  const parts = await Promise.all(['a', 'b', 'c'].map((text) => partOf([text], { change })));
  const pdf = await joined(parts);
  const numbers = pdf.getPages().flatMap(({ node }) => {
    const link = node.Annots()?.lookup(0, PDFDict);
    return [node.get(name('StructParents')), link?.get(name('StructParent'))].map(String);
  });
  expect(numbers).toEqual(['0', '1', '2', '3', '4', '5']);
  const tree = rootOf(pdf).lookup(name('ParentTree'), PDFDict).lookup(name('Nums')) as never as {
    asArray(): unknown[];
  };
  expect(
    tree
      .asArray()
      .filter((_, i) => i % 2 === 0)
      .map(String),
  ).toEqual(numbers);
  expect(String(rootOf(pdf).get(name('ParentTreeNextKey')))).toBe('6');
});

test('a single file keeps all but its title', async () => {
  const part = await partOf(['a', 'b'], { bookmarks: true });
  const [before, after] = [await readPdf(part), await readPdf(await joinPdfs([part], TITLE))];
  expect(after.pages).toEqual(before.pages);
  expect(after.outline).toEqual(before.outline);
  expect([before.title, before.xmp]).toEqual(['Part a', 'Old']);
  expect([after.title, after.xmp]).toEqual([TITLE, TITLE]);
  expect((await joined([await partOf(['a'])])).catalog.has(name('Outlines'))).toBe(false);
});

test('refuses no file, an empty one, a damaged one, one without a page', async () => {
  const good = await partOf(['a']);
  await expect(joinPdfs([], TITLE)).rejects.toThrow('No file to join');
  const empty = await PDFDocument.create({ updateMetadata: false });
  const damaged = Buffer.from(good);
  damaged.fill('x', 20, 60);
  for (const bad of [
    new Uint8Array(),
    Buffer.from('%PDF-1.7\n%%EOF'),
    good.subarray(0, good.length / 2),
    good.subarray(0, good.length - 10),
    damaged,
    await empty.save({ addDefaultPage: false }),
  ]) {
    await expect(joinPdfs([bad], TITLE)).rejects.toThrow();
    await expect(joinPdfs([good, bad], TITLE)).rejects.toThrow();
  }
});

test('a hundred pages, by lots of ten: none is lost nor there twice, and each has its own tag', async () => {
  const texts = Array.from({ length: 100 }, (_, i) => `page ${i + 1}`);
  const lots = [];
  for (let i = 0; i < 100; i += 10) {
    const pages = await Promise.all(texts.slice(i, i + 10).map((text) => partOf([text])));
    lots.push(await joinPdfs(pages, TITLE));
  }
  expect(await pagesOf(lots)).toEqual(texts.map((text) => ({ text, tags: `Root(Document(P(${text})))` })));
});

test('refuses more than what its memory takes, before reading anything', async () => {
  const refused = { statusCode: 413 };
  const [one, half] = [new Uint8Array(1), new Uint8Array(MAX_JOINED_BYTES / 2 + 1)];
  await expect(joinPdfs(Array(MAX_PARTS + 1).fill(one), TITLE)).rejects.toMatchObject(refused);
  await expect(joinPdfs([half, half], TITLE)).rejects.toMatchObject(refused);
});

// Without Chromium: a place, and its signal.
const place = (signal = AbortSignal.timeout(30_000)) => ({
  make: <T>(file: (making: Making) => Promise<T>) => file({ signal } as Making),
});
const join = (browsers: ReturnType<typeof place>, parts: Uint8Array[]) =>
  joinFiles(
    browsers,
    parts.map(({ length }) => length),
    async () => parts,
    TITLE,
  );
test('in a process: the same file, one joining at a time, and nothing copied', async () => {
  const heavy = xmpOf(' '.repeat(Buffer.poolSize) + ACCESSIBLE);
  const parts = [await partOf(['a'], { xmp: heavy }), await partOf(['b'])] as const;
  const expected = await joinPdfs(parts, TITLE);
  // Small, in the block that Node shares between buffers: what is beside it must stay.
  const [large, small] = [parts[0].slice(), Buffer.from(parts[1])];
  const joining = join(place(), [large, small]);
  await expect(join(place(), [small])).rejects.toMatchObject({ statusCode: 503 });
  expect(Buffer.from(await joining).equals(Buffer.from(expected))).toBe(true);
  expect(large).toHaveLength(0);
  expect(small.equals(parts[1])).toBe(true);
  // The place is free again, after a failure too.
  await expect(join(place(), [new Uint8Array(1)])).rejects.toThrow('without its end');
  await expect(join(place(AbortSignal.abort(new Error('left'))), [small])).rejects.toThrow('left');
  expect(await join(place(), [small])).not.toHaveLength(0);
});

test('too heavy: refused before it takes a place, or reads anything', async () => {
  const make = () => Promise.reject(new Error('it took a place'));
  const read = () => Promise.reject(new Error('it read'));
  for (const lengths of [[MAX_JOINED_BYTES, 1], Array(MAX_PARTS + 1).fill(1)])
    await expect(joinFiles({ make }, lengths, read, TITLE)).rejects.toMatchObject({ statusCode: 413 });
  await expect(joinFiles(place(), [1], read, TITLE)).rejects.toThrow('it read');
});

test('the sources and the dates of every file, each once, even if the first file has none', async () => {
  const told = (sources: string[], date: string) =>
    partOf(['a'], {
      xmp: xmpOf(
        `<dc:source>${sources.join(' ; ').replaceAll('&', '&amp;')}</dc:source><dc:date><rdf:Seq><rdf:li>${date}</rdf:li></rdf:Seq></dc:date>${ACCESSIBLE}`,
      ),
      change: ({ context }) =>
        context
          .lookup(context.trailerInfo.Info, PDFDict)
          .set(name('Sources'), PDFHexString.fromText(sources.join(' ; '))),
    });
  const [cover, a, b] = [
    await partOf(['cover']),
    await told(['Registre', 'Été & co'], '2025-01-15'),
    await told(['Registre', 'Stock'], '2023-06-01'),
  ];
  const factsOf = async (parts: Uint8Array[]) => {
    const pdf = await joined(parts);
    const { dict, contents } = pdf.catalog.lookup(name('Metadata')) as PDFRawStream;
    expect(dict.has(name('Filter'))).toBe(false);
    const xmp = Buffer.from(contents).toString();
    const info = pdf.context.lookup(pdf.context.trailerInfo.Info, PDFDict).lookup(name('Sources'));
    return {
      info: info && (info as PDFHexString).decodeText(),
      sources: [...xmp.matchAll(/<dc:source>(.*?)<\/dc:source>/g)].map(([, one]) => one),
      dates: [...xmp.matchAll(/<rdf:li>(.*?)<\/rdf:li>/g)].map(([, one]) => one),
    };
  };
  const all = {
    info: 'Registre ; Été & co ; Stock',
    sources: ['Registre ; Été &amp; co ; Stock'],
    dates: ['2025-01-15', '2023-06-01'],
  };
  expect(await factsOf([cover, a, b, a])).toEqual(all);
  // By lots, as an atlas.
  expect(await factsOf([await joinPdfs([cover, a], TITLE), await joinPdfs([cover, b], TITLE)])).toEqual(all);
  expect(await factsOf([cover, cover])).toEqual({ info: undefined, sources: [], dates: [] });
});

test('refuses files of different kinds', async () => {
  const good = await partOf(['a']);
  const printer = await sheetPdf();
  for (const other of [
    await printer.save(),
    await partOf(['b'], { tagged: false }),
    await partOf(['b'], { xmp: xmpOf('<pdfaid:part>2</pdfaid:part>') }),
    await partOf(['b'], { xmp: null }),
    await partOf(['b'], { profile: 'another' }),
    await partOf(['b'], { language: 'en' }),
  ]) {
    await expect(joinPdfs([good, other], TITLE)).rejects.toThrow('different kinds');
    await expect(joinPdfs([other, good], TITLE)).rejects.toThrow('different kinds');
  }
});

test('joins the meanings of the tags, and refuses two for one tag', async () => {
  const good = await partOf(['a'], { roles: { Strong: 'Span' } });
  const pdf = await joined([good, await partOf(['b'], { roles: { Strong: 'Span', Em: 'Span' } })]);
  expect(String(rootOf(pdf).get(name('RoleMap')))).toBe('<<\n/Strong /Span\n/Em /Span\n>>');
  const other = await partOf(['b'], { roles: { Strong: 'P' } });
  await expect(joinPdfs([good, other], TITLE)).rejects.toThrow('Strong has two meanings');
});

// As Chromium writes a table: a cell names its headers, and the same names come back in every file.
const withTable = (text: string) =>
  partOf([text], {
    change: (pdf, context) => {
      const top = rootOf(pdf).lookup(name('K'), PDFDict);
      const add = (type: string, words: string, more: object) => {
        const tag = context.obj({
          Type: 'StructElem',
          S: type,
          P: rootOf(pdf).get(name('K')) as PDFRef,
          ...more,
        });
        tag.set(name('Alt'), PDFHexString.fromText(words));
        return context.register(tag);
      };
      const id = (of: string) => PDFString.of(of);
      const [column, row] = [
        add('TH', `column of ${text}`, { ID: id('node13') }),
        add('TH', `row of ${text}`, { ID: id('node17') }),
      ];
      const headers = { O: 'Table', Headers: [id('node13'), id('node17')] };
      const cell = add('TD', `cell of ${text}`, { A: [headers, { O: 'Table', RowSpan: 1 }] });
      top.set(name('K'), context.obj([top.get(name('K')) as PDFRef, column, row, cell]));
      const names = context.obj({ Names: [id('node13'), column, id('node17'), row] });
      rootOf(pdf).set(name('IDTree'), context.obj({ Kids: [context.register(names)] }));
    },
  });
/** The words of each cell, with those of the headers that its names lead to. */
function headersOf(pdf: PDFDocument): string[][] {
  const bytes = (value: unknown) => Buffer.from((value as PDFHexString).asBytes()).toString('latin1');
  const words = (tag: PDFDict) => tag.lookup(name('Alt'), PDFHexString).decodeText();
  const names = rootOf(pdf).lookup(name('IDTree'), PDFDict).lookup(name('Names'), PDFArray);
  const keys = names.asArray().flatMap((key, i) => (i % 2 === 0 ? [bytes(key)] : []));
  // Readers look for a name by halves.
  expect(keys).toEqual([...new Set(keys)].sort());
  const tags = rootOf(pdf).lookup(name('K'), PDFDict).lookup(name('K'), PDFArray);
  return tags.asArray().flatMap((_, i) => {
    const cell = tags.lookup(i, PDFDict);
    if (cell.get(name('S')) !== name('TD')) return [];
    const headers = cell.lookup(name('A'), PDFArray).lookup(0, PDFDict).lookup(name('Headers'), PDFArray);
    const found = headers.asArray().map((header) => {
      const tag = names.lookup(2 * keys.indexOf(bytes(header)) + 1, PDFDict);
      expect(bytes(tag.get(name('ID')))).toBe(bytes(header));
      return words(tag);
    });
    return [[words(cell), ...found]];
  });
}
const cellOf = (text: string) => [`cell of ${text}`, `column of ${text}`, `row of ${text}`];

test('the same names in two files: each cell keeps its own headers', async () => {
  const parts = [await withTable('a'), await partOf(['b']), await withTable('c')];
  expect(headersOf(await joined(parts))).toEqual(['a', 'c'].map(cellOf));
  expect(headersOf(await joined(parts.slice(1)))).toEqual([cellOf('c')]);
  // Files joined before, and more than ten.
  const lot = await joinPdfs(parts, TITLE);
  const lots = [lot, ...Array(11).fill(parts[0]), lot];
  const letters = ['a', 'c', ...Array(11).fill('a'), 'a', 'c'];
  expect(headersOf(await joined(lots))).toEqual(letters.map(cellOf));
});

test('refuses what it would lose', async () => {
  const good = await partOf(['a']);
  const names = await partOf(['b'], {
    change: ({ catalog }, context) => catalog.set(name('Names'), context.obj({})),
  });
  await expect(joinPdfs([good, names], TITLE)).rejects.toThrow('Names');
  const classes = await partOf(['b'], {
    change: (pdf, context) => rootOf(pdf).set(name('ClassMap'), context.obj({})),
  });
  await expect(joinPdfs([good, classes], TITLE)).rejects.toThrow('ClassMap');
  const top = await partOf(['b'], {
    change: (pdf) => rootOf(pdf).lookup(name('K'), PDFDict).set(name('S'), name('Part')),
  });
  await expect(joinPdfs([good, top], TITLE)).rejects.toThrow('one document');
  const untitled = await partOf(['b'], { xmp: xmpOf(ACCESSIBLE, '') });
  await expect(joinPdfs([untitled], TITLE)).rejects.toThrow('no title');
});

test('keeps the bookmarks, and makes one for a file that has none', async () => {
  const parts = [
    await partOf(['a', 'b'], { bookmarks: true }),
    await partOf(['c', 'd']),
    await partOf(['e']),
  ];
  const { outline } = await readPdf(await joinPdfs(parts, TITLE));
  expect(outline).toEqual([
    ['Mark a', 0],
    ['Mark b', 1],
    ['Part c', 2],
    ['Part e', 4],
  ]);
  const outlines = (await joined(parts)).catalog.lookup(name('Outlines'), PDFDict);
  expect(String(outlines.get(name('Count')))).toBe('4');
  const last = outlines.lookup(name('Last'), PDFDict);
  expect(last.get(name('Parent'))).toBe((await joined(parts)).catalog.get(name('Outlines')));
  const reversed = await readPdf(await joinPdfs(parts.toReversed(), TITLE));
  expect(reversed.outline.map(([title]) => title)).toEqual(['Part e', 'Part c', 'Mark a', 'Mark b']);
});

test('files without tags, for a printer: the cuts stay, a layer that is hidden stays so', async () => {
  const sheet = async (layered: boolean) => {
    const pdf = await sheetPdf();
    pdf.getPage(0).setBleedBox(20, 20, 560, 807);
    pdf.getPage(0).setTrimBox(30, 30, 540, 787);
    if (!layered) return pdf.save();
    const { catalog, context } = pdf;
    const [shown, hidden] = ['Shown', 'Hidden'].map((title) => {
      const layer = context.obj({ Type: 'OCG' });
      layer.set(name('Name'), PDFHexString.fromText(title));
      return context.register(layer);
    }) as [PDFRef, PDFRef];
    const settings = { Order: [shown, hidden], OFF: [hidden] };
    catalog.set(name('OCProperties'), context.obj({ OCGs: [shown, hidden], D: settings }));
    return pdf.save();
  };
  const parts = [await sheet(false), await sheet(true), await sheet(true)];
  const bytes = await joinPdfs(parts, TITLE);
  const pdf = await load(bytes);
  expect(pdf.catalog.has(name('StructTreeRoot'))).toBe(false);
  expect(pdf.getPages().map((page) => [page.getMediaBox(), page.getBleedBox(), page.getTrimBox()])).toEqual(
    parts.map(() => [
      { x: 0, y: 0, width: 600, height: 847 },
      { x: 20, y: 20, width: 560, height: 807 },
      { x: 30, y: 30, width: 540, height: 787 },
    ]),
  );
  const { layers } = await readPdf(bytes);
  const states = [...layers].map(([, { name, visible }]) => [name, visible]);
  expect(states).toEqual([
    ['Shown', true],
    ['Hidden', false],
    ['Shown', true],
    ['Hidden', false],
  ]);
  const off = await PDFDocument.load(parts[2] as Uint8Array, { updateMetadata: false });
  off.catalog
    .lookup(name('OCProperties'), PDFDict)
    .lookup(name('D'), PDFDict)
    .set(name('BaseState'), name('OFF'));
  await expect(joinPdfs([parts[1] as Uint8Array, await off.save()], TITLE)).rejects.toThrow('same state');
});

test('the same files give the same bytes, and those that they share are written once', async () => {
  const parts = [await partOf(['a']), await partOf(['b'])];
  const font = async (text: string) =>
    partOf([text], {
      change: (pdf, context) =>
        pdf.getPage(0).node.setXObject(name('Shared'), context.register(context.stream('shared', { N: 1 }))),
    });
  parts.push(await font('c'), await font('d'), await font('e'));
  const bytes = await joinPdfs(parts, TITLE);
  expect(Buffer.from(await joinPdfs(parts, TITLE)).equals(bytes)).toBe(true);
  const streams = (await load(bytes)).context
    .enumerateIndirectObjects()
    .flatMap(([, object]) =>
      object instanceof PDFRawStream ? [Buffer.from(object.contents).toString('latin1')] : [],
    );
  expect(new Set(streams).size).toBe(streams.length);
  expect(streams).toContain('shared');
});
