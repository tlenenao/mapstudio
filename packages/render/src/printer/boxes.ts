import { convert } from '@mapstudio/core';

// Points, as [left, bottom, right, top].
export type Box = [number, number, number, number];
export type PageBoxes = { media: Box; bleed: Box; trim: Box };

/** The width of the band around the bleed that holds the crop marks, in millimetres. */
export const MARKS = 7;

/** Millimetres: the size once cut, the bleed around it, then the band of the crop marks. */
export function pageBoxes(trim: { width: number; height: number }, bleed: number, marks: number): PageBoxes {
  const margin = bleed + marks;
  const box = (inset: number): Box =>
    [inset, inset, 2 * margin + trim.width - inset, 2 * margin + trim.height - inset].map((mm) =>
      convert(mm, 'mm', 'pt'),
    ) as Box;
  return { media: box(0), bleed: box(marks), trim: box(margin) };
}
