import type { Paragraph, TextStyle } from '../schema/index.ts';
import { mergeRuns } from './units.ts';

// Everything the lines depend on. Written field by field: a database may give the properties back in another order.
export const textIdentity = ({ kind, align, runs }: Paragraph, style: TextStyle, width: number): string =>
  JSON.stringify([
    kind,
    align,
    mergeRuns(runs).map((run) => [run.text, !!run.bold, !!run.italic, run.position ?? '']),
    [style.family, style.size, style.lineHeight, style.weight, style.color],
    Math.round(width * 100),
  ]);

// FNV-1a, 64 bits, on UTF-16 units. Two texts can be made to share a key: compare the text before using its lines.
export function textKey(paragraph: Paragraph, style: TextStyle, width: number): string {
  const text = textIdentity(paragraph, style, width);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
}
