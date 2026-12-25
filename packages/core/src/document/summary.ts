import type { Paragraph, RichText, TextRun } from '../schema/index.ts';

// Numbered from 1.
export type PageEntry = { title: string; page: number };

export const lineOf = (...runs: TextRun[]): Paragraph => ({ kind: 'body', align: 'left', runs });

// An automatic text, as that of the sources: the definition does not hold it. Its frame cuts what is too long.
export const summaryText = (entries: readonly PageEntry[]): RichText =>
  entries.length === 0
    ? [lineOf()]
    : entries.map(({ title, page }) => lineOf({ text: `${page} · ${title}` }));

export const folioOf = (page: number, total: number): string => `Page\u00a0${page}\u00a0sur\u00a0${total}`;
