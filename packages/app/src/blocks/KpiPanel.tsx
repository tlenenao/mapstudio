import type { BlockOf } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { DataFields, type SettingsProps, WordFields } from './DataFields.tsx';

export function KpiPanel({
  block,
  data,
  ...settings
}: SettingsProps & {
  block: BlockOf<'kpi'>;
  data: BlockData | null;
}): ReactNode {
  return (
    <>
      <DataFields data={block.data} {...settings} grouped={false} />
      <WordFields block={block} data={data} edit={settings.edit} />
    </>
  );
}
