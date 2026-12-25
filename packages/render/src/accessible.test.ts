import { createHash } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import thisProcess from 'node:process';
import type { Worker } from 'node:worker_threads';
import type { ComputedBlock } from '@mapstudio/core';
import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  type PDFRawStream,
  type PDFRef,
} from 'pdf-lib';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { accessible, makeAccessible, markArtifacts } from './accessible.ts';
import { failure } from './failure.ts';
import { blockOf, documentOf, documentOfPages, lineOf, paragraphOf, textOf } from './testing/documents.ts';

const name = PDFName.of;
// As Chromium writes them: a tag holds others, or the number of a piece of the page.
// `page`: the number of the page of its pieces and of those of its children, from 0.
type Tag = { type: string; alt?: string; actual?: string; kids: (Tag | number)[]; page?: number };
const tag = (type: string, ...kids: Tag['kids']): Tag => ({ type, kids });
const text = (type: string, id: number) => tag(type, tag('NonStruct', id));
const figure = (alt: string, id: number): Tag => ({ type: 'Figure', alt, kids: [id] });

const onPage = (page: number, ...kids: Tag[]): Tag => ({ ...tag('NonStruct', ...kids), page });

const PAGE = `q
0 0 795 1123 re
f
/NonStruct <</MCID 0 >>BDC
BT
/F4 32 Tf
<0037> Tj
ET
Q
EMC
`;
const idsIn = ({ kids }: Tag): number[] =>
  kids.flatMap((kid) => (typeof kid === 'number' ? [kid] : idsIn(kid)));
const contentFor = (tags: Tag[], page = 0) =>
  `${PAGE}${tags
    .filter((tag) => (tag.page ?? page) === page)
    .flatMap(idsIn)
    .filter((id) => id > 0)
    .map((id) => `/P <</MCID ${id}>>BDC (a) Tj EMC\n`)
    .join('')}`;
type Printed = {
  // The same on all the pages, or that of each.
  content?: string | string[];
  tags?: Tag[] | null;
  forms?: Record<string, { content: string; forms?: Printed['forms'] }>;
  pages?: number;
  change?: (pdf: PDFDocument) => void;
};
function resourcesOf(context: PDFContext, forms: Printed['forms'] = {}): PDFDict {
  const drawn = Object.entries(forms).map(([key, form]) => {
    const dict = {
      ...{ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9], StructParents: 1 },
      Resources: resourcesOf(context, form.forms),
    };
    return [key, context.register(context.flateStream(form.content, dict))];
  });
  const image = context.register(context.stream('\0', { Type: 'XObject', Subtype: 'Image' }));
  return context.obj({ XObject: { ...Object.fromEntries(drawn), Picture: image } });
}
async function printed({
  tags = [text('H1', 0)],
  forms,
  pages = 1,
  // All the pieces that the tags name.
  content = Array.from({ length: pages }, (_page, i) => contentFor(tags ?? [], i)),
  change,
}: Printed = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { context } = pdf;
  for (let i = 0; i < pages; i++) {
    const { node } = pdf.addPage([596, 842]);
    const source = typeof content === 'string' ? content : (content[i] ?? '');
    node.set(name('Contents'), context.register(context.flateStream(source)));
    node.set(name('Resources'), resourcesOf(context, forms));
  }
  const write = ({ type, alt, kids, page }: Tag, parent: PDFRef): PDFRef => {
    const ref = context.nextRef();
    const node = context.obj({ Type: 'StructElem', S: type, P: parent });
    if (alt !== undefined) node.set(name('Alt'), PDFHexString.fromText(alt));
    if (page !== undefined) node.set(name('Pg'), pdf.getPage(page).ref);
    const written = kids.map((kid) => (typeof kid === 'number' ? context.obj(kid) : write(kid, ref)));
    // One child is not in a list.
    node.set(name('K'), written.length === 1 ? (written[0] as PDFRef) : context.obj(written));
    context.assign(ref, node);
    return ref;
  };
  if (tags) {
    const root = context.nextRef();
    context.assign(root, context.obj({ Type: 'StructTreeRoot', K: write(tag('Document', ...tags), root) }));
    pdf.catalog.set(name('StructTreeRoot'), root);
    pdf.catalog.set(name('MarkInfo'), context.obj({ Marked: true }));
  }
  change?.(pdf);
  return pdf.save();
}
const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false });
const process = async (options?: Printed, document = documentOf()) =>
  load(await makeAccessible(await printed(options), document));

const contentOf = (stream: unknown) =>
  Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString('latin1');
