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

// Only the start of a text is read.
const lower = (text: string) =>
  text.slice(0, 100).normalize('NFC').toLowerCase().replaceAll('œ', 'oe').replaceAll("'", '’').trim();
const wordsOf = (text: string) =>
  lower(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+|[%€]/gu) ?? [];
const LINKS = ['l', 'd', 'le', 'la', 'les', 'de', 'du', 'des', 'en', 'et', 'a', 'au', 'aux'];

type Fits = (word: string, typed: string) => boolean;
const isSame: Fits = (word, typed) => word === typed;
// Irregular plurals are keywords.
const isWord: Fits = (word, typed) =>
  [typed, `${typed}s`].includes(word) || [`${word}s`, `${word}x`].includes(typed);
const startsWord: Fits = (word, typed) => word.startsWith(typed);

/** Those with every typed word: first in their name, then in their name and keywords. */
function search(icons: Entry[], query: string, fits: Fits): Entry[] {
  const all = wordsOf(query);
  const telling = all.filter((word) => !LINKS.includes(word));
  const typed = telling.length > 0 ? telling : all;
  const matches = (texts: string[]) => {
    const words = texts.flatMap(wordsOf);
    return typed.every((part) => words.some((word) => fits(word, part)));
  };
  // Some are there twice: only the first place counts.
  return [
    ...icons.filter(({ name }) => matches([name])),
    ...icons.filter(({ name, keywords }) => matches([name, ...keywords])),
  ];
}

/** The one whose whole name is this text, or else a whole keyword. With the accents: « marché » is not « marche ». */
function named(icons: Entry[], text: string, fits: Fits): Entry | undefined {
  const isText = (one: string) => fits(lower(one), lower(text));
  return icons.find(({ name }) => isText(name)) ?? icons.find(({ keywords }) => keywords.some(isText));
}

export async function loadIcon(id: string): Promise<Icon | null> {
  const found = (await entries()).find((entry) => entry.id === id);
  return found ? { id, name: found.name, nodes: found.nodes } : null;
}

/** For a person who types: whole words, then starts of words, whatever the accents. All of them for an empty query. */
export async function findIcons(query: string): Promise<{ id: string; name: string }[]> {
  const icons = await entries();
  const found = new Set([isWord, startsWord].flatMap((fits) => search(icons, query, fits)));
  return [...found].map(({ id, name }) => ({ id, name }));
}

/** Chosen without a person: whole words only. The first keyword that finds one decides. */
export async function iconFor(keywords: readonly string[]): Promise<string | null> {
  const icons = await entries();
  for (const keyword of keywords.filter((text) => wordsOf(text).length > 0)) {
    const found =
      named(icons, keyword, isSame) ?? named(icons, keyword, isWord) ?? search(icons, keyword, isWord)[0];
    if (found) return found.id;
  }
  return null;
}
