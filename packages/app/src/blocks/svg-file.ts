import {
  cleanSvg,
  MAX_DRAWING_BYTES,
  type RawNode,
  type SvgAttributes,
  type SvgNode,
  type SvgProblem,
} from '@mapstudio/core';

/** The elements as they are written, with their prefixes. Nothing of them is ever put in the page. */
const rawOf = (element: Element): RawNode => ({
  tag: element.nodeName,
  attributes: Object.fromEntries([...element.attributes].map(({ name, value }) => [name, value])),
  children: [...element.childNodes].flatMap((child): (RawNode | string)[] => {
    if (child instanceof Element) return [rawOf(child)];
    // A comment is another one: `CDATASection` is a `Text`.
    return child instanceof Text ? [child.data] : [];
  }),
});

/** The browser leaves out, without a word, the entities whose text is elsewhere. */
function hasOutside(text: string): boolean {
  const known = new Set(['lt', 'gt', 'amp', 'quot', 'apos']);
  for (const [, name = ''] of text.matchAll(/<!ENTITY\s+([^\s"'%&;<]+)\s+["']/g)) known.add(name);
  return [...text.matchAll(/&([^#&;<\s]+);/g)].some(([, name = '']) => !known.has(name));
}
/** Whether something of it is painted. */
function isSeen({ tag, attributes, children }: SvgNode, outer: SvgAttributes): boolean {
  const own = { ...outer, ...attributes };
  if (tag === 'svg' || tag === 'g')
    return children.some((child) => typeof child !== 'string' && isSeen(child, own));
  return own.fill !== 'none' || (own.stroke ?? 'none') !== 'none';
}

/** A document of `DOMParser` runs no script and asks for no address: it is only read. */
export function readSvg(text: string): { drawing: SvgNode; ignored: SvgProblem[] } | { problem: SvgProblem } {
  // Before it is read: a drawing that is sent holds no more either.
  if (text.length > MAX_DRAWING_BYTES) return { problem: 'too-complex' };
  const { documentElement: root } = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (root.nodeName === 'parsererror' || root.querySelector('parsererror')) return { problem: 'not-svg' };
  const cleaned = cleanSvg(rawOf(root));
  if ('problem' in cleaned) return cleaned;
  if (hasOutside(text)) return { problem: 'external' };
  if (!isSeen(cleaned.drawing, {})) return { problem: 'not-svg' };
  if (new Blob([JSON.stringify(cleaned.drawing)]).size > MAX_DRAWING_BYTES) return { problem: 'too-complex' };
  return cleaned;
}
