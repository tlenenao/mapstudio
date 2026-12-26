import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Each text of the first page, in the order of the file, with its angle: degrees, clockwise. */
export async function textsIn(pdf: Uint8Array): Promise<{ text: string; angle: number }[]> {
  const page = await (await getDocument({ data: pdf.slice() }).promise).getPage(1);
  const { items } = await page.getTextContent();
  return items.flatMap((item) => {
    if (!('str' in item) || !item.str.trim()) return [];
    const [a, b] = item.transform as [number, number];
    // Upwards in a PDF.
    return [{ text: item.str, angle: (-Math.atan2(b, a) * 180) / Math.PI }];
  });
}
