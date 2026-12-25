import { crc32 } from 'node:zlib';
import type { ComputedDocument, SvgNode } from '@mapstudio/core';
import { PDFDict, type PDFDocument, PDFHexString, PDFName } from 'pdf-lib';

// Every exported file tells its author, its date and its revision (ADR-45). All of it comes from the document: the
// same document gives the same file.
type Described = Pick<ComputedDocument, 'title' | 'metadata'>;
// What an archive also tells. `dataDate`: ISO 8601.
export type ArchiveFacts = { sources: readonly string[]; dataDate: string | null };
export type Archived = { metadata: Partial<ArchiveFacts> };

export const SOURCES_BETWEEN = ' ; ';
// Empty without a source.
export const sourcesText = (metadata: Archived['metadata']) => (metadata.sources ?? []).join(SOURCES_BETWEEN);

export function setPdfMetadata(pdf: PDFDocument, { title, metadata }: Described & Archived): void {
  const date = new Date(metadata.date);
  pdf.setTitle(title);
  pdf.setAuthor(metadata.author);
  pdf.setCreationDate(date);
  pdf.setModificationDate(date);
  const info = pdf.context.lookup(pdf.context.trailerInfo.Info, PDFDict);
  info.set(PDFName.of('Revision'), PDFHexString.fromText(String(metadata.revision)));
  const sources = sourcesText(metadata);
  if (sources) info.set(PDFName.of('Sources'), PDFHexString.fromText(sources));
}

const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
// Signature, then the IHDR chunk, always first and of a fixed size.
const HEADER = 33;
export function pngWithMetadata(png: Uint8Array, { title, metadata }: Described): Uint8Array {
  if (!SIGNATURE.equals(png.subarray(0, 8))) throw new Error('Not a PNG file');
  const texts = Object.entries({
    Title: title,
    Author: metadata.author,
    'Creation Time': metadata.date,
    Revision: String(metadata.revision),
  }).map(([keyword, text]) => {
    // International text: not compressed, no language, no translated keyword.
    const body = Buffer.from(`iTXt${keyword}\0\0\0\0\0${text}`);
    const chunk = Buffer.alloc(body.length + 8);
    chunk.writeUInt32BE(body.length - 4);
    body.copy(chunk, 4);
    chunk.writeUInt32BE(crc32(body), body.length + 4);
    return chunk;
  });
  return Buffer.concat([png.subarray(0, HEADER), ...texts, png.subarray(HEADER)]);
}

// `svgToString` writes any element. The type of `core` only lists what a drawing may hold.
export const element = (tag: string, attributes: object, children: (SvgNode | string)[] = []): SvgNode =>
  ({ tag, attributes, children }) as SvgNode;

export function svgMetadata({ title, metadata }: Described): SvgNode[] {
  const description = element(
    'rdf:Description',
    {
      'rdf:about': '',
      'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
      'xmlns:xmpMM': 'http://ns.adobe.com/xap/1.0/mm/',
    },
    [
      element('dc:creator', {}, [metadata.author]),
      element('dc:date', {}, [metadata.date]),
      element('xmpMM:VersionID', {}, [String(metadata.revision)]),
    ],
  );
  const rdf = { 'xmlns:rdf': 'http://www.w3.org/1999/02/22-rdf-syntax-ns#' };
  return [element('title', {}, [title]), element('metadata', {}, [element('rdf:RDF', rdf, [description])])];
}
