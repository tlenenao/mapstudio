import {
  type Block,
  type ChartKind,
  type Definition,
  neutralOptions,
  newDefinition,
  newMapBlock,
} from '@mapstudio/core';
import { blockOf } from '../editor/announce.ts';
import { attachBlock } from '../editor/free.ts';

export type Tab = 'layout' | 'chart' | 'map' | 'text' | 'export';

/** The forms that draw the icon of their options. */
const WITH_ICON: readonly ChartKind[] = ['ranking', 'pictograms'];

/** Those that have something to set. `block` null: the page. */
export function tabsOf(block: Block | null): readonly Tab[] {
  if (!block) return ['text', 'export'];
  if (block.type === 'map') return ['layout', 'map'];
  return block.type === 'chart' && WITH_ICON.includes(block.kind) ? ['layout', 'chart'] : ['layout'];
}

type Part = { path: string; holder: object; neutral: object };
/** What only this mode writes, beside what the simple mode writes there. New objects each time: they go in a draft. */
function partsOf(definition: Definition, tab: Tab, block: Block | null): Part[] {
  if (!block) {
    const { mentions, export: sent } = newDefinition('page');
    if (tab === 'text') return [{ path: '/mentions', holder: definition.mentions, neutral: mentions }];
    if (tab !== 'export') return [];
    return [{ path: '/export', holder: definition.export, neutral: { bleed: sent.bleed } }];
  }
  if (tab === 'chart' && block.type === 'chart')
    return [{ path: '/options', holder: block.options, neutral: { icon: neutralOptions().icon } }];
  if (tab !== 'map' || block.type !== 'map') return [];
  const { rotation, link, decor } = newMapBlock(block.id, block.placement);
  const { scaleBar, north, locator } = decor;
  return [
    { path: '', holder: block, neutral: { rotation, link } },
    { path: '/decor', holder: block.decor, neutral: { scaleBar, north, locator } },
  ];
}

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const targetOf = (definition: Definition, id: string | null) =>
  id === null ? null : blockOf(definition, id);

/** What differs from what the simple mode would write: pointers from the block, or from the definition. */
export function advancedPaths(definition: Definition, tab: Tab, id: string | null): string[] {
  const block = targetOf(definition, id);
  if (block === undefined) return [];
  if (tab === 'layout') return block?.placement.mode === 'free' ? ['/placement'] : [];
  return partsOf(definition, tab, block).flatMap(({ path, holder, neutral }) => {
    const values = new Map(Object.entries(holder));
    return Object.entries(neutral).flatMap(([key, value]) =>
      isSame(values.get(key), value) ? [] : [`${path}/${key}`],
    );
  });
}
/** Of all its tabs. */
export const countOf = (definition: Definition, id: string | null): number =>
  tabsOf(targetOf(definition, id) ?? null).flatMap((tab) => advancedPaths(definition, tab, id)).length;

export function resetTab(draft: Definition, tab: Tab, id: string | null): void {
  const block = targetOf(draft, id);
  if (block === undefined) return;
  if (tab === 'layout' && block?.placement.mode === 'free')
    attachBlock(draft, block.id, block.placement.slot ?? 'main', Number.POSITIVE_INFINITY);
  for (const { holder, neutral } of partsOf(draft, tab, block)) Object.assign(holder, neutral);
}
