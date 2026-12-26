import {
  type Block,
  type BlockOf,
  type Clip,
  clipSchema,
  type Definition,
  followed,
  pageOf,
  type RichText,
  rename,
  SCHEMA_VERSION,
  type TypedTable,
} from '@mapstudio/core';
import { append, emptyText } from '../blocks/data-blocks.ts';
import { blockOf, nameOf } from './announce.ts';
import { clampFree, insertBlock, pageWith, shiftOf } from './placement.ts';

export const CLIPBOARD_TYPE = 'application/x-mapstudio+json';
export const MAX_BLOCKS = 200;
const MAX_CLIP_LENGTH = 5_000_000;
const MAX_Z = 999;

// Of a draft too, which cannot be cloned.
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const tableOf = (block: Block) =>
  'data' in block && block.data.from === 'table' ? block.data.table : undefined;

/** `from`: the infographic they are in. Without its summary: a document has one. */
export function clipOf(definition: Definition, ids: readonly string[], from: string | null): Clip {
  const { blocks: all } = pageWith(definition, ids[0] ?? '');
  const blocks = copyOf(
    all.filter((block) => ids.includes(block.id) && !(block.type === 'text' && block.role === 'summary')),
  );
  for (const block of blocks) {
    // Where it is seen: it may have been placed on a larger page.
    if (block.placement.mode === 'free') block.placement.rect = clampFree(definition, block.placement.rect);
    if (block.type !== 'map' || !block.link || ids.includes(block.link.block)) continue;
    // What it showed was that of a map that stays behind.
    block.extent = copyOf(followed(block, all).extent);
    block.link = null;
  }
  const used = new Set(blocks.map(tableOf));
  return {
    ...{ version: SCHEMA_VERSION, from, blocks },
    tables: copyOf(definition.tables.filter(({ id }) => used.has(id))),
  };
}
/** For the other applications. */
export const wordsOf = ({ blocks }: Clip): string =>
  blocks
    .map((block) =>
      block.type === 'text'
        ? block.text.map(({ runs }) => runs.map(({ text }) => text).join('')).join('\n')
        : nameOf(block),
    )
    .join('\n\n');

/** Null: not one of ours. */
export function readClip(written: string): Clip | 'other-version' | null {
  if (written.length > MAX_CLIP_LENGTH) return null;
  try {
    const read = JSON.parse(written);
    if (Number.isInteger(read?.version) && read.version !== SCHEMA_VERSION) return 'other-version';
    return clipSchema.safeParse(read).data ?? null;
  } catch {
    return null;
  }
}

/** Null: it could not be pasted, being too large. */
export function writeClip(clip: Clip): string | null {
  const written = JSON.stringify(clip);
  const read = readClip(written);
  return read && read !== 'other-version' ? written : null;
}

const isSame = (a: TypedTable, b: TypedTable) =>
  JSON.stringify({ ...a, id: '' }) === JSON.stringify({ ...b, id: '' });
/** `offset`: of the detached blocks, in millimetres. Returns the new identifiers, in the order of the clip. */
export function paste(
  draft: Definition,
  clip: Clip,
  newId: () => string,
  offset: number,
  page = 0,
): string[] {
  const blocks = copyOf(clip.blocks);
  const ids = new Map(blocks.map(({ id }) => [id, newId()]));
  // A copy is never of the group of its original, nor alone in one.
  const groups = new Map<string, string | null>();
  for (const { group } of blocks)
    if (group) groups.set(group, groups.has(group) ? (groups.get(group) ?? newId()) : null);
  const shifts = new Map(
    [...groups].flatMap(([old, group]) => (group ? [[group, shiftOf(draft, blocks, old, offset)]] : [])),
  );
  const tables = new Map<string, string>();
  for (const table of clip.tables) {
    const own = draft.tables.find((one) => isSame(one, table));
    const id = own?.id ?? newId();
    tables.set(table.id, id);
    if (!own) draft.tables.push({ ...copyOf(table), id });
  }
  const present = pageOf(draft, page).blocks;
  const over = Math.max(
    -1,
    ...present.map(({ placement }) => (placement.mode === 'free' ? placement.z : -1)),
  );
  const lowest = Math.min(
    ...blocks.map(({ placement }) => (placement.mode === 'free' ? placement.z : MAX_Z)),
  );
  // In the grid, from the last one: each arrives right after the rank of its original, which the next ones must not
  // push. The others in their order, which is that of those of the same rank.
  const isFree = ({ placement }: Block) => placement.mode === 'free';
  for (const block of [...blocks.filter((block) => !isFree(block)).toReversed(), ...blocks.filter(isFree)]) {
    rename(block, ids.get(block.id) as string);
    block.group = groups.get(block.group ?? '') ?? null;
    if (block.type === 'map' && block.link) block.link.block = ids.get(block.link.block) ?? block.link.block;
    if ('data' in block && block.data.from === 'table')
      block.data.table = tables.get(block.data.table) ?? block.data.table;
    const { placement } = block;
    if (placement.mode === 'free') {
      const { x, y } = placement.rect;
      const by = shifts.get(block.group ?? '') ?? { x: 0, y: 0 };
      placement.rect = clampFree(draft, {
        ...placement.rect,
        ...{ x: x + offset + by.x, y: y + offset + by.y },
      });
      placement.z = Math.min(over + 1 + placement.z - lowest, MAX_Z);
    } else placement.order++;
    insertBlock(draft, block, page);
  }
  return [...ids.values()];
}

