import { type AppSettings, type Block, type Indicator, withoutInvisible } from '@mapstudio/core';
import { refOf } from '../blocks/data-blocks.ts';
import { isData } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { nameOf } from '../editor/announce.ts';

/** What tells the name of a block. */
export type Names = {
  settings: Pick<AppSettings, 'indicators' | 'thresholds'>;
  // The indicators that the blocks name and that are no longer offered, as for the panels.
  versions?: ReadonlyMap<string, VersionState>;
};

export const offered = (ref: string, { settings }: Names) =>
  settings.indicators.find((one) => refOf(one) === ref);
export function indicatorOf(ref: string, tools: Names): Indicator | undefined {
  const version = tools.versions?.get(ref);
  return offered(ref, tools) ?? (version?.status === 'ready' ? version.indicator : undefined);
}
export const clean = (text: string) => withoutInvisible(text).replace(/\s+/g, ' ').trim();
// Without words that can be seen, a block of data is called by its indicator.
export function named(block: Block, tools: Names): string {
  const bare: Block = JSON.parse(
    JSON.stringify(block, (_, value) => (typeof value === 'string' ? clean(value) : value)),
  );
  if (!isData(bare) || bare.data.from !== 'catalogue') return nameOf(bare);
  const name = clean(indicatorOf(bare.data.request.indicator, tools)?.name ?? '');
  return nameOf(
    bare.type === 'kpi' ? { ...bare, label: bare.label || name } : { ...bare, title: bare.title || name },
  );
}