const pageOf = (pdf: PDFDocument, page = 0) => contentOf(pdf.getPage(page).node.Contents());
function formOf(pdf: PDFDocument, ...path: string[]): PDFRawStream {
  let holder = pdf.getPage(0).node as PDFDict;
  let form: PDFRawStream | undefined;
  for (const key of path) {
    const resources = holder.lookup(name('Resources'), PDFDict);
    form = resources.lookup(name('XObject'), PDFDict).lookup(name(key)) as PDFRawStream;
    holder = form.dict;
  }
  return form as PDFRawStream;
}
// The tags again, as they were given.
function tagsOf(pdf: PDFDocument): Tag[] {
  const read = (node: PDFDict, parent: unknown): Tag => {
    expect(node.get(name('P'))).toBe(parent);
    const kids = node.get(name('K'));
    const list = kids instanceof PDFArray ? kids.asArray() : [kids];
    const alt = node.lookupMaybe(name('Alt'), PDFHexString);
    const actual = node.lookupMaybe(name('ActualText'), PDFHexString);
    const self = [...pdf.context.enumerateIndirectObjects()].find(([, object]) => object === node)?.[0];
    return {
      type: node.lookup(name('S'), PDFName).decodeText(),
      ...(alt && { alt: alt.decodeText() }),
      ...(actual && { actual: actual.decodeText() }),
      kids: list.map((kid) => {
        const child = pdf.context.lookup(kid);
        return child instanceof PDFDict ? read(child, self) : Number(String(child));
      }),
    };
  };
  const root = pdf.catalog.get(name('StructTreeRoot'));
  const top = pdf.catalog.lookup(name('StructTreeRoot'), PDFDict).lookup(name('K'), PDFDict);
  return read(top, root).kids as Tag[];
}

const none = () => false;
const marked = (source: string) => markArtifacts(source, none).content;
const artifact = (source: string) => `/Artifact BMC\n${source}\nEMC\n`;

test.each([
  ['a path, from its first point', 'q 1 0 0 rg |0 0 m 9 9 l h f*| Q'],
  ['a rectangle', '/G3 gs |0 0 795 1123 re\nf|\nQ'],
  ['a path that also clips', '0 0 9 9 re W n |0 0 9 9 re W* f|'],
  ['a text, inside its object', 'BT /F4 32 Tf |<0037> Tj| 2 0 Td |[(a) -3 (b)] TJ| ET'],
  ['a text on a new line', `BT |(a) '| |1 2 (b) "| ET`],
  ['a gradient', 'q |/P1 sh| Q'],
  ['a picture', 'q |/Picture Do| Q'],
  ['each stroke', '|0 0 m 1 1 l S| |0 0 m 1 1 l s| |0 0 m 1 1 l B| |0 0 m 1 1 l b*|'],
  ['what follows a tag', '/P <</MCID 0>>BDC 0 0 9 9 re f EMC |0 0 9 9 re f|'],
  ['a text in a mark that is not a tag', '/Span<</ActualText <FEFF2019> >> BDC |<00A9> Tj| EMC'],
  ['a mark whose text looks like a tag', '/Span<</ActualText (/MCID 1)>> BDC |<00A9> Tj| EMC'],
  ['nothing of a string', '|(EMC \\) (/P <</MCID 0>> BDC) BI \\\\) Tj|'],
  ['nothing of a comment', '% BI ( /P <</MCID 0>> BDC\n|0 0 9 9 re % EMC\rf|'],
  ['any byte', '|(\x80\xff\0EMC) Tj|\0'],
])('makes an artifact of %s', (_label, source) => {
  let open = false;
  const expected = source.replace(/\|/g, () => {
    open = !open;
    return open ? '/Artifact BMC\n' : '\nEMC\n';
  });
  expect(marked(source.replaceAll('|', ''))).toBe(expected);
});
test.each([
  ['what is tagged', '/P <</MCID 0 >>BDC q 0 0 9 9 re f BT (a) Tj ET Q EMC'],
  ['a mark inside a tag', '/P <</MCID 0 >>BDC /Span<</ActualText <FEFF2019> >> BDC (a) Tj EMC (b) Tj EMC'],
  ['an artifact', '/Artifact <</Type /Layout>> BDC 0 0 9 9 re f EMC'],
  ['a clip, which paints nothing', 'q 0 0 9 9 re W* n Q'],
  ['nothing', ''],
])('leaves %s', (_label, source) => {
  expect(marked(source)).toBe(source);
});
test('tells whether a drawing holds tags, itself or in what it draws', () => {
  expect(markArtifacts('0 0 9 9 re f', none).tagged).toBe(false);
  expect(markArtifacts('/P <</MCID 0>>BDC EMC', none).tagged).toBe(true);
  // The tags are inside: an artifact around them would hide them.
  expect(markArtifacts('/X7 Do /X8 Do', (key) => key === 'X8')).toMatchObject({
    content: `${artifact('/X7 Do')} /X8 Do`,
    tagged: true,
  });
});
test.each([
  ['a picture written inside the page', 'q BI /W 1 /H 1 ID \0 EI Q', 'picture'],
  ['a tag without an end', '/P <</MCID 0>>BDC 0 0 9 9 re f', 'left open'],
  ['an end without a tag', 'EMC', 'never opened'],
  ['a tag in the middle of a path', '0 0 9 9 re /P <</MCID 0>>BDC f EMC', 'inside a path'],
  ['a tag described elsewhere', '/P /MC0 BDC (a) Tj EMC', 'described elsewhere'],
  ['a string without an end', '(a (b) Tj', 'string'],
  ['a stray character', '0 0 9 9 re } f', 'unreadable'],
  ['two operators in one word', 'q 0 0 9 9 re fQ', 'unknown operator'],
  ['a drawing that was cut', 'q 0 0 9', 'end is missing'],
])('refuses %s', (_label, source, message) => {
  expect(() => marked(source)).toThrow(message);
});

