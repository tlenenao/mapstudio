import type { SvgNode } from '../schema/index.ts';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
// XML 1.0 refuses these characters even as entities: a single one makes the whole file unreadable.
const FORBIDDEN = /[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/gu;
const escapeText = (text: string) =>
  text
    .toWellFormed()
    .replace(FORBIDDEN, '')
    .replace(/[&<>]/g, (c) => ENTITIES[c] ?? c);

export function svgToString({ tag, attributes, children }: SvgNode): string {
  const written = Object.entries(attributes)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${escapeText(String(value)).replaceAll('"', '&quot;')}"`)
    .join('');
  if (children.length === 0) return `<${tag}${written}/>`;
  const content = children.map((child) =>
    typeof child === 'string' ? escapeText(child) : svgToString(child),
  );
  return `<${tag}${written}>${content.join('')}</${tag}>`;
}
