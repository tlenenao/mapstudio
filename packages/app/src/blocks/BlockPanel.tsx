import type { Indicator } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { ChartPanel } from './ChartPanel.tsx';
import type { Edit } from './DataFields.tsx';
import type { DataBlock } from './data-blocks.ts';
import { KpiPanel } from './KpiPanel.tsx';

export type BlockPanelProps = {
  block: DataBlock;
  data: BlockData | null;
  indicators: readonly Indicator[];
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