test('marks the page, and keeps every byte of its content', async () => {
  const page = pageOf(await process());
  expect(page).toContain(artifact('0 0 795 1123 re\nf'));
  expect(page.replaceAll('/Artifact BMC\n', '').replace('f\nEMC\n', 'f')).toBe(PAGE);
});
test('marks what is drawn apart, and only the inside of what holds tags', async () => {
  const deep = '/P <</MCID 0>>BDC (a) Tj EMC 0 0 1 1 re f';
  const forms = {
    Decor: { content: '0 0 2 2 re f' },
    Half: { content: '/Decor Do /Deep Do', forms: { Decor: { content: 'n' }, Deep: { content: deep } } },
  };
  const pdf = await process({ content: `${PAGE}/Decor Do /Half Do /Picture Do`, forms });
  expect(pageOf(pdf)).toContain(`${artifact('/Decor Do')} /Half Do ${artifact('/Picture Do')}`);
  expect(contentOf(formOf(pdf, 'Decor'))).toBe('0 0 2 2 re f');
  expect(contentOf(formOf(pdf, 'Half'))).toBe(`${artifact('/Decor Do')} /Deep Do`);
  expect(contentOf(formOf(pdf, 'Half', 'Deep'))).toBe(
    `/P <</MCID 0>>BDC (a) Tj EMC ${artifact('0 0 1 1 re f')}`,
  );
  expect(formOf(pdf, 'Half').dict.get(name('StructParents'))?.toString()).toBe('1');
});