// Those of the schema.
const [MAX_RUN, MAX_LINES] = [5000, 100];
// An emoji may be several characters.
const signs = new Intl.Segmenter('fr');
/** What another application copied, as a text of the page. Null: no words. */
export function textBlock(words: string, id: string): { block: Block; isShortened: boolean } | null {
  const lines = words
    .split(/\r\n|\r|\n/)
    // A font has no drawing for them, and a file cannot hold them.
    .map((line) =>
      line
        .toWellFormed()
        .replace(/[\p{Cc}\uFFFE\uFFFF]+/gu, ' ')
        .trim(),
    )
    .filter(Boolean);
  if (lines.length === 0) return null;
  const text: RichText = lines.slice(0, MAX_LINES).map((line) => ({
    ...{ kind: 'body', align: 'left' },
    runs: [{ text: line.slice(0, signs.segment(line).containing(MAX_RUN)?.index) }],
  }));
  return {
    block: { ...emptyText('body', id), text } as Block,
    isShortened: lines.length > MAX_LINES || lines.some(({ length }) => length > MAX_RUN),
  };
}
export const pasteText = (draft: Definition, block: Block, page: number) => append(draft, block, page);

type Styled = 'chart' | 'table' | 'map' | 'pictogram' | 'image' | 'shape' | 'text';
export type BlockStyle = { [T in Styled]: { type: T; of: BlockOf<T> } }[Styled];
const STYLED: readonly string[] = ['chart', 'table', 'map', 'pictogram', 'image', 'shape', 'text'];
/** Null: how it looks is not set in it. */
export const styleOf = (block: Block): BlockStyle | null =>
  STYLED.includes(block.type) ? ({ type: block.type, of: copyOf(block) } as BlockStyle) : null;
/** Its colours, its decor and its visual options: never its data, nor its place. False: nothing in common. */
export function applyStyle(draft: Definition, id: string, style: BlockStyle): boolean {
  const block = blockOf(draft, id);
  const { of } = style;
  if (block?.type === 'chart' && of.type === 'chart') {
    const groupOf = ({ data }: BlockOf<'chart'>) =>
      JSON.stringify(data.from === 'table' ? [data.table, data.label] : data.request.groupBy);
    // A point is named by its key: that of another grouping is nowhere.
    if (groupOf(block) === groupOf(of)) block.options.highlight = of.options.highlight;
    // Not the ends of the axis: they were chosen for the values of the other one.
    if (block.kind === of.kind)
      Object.assign(block.options, { icon: of.options.icon, labels: of.options.labels });
    // One panel for each series.
    if (block.data.from === 'catalogue' && block.data.request.splitBy)
      block.options.multiples = of.options.multiples;
  } else if (block?.type === 'table' && of.type === 'table') block.decor = { ...of.decor };
  else if (block?.type === 'map' && of.type === 'map') {
    block.decor = { ...of.decor };
    Object.assign(block.basemap, { opacity: of.basemap.opacity, grey: of.basemap.grey });
  } else if (block?.type === 'pictogram' && of.type === 'pictogram') block.tint = of.tint;
  else if (block?.type === 'image' && of.type === 'image') block.tone = of.tone;
  else if (block?.type === 'shape' && of.type === 'shape') block.paint = { ...of.paint };
  else if (block?.type === 'text' && of.type === 'text' && of.text[0] && block.text[0]) {
    for (const paragraph of block.text) paragraph.align = of.text[0].align;
  } else return false;
  return true;
}
