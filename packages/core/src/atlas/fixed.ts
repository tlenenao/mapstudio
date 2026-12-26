import type { Block, Definition } from '../schema/index.ts';

// Whatever the case, the accents and the marks between the words.
const folded = (words: string) =>
  ` ${words
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

// The page writes these again for each entity.
const WRITTEN = ['title', 'subtitle', 'takeaways'];
export function writtenIn(block: Block): (string | null | undefined)[] {
  if (block.type === 'text') {
    if (block.mode === 'auto' && [...WRITTEN, 'sources'].includes(block.role)) return [block.alt];
    return [block.alt, ...block.text.map(({ runs }) => runs.map(({ text }) => text).join(''))];
  }
  if (block.type === 'kpi') return [block.alt, block.label, block.target?.label];
  if (block.type === 'table') return [block.alt, block.title];
  if (block.type !== 'chart') return [block.alt];
  const { target, annotations } = block.options;
  return [block.alt, block.title, target?.label, ...annotations.map(({ label }) => label)];
}

/** Why a text may be false elsewhere: it holds a figure, or the name of the entity. `name`: null without one. */
export function alertOf(name: string | null): (text: string) => 'figure' | 'name' | null {
  // ponytail: a figure in letters is not seen.
  const looked = name === null ? ' ' : folded(name);
  return (text) => {
    if (/\p{N}/u.test(text)) return 'figure';
    return looked.trim() !== '' && folded(text).includes(looked) ? 'name' : null;
  };
}

/**
 * What the author wrote and that would be the same on the page of each entity, though it holds a figure or the name of
 * the one of the base: it may be false for the others. A typed table is told by its name. `name`: null without an entity.
 */
export function fixedTexts({ title, mentions, tables, pages }: Definition, name: string | null): string[] {
  const isOfOne = alertOf(name);
  const blocks = pages.flatMap((page) => page.blocks);
  const texts = [title.mode === 'locked' ? title.text : null, mentions.note, ...blocks.flatMap(writtenIn)];
  const used = new Set(
    blocks.flatMap((one) => ('data' in one && one.data.from === 'table' ? one.data.table : [])),
  );
  const typed = tables.filter(
    ({ id, columns, rows }) =>
      used.has(id) &&
      [...columns.map((one) => one.name), ...rows.flat()].some((cell) => isOfOne(`${cell ?? ''}`)),
  );
  const found = texts.flatMap((text) => (text && isOfOne(text) ? text.trim() : []));
  return [...new Set([...found, ...typed.map((table) => table.name)])];
}
