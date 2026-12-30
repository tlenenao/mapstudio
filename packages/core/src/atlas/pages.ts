import { formatNumber, formatRange } from '../charts/numbers.ts';
import { GRID_TEMPLATE, gridOf, type PageShape, rectOf, shapeOfFormat } from '../layout/index.ts';
import { followed } from '../map/follow.ts';
import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  type ComputedDocument,
  type Definition,
  type FormatId,
  newDefinition,
  type RichText,
  type SlotId,
  type TypedTable,
} from '../schema/index.ts';
import type { AtlasCapacity, AtlasEntity, AtlasPage } from './plan.ts';

export type ServiceWords = {
  // Of the atlas, with its day.
  title: string;
  date: string;
  // The indicator of the synthesis, with its source and the day of its data. Null: no synthesis.
  ranking: { name: string; unit: string; source: string; date: string } | null;
};

// The bounds of the schema.
const MAX_ALT = 1000;
const MAX_TITLE = 200;
const MAX_CELL = 500;
const MAX_RUN = 5000;
const MAX_RUNS = 200;
// Names come from the data: what a definition refuses becomes a space.
const cut = (text: string, most: number) => {
  const readable = text.toWellFormed().replace(/[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/gu, ' ');
  if (readable.length <= most) return readable;
  return readable
    .slice(0, most)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
};
const orElse = (text: string, other: string) => (text.trim() === '' ? other : text);
// The end is whole, up to 190 characters: the start gives way.
function joined(start: string, end: string, most = MAX_TITLE): string {
  const tail = ` — ${cut(end, 190)}`;
  return `${cut(start, most - tail.length)}${tail}`;
}

/** The last words of the title, with the name after them. */
function named(text: RichText, name: string): RichText {
  const at = text.findLastIndex(({ runs }) => runs.length > 0);
  if (at < 0) {
    const [first] = text;
    return [{ kind: 'body', align: 'left', ...first, runs: [{ text: cut(name, 190) }] }, ...text.slice(1)];
  }
  return text.map((paragraph, i) => {
    const { runs } = paragraph;
    const last = runs.at(-1);
    if (i !== at || !last) return paragraph;
    if (runs.length >= MAX_RUNS)
      return { ...paragraph, runs: runs.with(-1, { ...last, text: joined(last.text, name, MAX_RUN) }) };
    // Bold or italic as the last words, never above or below the line.
    const { position: _, ...look } = last;
    return { ...paragraph, runs: [...runs, { ...look, text: joined('', name) }] };
  });
}

/**
 * The maps of a page, for its atlas. `framed`: on the entity of each page. `replaced`: those of them that the author had
 * placed by hand. `kept`: placed by hand to show where another map is, thus the same on each page.
 */
export function framedMaps(
  blocks: readonly Block[],
): Record<'framed' | 'replaced' | 'kept', BlockOf<'map'>[]> {
  const maps = blocks.filter((block) => block.type === 'map');
  const situating = new Set(maps.flatMap(({ link }) => (link?.as === 'inset' ? [link.block] : [])));
  const isPlaced = (block: BlockOf<'map'>) => followed(block, blocks).extent !== 'auto';
  // A map that has the extent of another one goes with it.
  const isKept = (block: BlockOf<'map'>) =>
    isPlaced(block) && situating.has(block.link?.as === 'same' ? block.link.block : block.id);
  const framed = maps.filter((block) => !isKept(block));
  return { framed, replaced: framed.filter(isPlaced), kept: maps.filter(isKept) };
}

/** What pointed at the entity of the base points at the new one. */
function movedBlock(block: Block, from: string | null, to: string, name: string): Block {
  if (block.type === 'text' && block.role === 'title' && block.mode === 'locked')
    return { ...block, text: named(block.text, name) };
  if (block.type !== 'chart' || from === null) return block;
  const { options } = block;
  return {
    ...block,
    options: {
      ...options,
      highlight: options.highlight === from ? to : options.highlight,
      annotations: options.annotations.map((one) =>
        one.kind === 'callout' && one.key === from ? { ...one, key: to } : one,
      ),
    },
  };
}

/**
 * The page of one entity. The titles that an author wrote, that of the file and those of the page, get its name.
 * The automatic texts stay as they are in the base: the caller writes them again with the data of the entity,
 * or the page would speak of another one.
 */
export function entityDefinition(
  base: Definition,
  level: string,
  { code, name: given }: Pick<AtlasEntity, 'code' | 'name'>,
): Definition {
  const { title, parameters, pages } = base;
  const name = orElse(cut(given, 190), code);
  const from = parameters.entity?.code ?? null;
  return {
    ...base,
    title: title.mode === 'auto' ? title : { ...title, text: joined(title.text, name) },
    parameters: { ...parameters, entity: { level, code } },
    pages: pages.map((page) => {
      const framed = new Set<Block>(framedMaps(page.blocks).framed);
      return {
        ...page,
        blocks: page.blocks.map((block) =>
          block.type === 'map' && framed.has(block)
            ? { ...block, extent: 'auto' as const }
            : movedBlock(block, from, code, name),
        ),
      };
    }),
  };
}

// ponytail: counted from the rows of a table in the densest grid, until a real atlas is measured.
const LINES: Record<PageShape, number> = { tall: 40, wide: 24, square: 24, strip: 8 };
export function capacityOf(format: FormatId): AtlasCapacity {
  const lines = LINES[shapeOfFormat(format)];
  return { summary: lines, index: lines, synthesis: lines };
}

const text = (id: string, role: 'title' | 'subtitle' | 'sources', slot: SlotId, words: string): Block => ({
  ...{ id, mode: 'locked', alt: null, group: null, type: 'text', role },
  placement: { mode: 'grid', slot, order: 0, span: null },
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
});

// The list is drawn: this is all that a screen reader is told of it. Whole lines, and where to find the others.
function toldList(name: string, { rows }: TypedTable): string {
  const lines = rows.map(([entity, page]) => `${entity}, page ${page}`);
  const told = (count: number) => {
    const left = lines.length - count;
    const rest = left > 0 ? [`et ${left} ${left > 1 ? 'autres' : 'autre'}, dans les signets`] : [];
    return `${name} : ${[...lines.slice(0, count), ...rest].join(' ; ')}`;
  };
  let count = lines.length;
  while (count > 0 && told(count).length > MAX_ALT) count--;
  return told(count);
}

// Free: the slots of the template would leave a third of the width empty, and too few rows.
function tableBlocks(format: FormatId, table: TypedTable, name: string, ranking: ServiceWords['ranking']) {
  const grid = gridOf(format, 'dense');
  const { cols, rows } = GRID_TEMPLATE.slots(format).banner;
  const last = grid.rows - 1;
  const count = table.rows.length;
  const caption = ranking && orElse(ranking.name, '');
  const free = (row: number, height: number, z: number) =>
    ({
      mode: 'free',
      slot: null,
      density: null,
      rect: rectOf(grid, { col: 0, row, cols, rows: height }),
      rotation: 0,
      z,
    }) as const;
  const block: Block = {
    ...{ id: 'table', mode: 'locked', group: null, type: 'table', title: caption || null },
    alt: ranking
      ? `${name}${caption ? `, ${caption}` : ''} : tableau de ${count} ${count > 1 ? 'lignes' : 'ligne'}`
      : toldList(name, table),
    placement: free(rows, (ranking ? last : grid.rows) - rows, 0),
    data: { from: 'table', table: table.id, columns: table.columns.map((_, i) => i) },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  };
  if (!ranking) return [block];
  const day = formatRange({ from: table.date, to: table.date });
  // Figures never go without their source. After the table, where it is read.
  const words = `Source : ${table.source} (données du ${day})`;
  return [block, { ...text('sources', 'sources', 'footer', words), placement: free(last, 1, 1) }];
}

const NAMES = { summary: 'Sommaire', index: 'Index', synthesis: 'Synthèse' };
const ENTITY = { name: 'Entité', kind: 'text' } as const;

function tableOf(page: Exclude<AtlasPage, { kind: 'entity' | 'cover' }>, words: ServiceWords): TypedTable {
  const { title, date, ranking } = words;
  const common = { id: 'rows', name: NAMES[page.kind] };
  if (page.kind !== 'synthesis')
    return {
      ...common,
      columns: [ENTITY, { name: 'Page', kind: 'number' }],
      rows: page.rows.map((row) => [cut(row.name, MAX_CELL), row.page]),
      ...{ source: title, date },
    };
  if (!ranking) throw new TypeError('a synthesis needs its indicator');
  return {
    ...common,
    // A text: it says when there is no value.
    columns: [{ name: 'Rang', kind: 'number' }, ENTITY, { name: 'Valeur', kind: 'text' }],
    rows: page.rows.map(({ rank, name, value }) => [
      rank,
      cut(name, MAX_CELL),
      value === null ? 'n.\u00a0d.' : formatNumber(value, { decimals: page.decimals, unit: ranking.unit }),
    ]),
    ...{ source: ranking.source, date: ranking.date },
  };
}

// The definition is accepted by the schema whatever the words. The dates are the caller's.
const boundedWords = ({ title, date, ranking }: ServiceWords): ServiceWords => ({
  title: orElse(cut(title, MAX_TITLE), 'Sans titre'),
  date,
  ranking: ranking && {
    ...ranking,
    name: cut(ranking.name, MAX_TITLE),
    source: orElse(cut(ranking.source, MAX_CELL), 'non précisée'),
  },
});

/** A page around those of the entities, with the look of the base: a title, and a table except on the cover. */
export function serviceDefinition(
  base: Definition,
  page: Exclude<AtlasPage, { kind: 'entity' }>,
  given: ServiceWords,
): Definition {
  const words = boundedWords(given);
  const { format, theme } = base.parameters;
  const start = newDefinition('page-1', format);
  const made = (name: string, tables: TypedTable[], blocks: Block[]): Definition => ({
    ...start,
    title: { mode: 'locked', text: name },
    parameters: { ...start.parameters, theme },
    template: { ...start.template, density: 'dense' },
    ...{ mentions: base.mentions, export: base.export, tables },
    pages: [{ id: 'page-1', grid: null, blocks }],
  });
  if (page.kind === 'cover') {
    const { volume, volumes } = page;
    const which = `Volume\u00a0${volume}\u00a0sur\u00a0${volumes}`;
    return made(
      volumes > 1 ? joined(words.title, which) : words.title,
      [],
      [
        text('title', 'title', 'hero', words.title),
        ...(volumes > 1 ? [text('volume', 'subtitle', 'main', which)] : []),
      ],
    );
  }
  const name = NAMES[page.kind];
  const table = tableOf(page, words);
  const ranking = page.kind === 'synthesis' ? words.ranking : null;
  return made(
    joined(words.title, name),
    [table],
    [text('title', 'title', 'banner', name), ...tableBlocks(format, table, name, ranking)],
  );
}

// An identifier has 64 characters at most, with its prefix.
const MAX_ID = 58;
function renamed(ids: readonly string[], page: number): (id: string) => string {
  const taken = new Set(ids.filter((id) => id.length <= MAX_ID));
  const names = new Map(
    ids.map((id, i) => {
      if (id.length <= MAX_ID) return [id, `p${page}-${id}`];
      let rank = i + 1;
      while (taken.has(`${rank}`)) rank++;
      taken.add(`${rank}`);
      return [id, `p${page}-${rank}`];
    }),
  );
  return (id) => names.get(id) ?? id;
}

/** With identifiers that no other page of the atlas has. */
export function numbered(document: ComputedDocument, page: number): ComputedDocument {
  const blockOf = renamed(
    document.pages.flatMap(({ blocks }) => blocks.map(({ id }) => id)),
    page,
  );
  const fileOf = renamed(
    document.files.map(({ id }) => id),
    page,
  );
  const linked = (content: ComputedBlock['content']): ComputedBlock['content'] => {
    if (content.kind === 'image') return { ...content, file: fileOf(content.file) };
    if (content.kind !== 'map') return content;
    const { pdf, svg } = content.files;
    return { ...content, files: { pdf: pdf && fileOf(pdf), svg: svg && fileOf(svg) } };
  };
  return {
    ...document,
    pages: document.pages.map((one) => ({
      ...one,
      blocks: one.blocks.map((block) => ({
        ...block,
        id: blockOf(block.id),
        content: linked(block.content),
      })),
    })),
    files: document.files.map((file) => ({ ...file, id: fileOf(file.id) })),
  };
}
