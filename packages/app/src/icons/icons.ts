import type { SvgNode } from '@mapstudio/core';
import ids from './ids.json' with { type: 'json' };

/**
 * Lines in a square of 24, without the group that must hold them: no fill, a colour, a width of 1 or more, round
 * ends and joins.
 */
export type Icon = { id: string; name: string; nodes: SvgNode[] };
type Entry = Icon & { keywords: string[] };

export const ICON_IDS: readonly string[] = ids;

// On demand: the drawings and their words. As the default export, so that the build keeps the notices beside them.
const entries = async () =>
  (await import('./data.json', { with: { type: 'json' } })).default.icons as Entry[];

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu) ?? [];
// Irregular plurals are keywords.
const isWord = (word: string, typed: string) =>
  [typed, `${typed}s`].includes(word) || [`${word}s`, `${word}x`].includes(typed);
const startsWord = (word: string, typed: string) => word.startsWith(typed) || isWord(word, typed);

/** Those with every typed word: first in their name, then in their name and keywords. */
function search(icons: Entry[], query: string, fits: typeof isWord): Entry[] {
  const typed = wordsOf(query);
  const matches = (text: string) => {
    const words = wordsOf(text);
    return typed.every((part) => words.some((word) => fits(word, part)));
  };
  const named = icons.filter(({ name }) => matches(name));
  const others = icons.filter(
    (icon) => !named.includes(icon) && matches([icon.name, ...icon.keywords].join(' ')),
  );
  return [...named, ...others];
}

export async function loadIcon(id: string): Promise<Icon | null> {
  const found = (await entries()).find((entry) => entry.id === id);
  return found ? { id, name: found.name, nodes: found.nodes } : null;
}

/** For a person who types: from the start of a word, whatever its accents. The whole list for an empty query. */
export async function findIcons(query: string): Promise<{ id: string; name: string }[]> {
  return search(await entries(), query, startsWord).map(({ id, name }) => ({ id, name }));
}

/** Chosen without a person: whole words only. The first keyword that finds one decides. */
export async function iconFor(keywords: readonly string[]): Promise<string | null> {
  const icons = await entries();
  for (const keyword of keywords) {
    const [found] = wordsOf(keyword).length > 0 ? search(icons, keyword, isWord) : [];
    if (found) return found.id;
  }
  return null;
}
