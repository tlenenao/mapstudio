import {
  type Block,
  type BlockOf,
  type Definition,
  isAxisIgnored,
  neutralOptions,
  newDefinition,
  newMapBlock,
  PANELS,
  pageOf,
  WITH_AXIS,
  WITH_ICON,
  WITH_LABELS,
} from '@mapstudio/core';
import { isData } from '../data/bindings.ts';
import { blockOf } from '../editor/announce.ts';
import { attachBlock } from '../editor/free.ts';

export type Tab = 'layout' | 'data' | 'chart' | 'map' | 'text' | 'export';

/** Those that have something to set. `block` null: the page. */
export function tabsOf(block: Block | null): readonly Tab[] {
  if (!block) return ['layout', 'text', 'export'];
  if (block.type === 'map') return ['layout', 'map'];
  return [
    'layout',
    // Nothing to compute in a typed table.
    ...(isData(block) && block.data.from !== 'table' ? ['data' as const] : []),
    ...(block.type === 'chart' && Object.keys(neutralIn(block)).length > 0 ? ['chart' as const] : []),
  ];
}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Small charts write no value. */
export const hasLabels = ({ kind, options }: Pick<BlockOf<'chart'>, 'kind' | 'options'>): boolean =>
  WITH_LABELS.includes(kind) && !(options.multiples && PANELS.includes(kind));
/** What the form uses: the rest waits for a form that does. The ends of an axis that it does not follow are told. */
const neutralIn = ({ kind, options }: BlockOf<'chart'>) => {
  const { icon, axis, labels } = neutralOptions();
  return {
    ...(WITH_ICON.includes(kind) && { icon }),
    ...((WITH_AXIS.includes(kind) || isAxisIgnored(kind, options)) && { axis }),
    ...(hasLabels({ kind, options }) && { labels }),
  };
};
type Part = { path: string; holder: object; neutral: object };
/** What only this mode writes, beside what the simple mode writes there. New objects each time: they go in a draft. */
function partsOf(definition: Definition, tab: Tab, block: Block | null, page: number): Part[] {
  if (!block) {
    if (tab === 'layout') return [{ path: '', holder: pageOf(definition, page), neutral: { grid: null } }];
    const { mentions, export: sent } = newDefinition('page');
    if (tab === 'text') return [{ path: '/mentions', holder: definition.mentions, neutral: mentions }];
    if (tab !== 'export') return [];
    return [{ path: '/export', holder: definition.export, neutral: { bleed: sent.bleed } }];
  }
  if (tab === 'data' && isData(block) && block.data.from === 'catalogue')
    return [{ path: '/data/request', holder: block.data.request, neutral: { filter: null } }];
  if (tab === 'chart' && block.type === 'chart')
    return [{ path: '/options', holder: block.options, neutral: neutralIn(block) }];
  if (tab !== 'map' || block.type !== 'map') return [];
  const { rotation, link, decor } = newMapBlock(block.id, block.placement);
  const { scaleBar, north, locator } = decor;
  return [
    { path: '', holder: block, neutral: { rotation, link } },
    { path: '/decor', holder: block.decor, neutral: { scaleBar, north, locator } },
  ];
}

const changedIn = ({ path, holder, neutral }: Part): string[] => {
  const values = new Map(Object.entries(holder));
  return Object.entries(neutral).flatMap(([key, value]) =>
    isSame(values.get(key), value) ? [] : [`${path}/${key}`],
  );
};
const targetOf = (definition: Definition, id: string | null) =>
  id === null ? null : blockOf(definition, id);

/** What differs from what the simple mode would write: pointers from the block, or from the page and the definition. */
export function advancedPaths(definition: Definition, tab: Tab, id: string | null, page = 0): string[] {
  const block = targetOf(definition, id);
  if (block === undefined) return [];
  if (tab === 'layout' && block) return block.placement.mode === 'free' ? ['/placement'] : [];
  // It gives way to an indicator, chosen in the settings of the block.
  if (tab === 'data' && block && isData(block) && block.data.from === 'own') return ['/data'];
  return partsOf(definition, tab, block, page).flatMap(changedIn);
}
/** Of all its tabs. */
export const countOf = (definition: Definition, id: string | null, page = 0): number =>
  tabsOf(targetOf(definition, id) ?? null).flatMap((tab) => advancedPaths(definition, tab, id, page)).length;

export function resetTab(draft: Definition, tab: Tab, id: string | null, page = 0): void {
  const block = targetOf(draft, id);
  if (block === undefined) return;
  if (tab === 'layout' && block?.placement.mode === 'free')
    attachBlock(draft, block.id, block.placement.slot ?? 'main', Number.POSITIVE_INFINITY);
  for (const { holder, neutral } of partsOf(draft, tab, block, page)) Object.assign(holder, neutral);
}
