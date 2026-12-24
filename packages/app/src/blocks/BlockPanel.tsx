import type { Indicator } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { VersionState } from '../data/useBlockData.ts';
import type { BlockData } from '../page/content.ts';
import { ChartPanel } from './ChartPanel.tsx';
import type { Edit } from './DataFields.tsx';
import type { DataBlock } from './data-blocks.ts';
import { KpiPanel } from './KpiPanel.tsx';

export type BlockPanelProps = {
  block: DataBlock;
  data: BlockData | null;
  // Those that the settings offer.
  indicators: readonly Indicator[];
  // By reference, those that the page names.
  versions: ReadonlyMap<string, VersionState>;
  timeZone: string;
  edit: Edit;
};
export function BlockPanel({ block, ...shared }: BlockPanelProps): ReactNode {
  return block.type === 'kpi' ? (
    <KpiPanel block={block} {...shared} />
  ) : (
    <ChartPanel block={block} {...shared} />
  );
}
