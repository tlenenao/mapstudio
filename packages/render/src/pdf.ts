import {
  ParseSpeeds,
  type PDFContext,
  type PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFParser,
  PDFRawStream,
  type PDFStream,
} from 'pdf-lib';

type Options = { throwOnInvalidObject?: boolean; ignoreEncryption?: boolean };
type Position = Parameters<PDFParser['findEndOfStreamFallback']>[0];
// `end`: without the line end before `endstream`.
type Place = { start: number; end: number };

const ENDSTREAM = [...Buffer.from('endstream')];

/**
 * Reads each stream whole. When its length is an object of its own, as Ghostscript writes that of the page, pdf-lib
 * looks for `endstream` and leaves out the line end before it, even when it is the last byte of the data: Ghostscript
 * adds none there. Here the length that is announced decides, if `endstream` follows it.
 * ponytail: known only once all is read, so a drawing that is not compressed and holds the word `stream` alone is
 * still cut where pdf-lib cuts it.
 */
export class WholeParser extends PDFParser {
  private readonly file: Uint8Array;
  private readonly found: (Place & { stream: PDFRawStream })[] = [];
  private place: Place | undefined;

  constructor(file: Uint8Array, objectsPerTick?: number, throwOnInvalidObject?: boolean) {
    super(file, objectsPerTick, throwOnInvalidObject);
    this.file = file;
  }
  // Called when the length is not written in the stream itself, or is wrong. Until all is read, the line end is kept:
  // what is unpacked at once does not mind a byte too many.
  protected override findEndOfStreamFallback(from: Position): number {
    const start = this.bytes.offset();
    this.place = { start, end: super.findEndOfStreamFallback(from) };
    return this.bytes.offset() - ENDSTREAM.length;
  }
  protected override parseDictOrStream(): PDFDict | PDFStream {
    this.place = undefined;
    const object = super.parseDictOrStream();
    if (this.place && object instanceof PDFRawStream)
      this.found.push({ ...(this.place as Place), stream: object });
    return object;
  }
  override async parseDocument(): Promise<PDFContext> {
    const context = await super.parseDocument();
    for (const { stream, start, end } of this.found) {
      const length = stream.dict.lookup(PDFName.of('Length'));
      const announced = length instanceof PDFNumber ? start + length.asNumber() : 0;
      const contents = this.file.slice(start, this.isEnd(announced, start) ? announced : end);
      // Read-only for the types.
      Object.assign(stream, { contents });
    }
    return context;
  }
  private isEnd(at: number, start: number): boolean {
    if (at < start) return false;
    this.bytes.moveTo(at);
    this.skipWhitespace();
    return this.matchKeyword(ENDSTREAM);
  }
}

/** In place of `PDFDocument.load`, which can lose the last byte of a stream. Leaves the metadata as they are. */
export async function loadPdf(
  file: Uint8Array,
  { throwOnInvalidObject, ignoreEncryption = false }: Options = {},
): Promise<PDFDocument> {
  const context = await new WholeParser(file, ParseSpeeds.Slow, throwOnInvalidObject).parseDocument();
  // What `PDFDocument.load` does with its own parser. The constructor is private for the types only.
  return Reflect.construct(PDFDocument, [context, ignoreEncryption, false]);
}
