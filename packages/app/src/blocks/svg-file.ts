import { cleanSvg, MAX_DRAWING_BYTES, type RawNode, type SvgNode, type SvgProblem } from '@mapstudio/core';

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

/** A document of `DOMParser` runs no script and asks for no address: it is only read. */
export function readSvg(text: string): { drawing: SvgNode; ignored: SvgProblem[] } | { problem: SvgProblem } {
  // Before it is read: a drawing that is sent holds no more either.
  if (text.length > MAX_DRAWING_BYTES) return { problem: 'too-complex' };
  const { documentElement: root } = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (root.nodeName === 'parsererror' || root.querySelector('parsererror')) return { problem: 'not-svg' };
  const cleaned = cleanSvg(rawOf(root));
  // Such as one whose entities were left out: nobody would see it.
  if ('drawing' in cleaned && cleaned.drawing.children.length === 0) return { problem: 'not-svg' };
  if ('drawing' in cleaned && new Blob([JSON.stringify(cleaned.drawing)]).size > MAX_DRAWING_BYTES)
    return { problem: 'too-complex' };
  return cleaned;
}