const xmpOf = (pdf: PDFDocument) => contentOf(pdf.catalog.lookup(name('Metadata')));
test('describes the file twice, with the same words', async () => {
  const document = documentOf([], { title: 'Été <1> & co' });
  const pdf = await process({}, document);
  const xmp = Buffer.from(xmpOf(pdf), 'latin1').toString('utf8');
  for (const part of [
    '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Été &lt;1&gt; &amp; co</rdf:li></rdf:Alt></dc:title>',
    '<dc:creator><rdf:Seq><rdf:li>Zoé (Exemple) &lt;équipe&gt;</rdf:li></rdf:Seq></dc:creator>',
    '<dc:language><rdf:Bag><rdf:li>fr</rdf:li></rdf:Bag></dc:language>',
    '<xmp:CreateDate>2025-01-15T10:20:30Z</xmp:CreateDate>',
    '<xmp:ModifyDate>2025-01-15T10:20:30Z</xmp:ModifyDate>',
    '<xmpMM:VersionID>7</xmpMM:VersionID>',
    '<pdfuaid:part>1</pdfuaid:part>',
    '<pdfaid:part>2</pdfaid:part>',
    '<pdfaid:conformance>U</pdfaid:conformance>',
    '<pdfaSchema:namespaceURI>http://www.aiim.org/pdfua/ns/id/</pdfaSchema:namespaceURI>',
  ])
    expect(xmp).toContain(part);
  // Read by programs that know nothing of PDF.
  expect((pdf.catalog.lookup(name('Metadata')) as PDFRawStream).dict.has(name('Filter'))).toBe(false);
  expect([pdf.getTitle(), pdf.getAuthor()]).toEqual([document.title, document.metadata.author]);
  expect(pdf.getCreationDate()?.toISOString()).toBe(document.metadata.date);
});
test('says nothing of an author without a name', async () => {
  const { metadata } = documentOf();
  const xmp = xmpOf(await process({}, documentOf([], { metadata: { ...metadata, author: '' } })));
  expect(xmp).toContain('dc:title');
  expect(xmp).not.toContain('dc:creator');
});
const archived = async (facts: object = {}) => {
  const document = documentOf();
  // Not parsed: the schema refuses the characters that some of them have.
  const told = { ...document, metadata: { ...document.metadata, ...facts } };
  const file = await makeAccessible(await printed(), told);
  const xmp = Buffer.from(xmpOf(await load(file)), 'latin1').toString('utf8');
  // As another program reads both.
  const task = getDocument({ data: file.slice(), verbosity: VerbosityLevel.ERRORS });
  const { info, metadata } = await (await task.promise).getMetadata();
  await task.destroy();
  return {
    file,
    xmp,
    custom: Object.fromEntries((info as { Custom: Map<string, string> }).Custom),
    metadata,
  };
};
test('an archive tells its sources and the date of its data, apart from that of the export', async () => {
  const facts = { sources: ['Registre', 'Enquête'], dataDate: '2024-01-15T00:00:00.000Z' };
  const { file, xmp, custom } = await archived(facts);
  expect(xmp).toContain('<dc:source>Registre ; Enquête</dc:source>');
  expect(xmp).toContain('<dc:date><rdf:Seq><rdf:li>2024-01-15T00:00:00Z</rdf:li></rdf:Seq></dc:date>');
  expect(xmp).toContain('<xmp:CreateDate>2025-01-15T10:20:30Z</xmp:CreateDate>');
  expect(custom).toEqual({ Revision: '7', Sources: 'Registre ; Enquête' });
  const again = await archived(facts);
  expect(Buffer.from(again.file).equals(file)).toBe(true);
  // Not the same file: not the same identifier.
  const idOf = async (bytes: Uint8Array) => String((await load(bytes)).context.trailerInfo.ID);
  expect(await idOf(file)).not.toBe(await idOf((await archived()).file));
});
test('an archive without a source says none', async () => {
  const { xmp, custom, metadata } = await archived();
  expect(xmp).not.toMatch(/dc:(source|date)/);
  expect(custom).toEqual({ Revision: '7' });
  expect(metadata.get('dc:title')).toBe(documentOf().title);
});
test('any source leaves the description readable', async () => {
  const { xmp, metadata } = await archived({ sources: ['<b>&"\u0001\ud800'], dataDate: null });
  expect(xmp).toContain('<dc:source>&lt;b&gt;&amp;"\ufffd</dc:source>');
  expect(metadata.get('dc:source')).toBe('<b>&"\ufffd');
});
test('gives the language, the title to show and the types of tags that readers do not know', async () => {
  const { catalog } = await process();
  expect(catalog.lookup(name('Lang'), PDFHexString).decodeText()).toBe('fr');
  const shown = catalog.lookup(name('ViewerPreferences'), PDFDict).get(name('DisplayDocTitle'));
  expect(shown?.toString()).toBe('true');
  const roles = catalog.lookup(name('StructTreeRoot'), PDFDict).lookup(name('RoleMap'), PDFDict);
  expect(roles.toString().replace(/\s+/g, ' ')).toBe('<< /Strong /Span /Em /Span >>');
});
test('says what its colours are, with the profile that was chosen', async () => {
  const { catalog } = await process();
  const intents = catalog.lookup(name('OutputIntents'), PDFArray);
  expect(intents.size()).toBe(1);
  const intent = intents.lookup(0, PDFDict);
  expect(intent.get(name('S'))).toBe(name('GTS_PDFA1'));
  const stream = intent.lookup(name('DestOutputProfile')) as PDFRawStream;
  const profile = Buffer.from(decodePDFRawStream(stream).decode());
  // The validator does not compare the two: three inks, for a profile of RGB screens.
  expect(stream.dict.get(name('N'))?.toString()).toBe('3');
  expect(profile.toString('latin1', 12, 20)).toBe('mntrRGB ');
  expect(createHash('sha256').update(profile).digest('hex')).toBe(
    'af4efe28f6d311799865f325ba39184a2e978b113ca74124d60af7de22b105f4',
  );
  const notice = readFileSync(new URL('../assets/sRGB-v2-magic.LICENSE.txt', import.meta.url), 'utf8');
  expect(notice).toContain('CC0 1.0 Universal');
});

test('puts all the lines of a list item in one body', async () => {
  const lines = [tag('NonStruct', 2), tag('Strong', tag('NonStruct', 3))];
  const pdf = await process({
    tags: [
      text('H1', 0),
      tag('L', text('LI', 1), tag('LI', tag('Lbl', 4), ...lines), tag('LI', tag('LBody', 5))),
    ],
  });
  expect(tagsOf(pdf)).toEqual([
    text('H1', 0),
    tag(
      'L',
      tag('LI', text('LBody', 1)),
      tag('LI', tag('Lbl', 4), tag('LBody', ...lines)),
      tag('LI', tag('LBody', 5)),
    ),
  ]);
});
test('refuses an item that holds both lines and words of its own', async () => {
  const tags = [tag('L', tag('LI', 1, text('P', 2)))];
  await expect(process({ tags })).rejects.toThrow('list item');
});
test.each([
  ['keeps titles that start with the first level', ['H1', 'H2', 'H1', 'H2'], ['H1', 'H2', 'H1', 'H2']],
  ['starts with the first level', ['P', 'H2', 'H2'], ['P', 'H1', 'H1']],
  ['only raises the titles before the main one', ['H2', 'H2', 'H1', 'H2'], ['H1', 'H1', 'H1', 'H2']],
])('%s', async (_label, before, after) => {
  const pdf = await process({ tags: before.map((type, id) => tag('NonStruct', text(type, id))) });
  expect(tagsOf(pdf)).toEqual(after.map((type, id) => tag('NonStruct', text(type, id))));
});

const map = (id: string, alt: string | null): ComputedBlock =>
  blockOf({ kind: 'map', files: { pdf: null, svg: null }, background: '#ffffff' }, { id, alt });
