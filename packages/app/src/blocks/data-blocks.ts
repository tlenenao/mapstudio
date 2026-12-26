import {
  type Block,
  type BlockOf,
  blocksOfSlot,
  type DataRequest,
  type Definition,
  type GroupBy,
  type Indicator,
  neutralOptions,
  neutralRequest,
  pageOf,
  type SlotId,
  type SplitBy,
  slotFor,
  templateIn,
} from '@mapstudio/core';
import { type DataBlock, isData } from '../data/bindings.ts';
import { insertBlock } from '../editor/placement.ts';

export type WrittenRole = BlockOf<'text'>['role'];
export const refOf = ({ id, version }: Indicator) => `${id}@${version}`;

function groupFor({ dimensions: [dimension], date }: Indicator): GroupBy {
  if (dimension) return { kind: 'dimension', dimension: dimension.id, limit: 10 };
  return date ? { kind: 'time', unit: 'month' } : { kind: 'none' };
}

export function dataBlock(type: DataBlock['type'], id: string, indicator: Indicator): DataBlock {
  const common = { id, mode: 'auto', alt: null } as const;
  const bound = (groupBy: GroupBy) => ({
    from: 'catalogue' as const,
    request: { indicator: refOf(indicator), groupBy, compare: 'none' as const, ...neutralRequest() },
  });
  // The rank is given on insertion.
  const placed = (slot: SlotId) => ({ placement: { mode: 'grid' as const, slot, order: 0, span: null } });
  if (type === 'table')
    return {
      ...{ ...common, ...placed('main'), type, title: null },
      decor: { bars: true, arrows: false, heat: false, sparkline: false },
      data: bound(groupFor(indicator)),
    };
  return type === 'kpi'
    ? {
        ...{ ...common, ...placed('hero'), type, kind: 'figure', target: null, label: null },
        data: bound({ kind: 'none' }),
      }
    : {
        ...common,
        ...placed('main'),
        ...{ type, kind: 'bar', title: null, options: neutralOptions() },
        data: bound(groupFor(indicator)),
      };
}

const SLOTS: Record<WrittenRole, SlotId> = {
  ...{ overline: 'banner', title: 'banner', subtitle: 'banner', standfirst: 'banner' },
  ...{ body: 'main', quote: 'main', takeaways: 'side', note: 'footer', sources: 'footer' },
  ...{ summary: 'main', method: 'main' },
};
const AUTO: readonly WrittenRole[] = ['takeaways', 'summary', 'method'];
export const emptyText = (role: WrittenRole, id: string): Block => ({
  // Those come from the data and the pages. The others are written by the author, who may ask for the automatic one.
  ...{ id, type: 'text', role, mode: AUTO.includes(role) ? 'auto' : 'locked', alt: null, text: [] },
  placement: { mode: 'grid', slot: SLOTS[role], order: 0, span: null },
});
/** Those that the page can write from its facts. */
export const canBeAuto = (block: Block): block is BlockOf<'text'> =>
  block.type === 'text' && ['title', 'subtitle', 'takeaways'].includes(block.role);
export const isAutoText = (block: Block): boolean => canBeAuto(block) && block.mode === 'auto';
/** Of the whole document: its pages, or its indicators. Never written by hand: it then becomes a plain text. */
export const isListing = (block: Block): boolean =>
  block.type === 'text' && (block.role === 'summary' || block.role === 'method');

/** At the end of the slot where the template expects it, or of its own. */
export function append(draft: Definition, block: Block, at = 0): void {
  const { placement } = block;
  if (placement.mode !== 'grid') return;
  const page = pageOf(draft, at);
  const template = templateIn(draft);
  const slot = template.wants.length > 0 ? slotFor(template, block, page.blocks) : placement.slot;
  const order = blocksOfSlot(page, slot).length;
  insertBlock(draft, { ...block, placement: { ...placement, slot, order } }, at);
}

/** Automatic: the composition writes their text from the data of the page. */
export function addSources(draft: Definition, id: string, page = 0): void {
  const sources: Block = {
    ...{ id, type: 'text', role: 'sources', mode: 'auto', alt: null, text: [] },
    placement: { mode: 'grid', slot: 'footer', order: 0, span: null },
  };
  append(draft, sources, page);
}

