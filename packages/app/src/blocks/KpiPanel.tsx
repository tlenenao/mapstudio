import type { BlockOf, Indicator } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { VersionState } from '../data/useBlockData.ts';
import type { BlockData } from '../page/content.ts';
import { DataFields, type Edit, WordFields } from './DataFields.tsx';

export function KpiPanel({
  block,
  data,
  indicators,
  versions,
  timeZone,
  edit,
}: {
  block: BlockOf<'kpi'>;
  data: BlockData | null;
  indicators: readonly Indicator[];
  versions: ReadonlyMap<string, VersionState>;
  timeZone: string;
  edit: Edit;
}): ReactNode {
  return (
    <>
      <DataFields
        data={block.data}
        indicators={indicators}
        versions={versions}
        timeZone={timeZone}
        edit={edit}
        grouped={false}
      />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