const words = blockOf(textOf(paragraphOf()), { id: 'words', alt: 'Not said by the page' });
test('accepts the figures of the document, whatever their spaces', async () => {
  const blocks = [
    map('first', 'Carte :\n «\u00a0nord\u00a0» '),
    map('decor', null),
    words,
    map('last', 'Fin'),
  ];
  const tags = [
    ...[text('H1', 0), figure('Carte : «\u00a0nord\u00a0»', 1), text('P', 3)],
    tag('NonStruct', figure('Fin', 2)),
  ];
  expect(tagsOf(await process({ tags }, documentOf(blocks)))).toEqual(tags);
});
test.each([
  ['lost', [], 'Block first'],
  ['without its words', [tag('Figure', 1), figure('Fin', 2)], 'Block first'],
  ['with other words', [figure('Carte', 1), figure('image', 2)], 'Block last'],
  ['in another order', [figure('Fin', 2), figure('Carte', 1)], 'Block first'],
  ['too many', [figure('Carte', 1), figure('Fin', 2), figure('Fin', 3)], 'unexpected figure'],
])('refuses a figure %s', async (_label, tags, message) => {
  const document = documentOf([map('first', 'Carte'), map('last', 'Fin')]);
  await expect(process({ tags: [text('H1', 0), ...tags] }, document)).rejects.toThrow(message);
});

const paragraph = (tag: 'h1' | 'h2' | 'p' | 'li', ...lines: string[][]) =>
  paragraphOf({ tag, lines: lines.map((runs) => lineOf({ runs: runs.map((text) => ({ text })) })) });
const caption = (...paragraphs: ReturnType<typeof paragraphOf>[]): ComputedBlock['content'] => ({
  kind: 'drawing',
  caption: paragraphs,
  drawing: { tag: 'svg', attributes: {}, children: [] },
  drawingRect: { x: 0, y: 0, width: 9, height: 9 },
});
test.each([
  ['a paragraph', blockOf(textOf(paragraph('h1', ['Titre']), paragraph('p', ['Perdu'])))],
  ['the words under a drawing', blockOf(caption(paragraph('p', ['Un']), paragraph('p', ['Deux'])))],
  ['the point of a list', blockOf(textOf(paragraph('li', ['•'], ['Un']), paragraph('li', ['•'], ['Deux'])))],
])('refuses a page that lost %s', async (_label, block) => {
  await expect(process({}, documentOf([block]))).rejects.toThrow('1 of the 2 texts');
});
test('asks for the tag of a text made of spaces, as Chromium makes one, not of an empty one', async () => {
  const blank = [paragraph('p'), paragraph('p', ['\n']), paragraph('h2', ['\u00a0 '])];
  const document = documentOf([blockOf(textOf(paragraph('h1', ['Titre']), ...blank))]);
  const tags = [text('H1', 0), text('H2', 1)];
  expect(tagsOf(await process({ tags }, document))).toEqual(tags);
  // Otherwise the tag of the spaces could stand for that of lost words.
  await expect(process({}, document)).rejects.toThrow('1 of the 2 texts');
});
test('refuses a tag whose words are not on the page', async () => {
  const tags = [text('H1', 0), text('P', 1)];
  await expect(process({ tags, content: PAGE })).rejects.toThrow('A tag without its content');
});
const drawingsOf = (pdf: PDFDocument) =>
  pdf.getPage(0).node.lookup(name('Resources'), PDFDict).lookup(name('XObject'), PDFDict);
test('finds the words of a tag in what is drawn apart', async () => {
  // A piece of a drawing is named with it. The page has a piece of the same number.
  const change = (pdf: PDFDocument) => {
    for (const [, object] of pdf.context.enumerateIndirectObjects())
      if (object instanceof PDFDict && object.get(name('K'))?.toString() === '5')
        object.set(
          name('K'),
          pdf.context.obj({ Type: 'MCR', MCID: 5, Stm: drawingsOf(pdf).get(name('Half')) as PDFRef }),
        );
  };
  const tags = [text('H1', 0), text('P', 5)];
  const forms = { Half: { content: '/P <</MCID 5>>BDC (a) Tj EMC' } };
  await expect(process({ tags, forms, change, content: `${PAGE}/Half Do` })).resolves.toBeDefined();
  const lost = { Half: { content: '/P <</MCID 6>>BDC (a) Tj EMC' } };
  await expect(process({ tags, forms: lost, change, content: `${PAGE}/Half Do` })).rejects.toThrow(
    'A tag without its content',
  );
});

const cutLines = [['cette aug', '-'], ['mentation ', 'forte', ' et rendez-'], ['vous, ', '-'], ['5']];
const leaves = (from: number, count: number) =>
  Array.from({ length: count }, (_leaf, i) => tag('NonStruct', from + i));