/** The page composes their text: what is typed there would not be shown. */
export const isAutoSources = (block: Block): boolean =>
  block.type === 'text' && block.role === 'sources' && block.mode === 'auto';
/** Placed or not: without room on the page, a second one would change nothing. */
export const hasAutoSources = (definition: Definition, page = 0): boolean =>
  pageOf(definition, page).blocks.some(isAutoSources);

/** With the sources, when it is the first one: the author may have removed them since. */
export function insertData(draft: Definition, block: DataBlock, sourcesId: string, page = 0): void {
  const alone = !pageOf(draft, page).blocks.some(
    (other) => isData(other) || (other.type === 'text' && other.role === 'sources'),
  );
  append(draft, block, page);
  if (alone) addSources(draft, sourcesId, page);
}

const idOf = (ref: string) => ref.slice(0, ref.lastIndexOf('@'));
/** The version offered, when it was published after this one. */
export const newerOf = (ref: string, offered: readonly Indicator[]): Indicator | undefined =>
  offered.find(({ id, version }) => id === idOf(ref) && version > Number(ref.slice(id.length + 1)));
/** Everything that a block names, at once: one step to undo. */
export function updateIndicators(data: DataRequest, offered: readonly Indicator[]): void {
  const main = newerOf(data.indicator, offered);
  if (main) changeIndicator(data, main);
  data.with = data.with.map((ref) => {
    const newer = newerOf(ref, offered);
    return newer ? refOf(newer) : ref;
  });
}

/** Whether it can be cut that way. */
export const knows = ({ date, dimensions }: Indicator, by: GroupBy | SplitBy): boolean =>
  by.kind === 'none' ||
  (by.kind === 'time' ? date !== null : dimensions.some(({ id }) => id === by.dimension));

// Two groupings must not share it.
const fieldOf = ({ dimensions }: Indicator, by: GroupBy | SplitBy) =>
  by.kind === 'dimension' ? dimensions.find(({ id }) => id === by.dimension)?.field : by.kind;
/** Whether the groups can be cut again that way. */
export const canSplit = (indicator: Indicator, groupBy: GroupBy, by: SplitBy): boolean =>
  groupBy.kind !== 'none' && knows(indicator, by) && fieldOf(indicator, by) !== fieldOf(indicator, groupBy);

/** Without what the client would refuse for these groups. */
export function tidy(data: DataRequest, indicator: Indicator): void {
  const { groupBy, splitBy } = data;
  const { kind } = indicator.measure;
  if (splitBy && !canSplit(indicator, groupBy, splitBy)) data.splitBy = null;
  if (!['count', 'sum'].includes(kind)) data.normaliseBy = null;
  if (groupBy.kind === 'none' || ['count', 'distinct', 'rate'].includes(kind)) data.spread = false;
}

/** Keeps what the new groups can still answer. */
export function changeGrouping(data: DataRequest, groupBy: GroupBy, indicator: Indicator): void {
  const zoningOf = (by: GroupBy) =>
    by.kind === 'dimension' ? indicator.dimensions.find(({ id }) => id === by.dimension)?.zoning : null;
  const zoning = zoningOf(data.groupBy);
  // What enters a definition is frozen.
  data.groupBy = { ...groupBy };
  tidy(data, indicator);
  // A denominator belongs to a zoning.
  if (zoningOf(groupBy) !== zoning) data.normaliseBy = null;
}

/** Keeps what the new indicator can still answer. */
export function changeIndicator(data: DataRequest, indicator: Indicator): void {
  data.indicator = refOf(indicator);
  data.with = data.with.filter((ref) => idOf(ref) !== indicator.id);
  if (!knows(indicator, data.groupBy)) {
    data.groupBy = groupFor(indicator);
    // They were chosen for the groups of before: nothing says that they have the new ones.
    data.with = [];
  }
  const { date, references, entityFields } = indicator;
  const { entity, reference } = data;
  tidy(data, indicator);
  if (!date) data.compare = 'none';
  // Those of the page stay: the block says that it cannot follow them.
  if (entity && !Object.hasOwn(entityFields, entity.level)) delete data.entity;
  if (!references.some(({ id }) => id === reference)) data.reference = null;
}
