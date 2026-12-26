import type { BlockOf, Paragraph, RichText, TextRun } from '../schema/index.ts';

// Numbered from 1.
export type PageEntry = { title: string; page: number };

export const lineOf = (...runs: TextRun[]): Paragraph => ({ kind: 'body', align: 'left', runs });

// An automatic text, as that of the sources: the definition does not hold it. Its frame cuts what is too long.
export const summaryText = (entries: readonly PageEntry[]): RichText =>
  entries.length === 0
    ? [lineOf()]
    : entries.map(({ title, page }) => lineOf({ text: `${page} · ${title}` }));
/** In the block of a new list. Those made before have none, and nothing moves on their pages. */
export const SUMMARY_HEADING: RichText = [
  { kind: 'heading', align: 'left', runs: [{ text: 'Dans ce document' }] },
];

type Named = { pages: readonly { blocks: readonly { id: string }[] }[] };
/** The number of a page, as a block that its definition does not hold. It has its own place, in the margin. */
export function folioBlock({ pages }: Named, page: number, total: number): BlockOf<'text'> {
  const taken = new Set(pages.flatMap(({ blocks }) => blocks.map(({ id }) => id)));
  // An author may have given this name to a block.
  let id = `folio-${page}`;
  while (taken.has(id)) id += '-';
  return {
    ...{ id, type: 'text', role: 'sources', mode: 'locked', alt: null, group: null },
    text: [{ kind: 'body', align: 'right', runs: [{ text: folioOf(page, total) }] }],
    placement: { mode: 'grid', slot: 'footer', order: 0, span: null },
  };
}
export const folioOf = (page: number, total: number): string => `Page\u00a0${page}\u00a0sur\u00a0${total}`;