const softened = ({ kids }: Tag): Tag => ({ type: 'Span', actual: '\u00ad', kids });
test('says that a word cut at the end of a line is one word', async () => {
  const document = documentOf([
    blockOf(textOf(paragraph('h1', ['Titre']), paragraph('p'), paragraph('p', ...cutLines))),
    blockOf(caption(paragraph('li', ['•'], ['au', '-'], ['tre'])), { id: 'two' }),
  ]);
  const [words, item] = [leaves(1, 8), leaves(9, 4)];
  const pdf = await process(
    { tags: [text('H1', 0), tag('P', ...words), tag('L', tag('LI', ...item))] },
    document,
  );
  expect(tagsOf(pdf)).toEqual([
    text('H1', 0),
    tag('P', ...words.map((leaf, i) => (i === 1 ? softened(leaf) : leaf))),
    tag('L', tag('LI', tag('LBody', ...item.map((leaf, i) => (i === 2 ? softened(leaf) : leaf))))),
  ]);
});
test('does not ask for the piece of a line break, and still finds the words that are cut', async () => {
  const lines = [['Une au', '-'], ['tre', '\n'], ['\n'], ['fin']];
  const document = documentOf([blockOf(textOf(paragraph('h1', ['Titre']), paragraph('p', ...lines)))]);
  const words = leaves(1, 4);
  const pdf = await process({ tags: [text('H1', 0), tag('P', ...words)] }, document);
  expect(tagsOf(pdf)[1]).toEqual(tag('P', ...words.map((leaf, i) => (i === 1 ? softened(leaf) : leaf))));
});
test('does not ask for the piece of a space at the end of a line, in a style of its own', async () => {
  const lines = [['Un ', 'deux', ' '], ['trois']];
  const document = documentOf([blockOf(textOf(paragraph('h1', ['Titre']), paragraph('p', ...lines)))]);
  const tags = [text('H1', 0), tag('P', ...leaves(1, 3))];
  expect(tagsOf(await process({ tags }, document))).toEqual(tags);
});
test('refuses a text that lost some of its pieces', async () => {
  const lines = [paragraph('h1', ['Titre']), paragraph('p', ...cutLines)];
  const tags = [text('H1', 0), tag('P', ...leaves(1, 7))];
  await expect(process({ tags }, documentOf([blockOf(textOf(...lines))]))).rejects.toThrow(
    'only has 7 of its 8 pieces',
  );
});
test.each([
  ['the pieces of a paragraph', [tag('P', ...leaves(1, 9))]],
  ['the paragraphs', [tag('P', ...leaves(1, 8)), text('P', 9)]],
  ['the types', [tag('H2', ...leaves(1, 8))]],
])('leaves the cut words when %s do not match', async (_label, rest) => {
  const tags = [text('H1', 0), ...rest];
  const lines = [paragraph('h1', ['Titre']), paragraph('p', ...cutLines)];
  const pdf = await process({ tags }, documentOf([blockOf(textOf(...lines))]));
  expect(tagsOf(pdf)).toEqual(tags);
});
test('reads each drawing once, however many times it is drawn', { timeout: 2000 }, async () => {
  const change = (pdf: PDFDocument) => {
    let next = drawingsOf(pdf).get(name('Decor')) as PDFRef;
    for (let i = 0; i < 21; i++) {
      const dict = { Type: 'XObject', Subtype: 'Form', Resources: { XObject: { Next: next } } };
      next = pdf.context.register(pdf.context.flateStream('/Next Do /Next Do', dict));
    }
    drawingsOf(pdf).set(name('Decor'), next);
  };
  const forms = { Decor: { content: '0 0 2 2 re f' } };
  await process({ content: `${PAGE}/Decor Do`, forms, change });
});

// Two pages, each with a title and a paragraph. Chromium counts the pieces of each page from 0.
const written = (title: 'h1' | 'h2') => blockOf(textOf(paragraph(title, ['Titre']), paragraph('p', ['Un'])));
const twoPages = documentOfPages([written('h1')], [written('h2')]);
const twoSheets = [onPage(0, text('H1', 0), text('P', 1)), onPage(1, text('H2', 0), text('P', 1))];
const two = (options: Printed = {}, document = twoPages) =>
  process({ pages: 2, tags: twoSheets, ...options }, document);
