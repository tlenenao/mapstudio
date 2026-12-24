import type { BlockOf, Indicator } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { DataFields, type Edit, WordFields } from './DataFields.tsx';

export function KpiPanel({
  block,
  data,
  indicators,
  timeZone,
  edit,
}: {
  block: BlockOf<'kpi'>;
  data: BlockData | null;
  indicators: readonly Indicator[];
  timeZone: string;
  edit: Edit;
}): ReactNode {
  return (
    <>
      <DataFields data={block.data} indicators={indicators} timeZone={timeZone} edit={edit} grouped={false} />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
