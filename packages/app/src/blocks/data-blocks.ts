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
} from '@mapstudio/core';
import { insertBlock } from '../editor/placement.ts';

export type DataBlock = BlockOf<'kpi' | 'chart'>;
export type WrittenRole = Extract<BlockOf<'text'>['role'], 'title' | 'subtitle' | 'body'>;
export const refOf = ({ id, version }: Indicator) => `${id}@${version}`;

function groupFor({ dimensions: [dimension], date }: Indicator): GroupBy {
  if (dimension) return { kind: 'dimension', dimension: dimension.id, limit: 10 };
  return date ? { kind: 'time', unit: 'month' } : { kind: 'none' };
}

export function dataBlock(type: DataBlock['type'], id: string, indicator: Indicator): DataBlock {
  const common = { id, mode: 'auto', alt: null } as const;
  const bound = (groupBy: GroupBy): DataBlock['data'] => ({
    from: 'catalogue',
    request: { indicator: refOf(indicator), groupBy, compare: 'none', ...neutralRequest() },
  });
  // The rank is given on insertion.
  const placed = (slot: SlotId) => ({ placement: { mode: 'grid' as const, slot, order: 0, span: null } });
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

export const emptyText = (role: WrittenRole, id: string): Block => ({
  ...{ id, type: 'text', role, mode: 'locked', alt: null, text: [] },
  placement: { mode: 'grid', slot: role === 'body' ? 'main' : 'banner', order: 0, span: null },
});

/** At the end of its slot. */
export function append(draft: Definition, block: Block): void {
  const { placement } = block;
  if (placement.mode !== 'grid') return;
  const order = blocksOfSlot(pageOf(draft), placement.slot).length;
  insertBlock(draft, { ...block, placement: { ...placement, order } });
}

/** Automatic: the composition writes their text from the data of the page. */
export function addSources(draft: Definition, id: string): void {
  append(draft, {
    ...{ id, type: 'text', role: 'sources', mode: 'auto', alt: null, text: [] },
    placement: { mode: 'grid', slot: 'footer', order: 0, span: null },
  });
}

/** The page composes their text: what is typed there would not be shown. */
export const isAutoSources = (block: Block): boolean =>
  block.type === 'text' && block.role === 'sources' && block.mode === 'auto';
/** Placed or not: without room on the page, a second one would change nothing. */
export const hasAutoSources = (definition: Definition): boolean =>
  pageOf(definition).blocks.some(isAutoSources);

/** With the sources, when it is the first one: the author may have removed them since. */
export function insertData(draft: Definition, block: DataBlock, sourcesId: string): void {
  const alone = !pageOf(draft).blocks.some(
    (other) =>
      other.type === 'kpi' || other.type === 'chart' || (other.type === 'text' && other.role === 'sources'),
  );
  append(draft, block);
  if (alone) addSources(draft, sourcesId);
}

/** Keeps what the new indicator can still answer. No field of the panel could take the rest away. */
export function changeIndicator(data: DataRequest, indicator: Indicator): void {
  const { dimensions, date, measure, references } = indicator;
  const has = (by: GroupBy) =>
    by.kind === 'none' ||
    (by.kind === 'time' ? date !== null : dimensions.some(({ id }) => id === by.dimension));
  // What two groupings must not share.
  const fieldOf = (by: GroupBy) =>
    by.kind === 'dimension' ? dimensions.find(({ id }) => id === by.dimension)?.field : by.kind;
  data.indicator = refOf(indicator);
  if (!has(data.groupBy)) {
    data.groupBy = groupFor(indicator);
    // They were chosen for the groups of before: nothing says that they have the new ones.
    data.with = [];
  }
  const { groupBy, splitBy } = data;
  if (splitBy && (groupBy.kind === 'none' || !has(splitBy) || fieldOf(splitBy) === fieldOf(groupBy)))
    data.splitBy = null;
  if (data.with.some((ref) => ref.startsWith(`${indicator.id}@`)))
    data.with = data.with.filter((ref) => !ref.startsWith(`${indicator.id}@`));
  if (!references.some(({ id }) => id === data.reference)) data.reference = null;
  if (groupBy.kind === 'none' || ['count', 'distinct', 'rate'].includes(measure.kind)) data.spread = false;
  if (!date) data.compare = 'none';
}
