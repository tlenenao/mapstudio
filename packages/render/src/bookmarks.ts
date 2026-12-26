import {
  type PDFContext,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFRef,
} from 'pdf-lib';

const name = PDFName.of;

/** That of a page, from 0. `outlines`: the one that holds it. */
export function newBookmark(file: PDFDocument, outlines: PDFRef, page: number, title: string): PDFRef {
  const { context } = file;
  const item = context.obj({ Parent: outlines, Dest: [file.getPage(page).ref, 'Fit'] });
  item.set(name('Title'), PDFHexString.fromText(title));
  return context.register(item);
}
export function linkBookmarks(context: PDFContext, ref: PDFRef, items: PDFRef[]): void {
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

/** One for each page, in place of any other. */
export function bookmarkPages(file: PDFDocument, titles: readonly string[]): void {
  const { catalog, context } = file;
  const ref = context.register(context.obj({ Type: 'Outlines' }));
  linkBookmarks(
    context,
    ref,
    titles.map((title, i) => newBookmark(file, ref, i, title)),
  );
  catalog.set(name('Outlines'), ref);
}
