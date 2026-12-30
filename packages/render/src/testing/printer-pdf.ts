// Files as before and after a conversion for a printer, made without Ghostscript.
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

const name = PDFName.of;
export const HEADER = `\0\0\0\0APPL\x02\x10\0\0prtrCMYKLab `;
const XMP = '<rdf:Description pdfxid:GTS_PDFXVersion="PDF/X-4"/>';

// A rectangle, a line, a form with a text of three glyphs drawn twice, and a picture.
export async function sheetPdf({
  color = '0 0 0 rg',
  content = '0 0 9 9 re f 0 0 m 9 9 l S /Fm0 Do q /Fm0 Do Q /Im0 Do',
  form = 'BT /F1 9 Tf 5 5 Td (A\\051\\\\) Tj ET',
  size = [600, 847] as [number, number],
} = {}): Promise<PDFDocument> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { context } = pdf;
  const { node } = pdf.addPage(size);
  const text = context.register(
    context.obj({
      Type: 'Font',
      Subtype: 'TrueType',
      BaseFont: 'Imaginary',
      FontDescriptor: { FontFile2: context.register(context.stream('font')) },
    }),
  );
  const image = { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8 };
  node.set(
    name('Resources'),
    context.obj({
      XObject: {
        Fm0: context.register(
          context.flateStream(form, { Type: 'XObject', Subtype: 'Form', Resources: { Font: { F1: text } } }),
        ),
        Im0: context.register(context.stream('\0\0\0\0', { ...image, ColorSpace: 'DeviceCMYK' })),
      },
    }),
  );
  node.set(name('Contents'), context.register(context.flateStream(`${color} ${content}`)));
  return pdf;
}

export async function printerPdf(options: Parameters<typeof sheetPdf>[0] = {}): Promise<PDFDocument> {
  const pdf = await sheetPdf({ color: '0 g', ...options });
  const { context, catalog } = pdf;
  const intent = {
    Type: 'OutputIntent',
    S: 'GTS_PDFX',
    OutputConditionIdentifier: 'FOGRA39',
    DestOutputProfile: context.register(context.flateStream(HEADER, { N: 4 })),
  };
  catalog.set(name('OutputIntents'), context.obj([intent]));
  catalog.set(name('Metadata'), context.register(context.stream(XMP, { Type: 'Metadata', Subtype: 'XML' })));
  return pdf;
}
export const withBoxes = (pdf: PDFDocument): PDFDocument => {
  const page = pdf.getPage(0);
  page.setBleedBox(20, 20, 560, 807);
  page.setTrimBox(30, 30, 540, 787);
  return pdf;
};
/** Of the inks: one for each file, however many pages it has. */
export const countProfiles = ({ context }: PDFDocument): number =>
  context
    .enumerateIndirectObjects()
    .filter(
      ([, object]) => object instanceof PDFRawStream && object.dict.get(PDFName.of('N'))?.toString() === '4',
    ).length;