test('describes several pages, one after the other', async () => {
  const pdf = await two();
  expect(tagsOf(pdf)).toEqual(twoSheets.map(({ page, ...sheet }) => sheet));
  for (const page of [0, 1]) expect(pageOf(pdf, page)).toContain(artifact('0 0 795 1123 re\nf'));
});
test('raises the titles before the main one, whatever their page', async () => {
  const sheets = (...[first, second, third]: string[]) => [
    onPage(0, text(first as string, 0)),
    onPage(1, text(second as string, 0), text(third as string, 1)),
  ];
  const pdf = await two({ tags: sheets('H2', 'H1', 'H2') }, documentOfPages([], []));
  expect(tagsOf(pdf)).toEqual(sheets('H1', 'H1', 'H2').map(({ page, ...sheet }) => sheet));
});
test('marks and reads a drawing of two pages once', async () => {
  const change = (pdf: PDFDocument) =>
    pdf.getPage(1).node.set(name('Resources'), pdf.getPage(0).node.get(name('Resources')) as PDFRef);
  const forms = { Half: { content: '/P <</MCID 9>>BDC (a) Tj EMC 0 0 1 1 re f' } };
  const content = [0, 1].map((page) => `${contentFor(twoSheets, page)}/Half Do`);
  const pdf = await two({ content, forms, change });
  expect(contentOf(formOf(pdf, 'Half'))).toBe(`/P <</MCID 9>>BDC (a) Tj EMC ${artifact('0 0 1 1 re f')}`);
});
test('says that a word cut at the end of a line is one word, on each page', async () => {
  const cut = blockOf(textOf(paragraph('p', ['au', '-'], ['tre'])));
  const tags = [0, 1].map((page) => onPage(page, tag('P', ...leaves(1, 3))));
  const pdf = await two({ tags }, documentOfPages([cut], [cut]));
  expect(tagsOf(pdf)).toEqual(
    [0, 1].map(() =>
      tag('NonStruct', tag('P', ...leaves(1, 3).map((leaf, i) => (i === 1 ? softened(leaf) : leaf)))),
    ),
  );
});
test.each<[string, Printed, string]>([
  [
    'whose text is only on the other page',
    { content: [`${PAGE}/P <</MCID 1>>BDC (a) Tj EMC`, PAGE] },
    'A tag without its content',
  ],
  [
    'with all its texts on one page',
    { tags: [onPage(0, text('H1', 0), text('P', 1), text('H2', 2), text('P', 3))] },
    'the tags of 0 of the 2 texts',
  ],
  [
    'with a text on two pages',
    {
      tags: [
        onPage(0, text('H1', 0)),
        tag('P', { ...tag('NonStruct', 1), page: 0 }, { ...tag('NonStruct', 1), page: 1 }),
        onPage(1, text('H2', 0)),
      ],
      content: [0, 1].map(() => `${PAGE}/P <</MCID 1>>BDC (a) Tj EMC`),
    },
    'A tag on several pages',
  ],
  ['whose pages are told in another order', { tags: twoSheets.toReversed() }, 'order of the pages'],
  [
    'with a tag that does not say its page',
    { tags: [tag('NonStruct', text('H1', 0))], content: PAGE },
    'A tag without its content',
  ],
  ['with a page too many', { pages: 3 }, '3 pages instead of 2'],
  ['with a page missing', { pages: 1, tags: twoSheets.slice(0, 1) }, '1 pages instead of 2'],
  [
    'with links on its second page',
    { change: (pdf) => pdf.getPage(1).node.set(name('Annots'), pdf.context.obj([{ Subtype: 'Link' }])) },
    'links',
  ],
])('refuses a file of two pages %s', async (_label, options, message) => {
  await expect(two(options)).rejects.toThrow(message);
});
test('refuses a figure on the wrong page', async () => {
  const sheets = (first: Tag[], second: Tag[]) => [
    onPage(0, text('H1', 0), ...first),
    onPage(1, text('H2', 0), ...second),
  ];
  const document = documentOfPages([map('first', 'Carte')], [map('last', 'Fin')]);
  const right = sheets([figure('Carte', 1)], [figure('Fin', 1)]);
  await expect(two({ tags: right }, document)).resolves.toBeDefined();
  const wrong = sheets([figure('Carte', 1), figure('Fin', 2)], []);
  await expect(two({ tags: wrong }, document)).rejects.toThrow('unexpected figure');
});

test.each<[string, Printed, string]>([
  ['without tags', { tags: null }, 'no tags'],
  ['of two pages', { pages: 2 }, '2 pages'],
  [
    'that is encrypted',
    {
      change: ({ context }) => {
        context.trailerInfo.Encrypt = context.register(context.obj({ Filter: 'Standard' }));
      },
    },
    'encrypted',
  ],
  [
    'with links',
    { change: (pdf) => pdf.getPage(0).node.set(name('Annots'), pdf.context.obj([{ Subtype: 'Link' }])) },
    'links',
  ],
  [
    'whose content is in pieces',
    {
      change: (pdf) => {
        const { node } = pdf.getPage(0);
        node.set(name('Contents'), pdf.context.obj([node.get(name('Contents')) as PDFRef]));
      },
    },
    'several pieces',
  ],
  [
    'with a drawing that draws itself',
    {
      content: `${PAGE}/Decor Do`,
      forms: { Decor: { content: '/Decor Do' } },
      change: (pdf) => {
        const itself = drawingsOf(pdf).get(name('Decor')) as PDFRef;
        formOf(pdf, 'Decor').dict.set(name('Resources'), pdf.context.obj({ XObject: { Decor: itself } }));
      },
    },
    'draws itself',
  ],
  ['with a picture inside its content', { content: `${PAGE}BI /W 1 /H 1 ID \0 EI` }, 'picture'],
])('refuses a file %s', async (_label, options, message) => {
  await expect(process(options)).rejects.toThrow(message);
});
test('gives the same bytes twice, with an identifier of its own', async () => {
  const [pdf, document] = [await printed(), documentOf()];
  const first = await makeAccessible(pdf, document);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(Buffer.from(await makeAccessible(pdf, document)).equals(first)).toBe(true);
  const idOf = async (bytes: Uint8Array) => String((await load(bytes)).context.trailerInfo.ID);
  expect(await idOf(first)).toMatch(/^\[ <([\da-f]{32})> <\1> \]$/);
  const other = await makeAccessible(pdf, documentOf([], { title: 'Autre' }));
  expect(await idOf(other)).not.toBe(await idOf(first));
});

