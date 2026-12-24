// Synthetic maps: a page with a cross in each corner and one in the middle, each of its own colour, so that a map
// turned the wrong way round is seen too.
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';

const MM = 72 / 25.4;
// Millimetres from the edges to the centre of a cross, and half the length of its lines.
export const INSET = 10;
export const ARM = 2;
export const CROSSES = {
  topLeft: '#ff0000',
  topRight: '#00ff00',
  bottomLeft: '#0000ff',
  bottomRight: '#ff00ff',
  center: '#00ffff',
} as const;
export const SHOWN = '#808000';
export const HIDDEN = '#800000';
export const LABEL = 'Station 12';

// `width` and `height`: millimetres of the page as it is seen, once turned.
export async function mapPdf({
  width,
  height,
  layers = false,
  box: [left, bottom] = [0, 0],
  rotate = 0,
  crop = false,
  unit = 1,
}: {
  width: number;
  height: number;
  // Two layers, SHOWN and HIDDEN by default, always with the same names.
  layers?: boolean;
  // Lower left corner of the page, in points.
  box?: [number, number];
  rotate?: 0 | 90 | 180 | 270;
  // A sheet larger than the page, cut by its CropBox.
  crop?: boolean;
  // UserUnit: size of the unit of the page, in points.
  unit?: number;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { context } = pdf;
  const scale = MM / unit;
  const seen = [width * scale, height * scale] as const;
  const [w, h] = rotate % 180 === 0 ? seen : [seen[1], seen[0]];
  const page = pdf.addPage([w, h]);
  page.setMediaBox(left, bottom, w, h);
  if (crop) {
    page.setMediaBox(left - 40, bottom - 70, w + 90, h + 100);
    page.setCropBox(left, bottom, w, h);
  }
  if (rotate !== 0) page.node.set(PDFName.of('Rotate'), context.obj(rotate));
  if (unit !== 1) page.node.set(PDFName.of('UserUnit'), context.obj(unit));

  // From the top left corner of the page as it is seen to its own coordinates.
  const at = (x: number, y: number) =>
    ({
      0: [left + x, bottom + h - y],
      90: [left + y, bottom + x],
      180: [left + w - x, bottom + y],
      270: [left + w - y, bottom + h - x],
    })[rotate];
  const cross = (color: string, xMm: number, yMm: number) => {
    const [x, y, arm] = [...at(xMm * scale, yMm * scale), ARM * scale] as [number, number, number];
    const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255);
    return `${rgb.join(' ')} RG ${x - arm} ${y} m ${x + arm} ${y} l S ${x} ${y - arm} m ${x} ${y + arm} l S`;
  };
  const [right, low] = [width - INSET, height - INSET];
  const [tx, ty] = at(width * scale * 0.3, height * scale * 0.5) as [number, number];
  const lines = [
    `${0.5 / unit} w`,
    cross(CROSSES.topLeft, INSET, INSET),
    cross(CROSSES.topRight, right, INSET),
    cross(CROSSES.bottomLeft, INSET, low),
    cross(CROSSES.bottomRight, right, low),
    cross(CROSSES.center, width / 2, height / 2),
    `BT /Label ${8 / unit} Tf ${tx} ${ty} Td (${LABEL}) Tj ET`,
  ];
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.node.setFontDictionary(PDFName.of('Label'), font.ref);
  if (layers) {
    const group = (name: string) => context.register(context.obj({ Type: 'OCG', Name: PDFString.of(name) }));
    const [shown, hidden] = [group('Roads'), group('Notes')];
    page.node.Resources()?.set(PDFName.of('Properties'), context.obj({ L0: shown, L1: hidden }));
    pdf.catalog.set(
      PDFName.of('OCProperties'),
      context.obj({ OCGs: [shown, hidden], D: { Order: [shown, hidden], OFF: [hidden] } }),
    );
    lines.push(`/OC /L0 BDC ${cross(SHOWN, width / 2, INSET)} EMC`);
    lines.push(`/OC /L1 BDC ${cross(HIDDEN, INSET, height / 2)} EMC`);
  }
  page.node.addContentStream(context.register(context.flateStream(lines.join('\n'))));
  return pdf.save();
}
