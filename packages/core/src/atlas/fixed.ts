import type { Block, Definition } from '../schema/index.ts';

// Whatever the case, the accents, the ligatures, the marks between the words and those that are not seen.
const folded = (words: string) =>
  ` ${words
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .replaceAll('æ', 'ae')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
/** The address of a code is written with signs in place of its accents. */
const readable = (text: string) => {
  try {
    return /^https?:/.test(text) ? decodeURI(text) : text;
  } catch {
    return text;
  }
};
// Letters. A shorter name is also a part of common words: only whole ones count.
const LONG_NAME = 5;
// Hold a figure and count nothing: a unit, a gas, fine dust.
const NOT_FIGURES =
  /(?<![\p{L}\p{N}])(?:[kcdhm]?m[23²³]|(?:CO|NO|SO|O|CH)[2-4₂-₄]|PM ?(?:10|2[.,]5))(?![\p{L}\p{N}])/gu;

// The page writes these again for each entity.
const WRITTEN = ['title', 'subtitle', 'takeaways'];
export function writtenIn(block: Block): (string | null | undefined)[] {
  if (block.type === 'text') {
    if (block.mode === 'auto' && [...WRITTEN, 'sources'].includes(block.role)) return [block.alt];
    return [block.alt, ...block.text.map(({ runs }) => runs.map(({ text }) => text).join(''))];
  }
  if (block.type === 'kpi') return [block.alt, block.label, block.target?.label];
  if (block.type === 'table') return [block.alt, block.title];
  if (block.type === 'map')
    return [
      block.alt,
      ...block.layers.map(({ style }) =>
        style && !style.spec && 'legendOptions' in style.renderer
          ? style.renderer.legendOptions?.title
          : style?.spec?.title,
      ),
    ];
  if (block.type === 'qr') return [block.alt, block.url];
  if (block.type !== 'chart') return [block.alt];
  const { target, annotations, axis } = block.options;
  return [block.alt, block.title, target?.label, axis.title, ...annotations.map(({ label }) => label)];
}

/** Why a text may be false elsewhere: it holds a figure, or a name of `names`. */
export function alertOf(names: readonly string[]): (text: string) => 'figure' | 'name' | null {
  // ponytail: a figure in letters is not seen.
  const looked = names.map(folded).filter((name) => name.trim() !== '');
  const joined = (words: string) => words.replaceAll(' ', '');
  const short = looked.filter((name) => joined(name).length < LONG_NAME);
  const long = looked.map(joined).filter((name) => name.length >= LONG_NAME);
  return (written) => {
    const text = readable(written);
    if (/\p{N}/u.test(text.replace(NOT_FIGURES, ''))) return 'figure';
    const words = folded(text);
    const together = joined(words);
    return short.some((name) => words.includes(name)) || long.some((name) => together.includes(name))
      ? 'name'
      : null;
  };
}

/**
 * What the author wrote and that would be the same on the page of each entity, though it holds a figure or the name of
 * one of them: it may be false for the others. A typed table is told by its name. `names`: of the entities.
 */
export function fixedTexts(
  { title, mentions, tables, pages }: Definition,
  names: readonly string[],
): string[] {
  const isOfOne = alertOf(names);
  const blocks = pages.flatMap((page) => page.blocks);
  const written = [title.mode === 'locked' ? title.text : null, mentions.note, ...blocks.flatMap(writtenIn)];
  const used = new Set(
    blocks.flatMap((one) => ('data' in one && one.data.from === 'table' ? one.data.table : [])),
  );
  const typed = tables.filter(
    ({ id, columns, rows }) =>
      used.has(id) &&
      [...columns.map((one) => one.name), ...rows.flat()].some((cell) => isOfOne(`${cell ?? ''}`)),
  );
  const found = written.flatMap((text) => (text && isOfOne(text) ? text.trim() : []));
  return [...new Set([...found, ...typed.map((table) => table.name)])];
}
