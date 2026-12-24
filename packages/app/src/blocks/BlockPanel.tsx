import type { Indicator } from '@mapstudio/core';
import { memo } from 'react';
import { shallow } from 'zustand/shallow';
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
  /** How many forms of chart are loaded: the panel reads their list, which grows when a file comes late. */
  forms: number;
};
// The place of the block changes at each press of an arrow, and shows nowhere here.
const isSame = (before: BlockPanelProps, after: BlockPanelProps) =>
  shallow({ ...before, block: null }, { ...after, block: null }) &&
  shallow({ ...before.block, placement: null }, { ...after.block, placement: null });
export const BlockPanel = memo(function BlockPanel({ block, ...shared }: BlockPanelProps) {
  return block.type === 'kpi' ? (
    <KpiPanel block={block} {...shared} />
  ) : (
    <ChartPanel block={block} {...shared} />
  );
}, isSame);