const NEVER = new AbortController().signal;
// Of these bytes, before the page itself: none paints.
const heavy = (megabytes: number) => `${'0 0 m n\n'.repeat(megabytes * 131_072)}${PAGE}`;
const drawn = (id: string, bytes: number) => ({
  block: blockOf({ kind: 'map', files: { pdf: null, svg: id }, background: '#dfe7ec' }, { id }),
  file: { id, type: 'image/svg+xml' as const, base64: 'AAAA'.repeat(bytes / 3) },
});
test('stops its thread at the signal, and answers meanwhile', async () => {
  const content = await printed({ content: heavy(30) });
  const started = new Promise<Worker>((resolve) => thisProcess.once('worker', resolve));
  const stop = new AbortController();
  const late = failure(504, 'too long');
  setTimeout(() => stop.abort(late), 300);
  const start = performance.now();
  await expect(accessible(content, documentOf(), stop.signal)).rejects.toBe(late);
  expect(performance.now() - start).toBeLessThan(1000);
  expect((await started).threadId).toBe(-1);
  // Already stopped, it starts nothing.
  await expect(accessible(content, documentOf(), stop.signal)).rejects.toBe(late);
});
test('says so when its thread ends by itself', async () => {
  thisProcess.once('worker', (worker) => worker.terminate());
  await expect(accessible(await printed(), documentOf(), NEVER)).rejects.toThrow(
    'The thread of the accessible PDF stopped',
  );
});
test('leaves nothing on a signal that goes on', async () => {
  const { signal } = new AbortController();
  await accessible(await printed(), documentOf(), signal);
  await expect(accessible(await printed({ tags: null }), documentOf(), signal)).rejects.toThrow(
    'The page has no tags',
  );
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
});
test('gives the same file from its thread, which leaves the print as it was', async () => {
  const pdf = await printed();
  const before = pdf.slice();
  const file = await accessible(pdf, documentOf(), NEVER);
  expect(Buffer.from(file).equals(await makeAccessible(pdf, documentOf()))).toBe(true);
  expect(pdf).toEqual(before);
});
// Tens of megabytes to unpack, in a run that is slowed down by the measure of coverage.
const HEAVY_MS = 60_000;
test('refuses a page too heavy once unpacked, with its heaviest map', { timeout: HEAVY_MS }, async () => {
  const [light, most] = [drawn('1a', 30), drawn('4f', 300)];
  const document = documentOf([light.block, most.block], { files: [light.file, most.file] });
  const refused = { statusCode: 422, block: '4f' };
  const inPage = await printed({ content: heavy(40) });
  await expect(accessible(inPage, document, NEVER)).rejects.toMatchObject(refused);
});
test('refuses forms that are too heavy together, not each', { timeout: HEAVY_MS }, async () => {
  const forms = { One: { content: heavy(20) }, Two: { content: heavy(20) } };
  const inForms = await printed({ content: `${PAGE}/One Do\n/Two Do\n`, forms });
  await expect(accessible(inForms, documentOf(), NEVER)).rejects.toMatchObject({ statusCode: 422 });
});
test('refuses pages that are too heavy together, not each', { timeout: HEAVY_MS }, async () => {
  const content = [0, 1].map((page) => `${heavy(20)}${contentFor(twoSheets, page)}`);
  const pdf = await printed({ pages: 2, tags: twoSheets, content });
  await expect(accessible(pdf, twoPages, NEVER)).rejects.toMatchObject({ statusCode: 422 });
});
// The pages of an atlas, by lots of ten. As heavy as those of the reference: 26 pieces and 100 KB each.
test('describes ten pages in less than 5 s, within the memory of its thread', {
  timeout: HEAVY_MS,
}, async () => {
  const lines = Array.from({ length: 25 }, (_line, i) => paragraph('p', [`Ligne ${i}`]));
  const document = documentOfPages(...Array.from({ length: 10 }, () => [blockOf(textOf(...lines))]));
  const tags = document.pages.map((_page, i) => onPage(i, ...lines.map((_line, id) => text('P', id + 1))));
  const content = tags.map((_tag, i) => `${heavy(0.1)}${contentFor(tags, i)}`);
  const pdf = await printed({ pages: 10, tags, content });
  const start = performance.now();
  await accessible(pdf, document, NEVER);
  expect(performance.now() - start).toBeLessThan(5000);
});
