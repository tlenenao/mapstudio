import { memo } from 'react';
import { shallow } from 'zustand/shallow';
import type { DataBlock } from '../data/bindings.ts';
import type { BlockData } from '../page/content.ts';
import { ChartPanel, type ChartSettings } from './ChartPanel.tsx';
import type { SettingsProps } from './DataFields.tsx';
import { KpiPanel } from './KpiPanel.tsx';

type BlockPanelProps = SettingsProps & {
  block: DataBlock;
  data: BlockData | null;
  /** Null for a key figure. */
  chart: ChartSettings | null;
  /** How many forms are loaded, tables and key figures too: the panel reads them, and a file may come late. */
  forms: number;
};
// The place of the block changes at each press of an arrow, and shows nowhere here.
const isSame = (before: BlockPanelProps, after: BlockPanelProps) =>
  shallow({ ...before, block: null, chart: null }, { ...after, block: null, chart: null }) &&
  shallow(before.chart, after.chart) &&
  shallow({ ...before.block, placement: null }, { ...after.block, placement: null });
export const BlockPanel = memo(function BlockPanel({ block, forms: _, chart, ...shared }: BlockPanelProps) {
  if (block.type === 'kpi') return <KpiPanel block={block} {...shared} />;
  if (!chart) return null;
  const { others, ...forChart } = chart;
  if (block.type === 'chart') return <ChartPanel block={block} {...shared} {...forChart} />;
  return others && <others.TablePanel block={block} {...shared} />;
}, isSame);
