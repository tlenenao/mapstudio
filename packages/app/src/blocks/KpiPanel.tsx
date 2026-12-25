import type { BlockOf } from '@mapstudio/core';
import type { ReactNode } from 'react';
import { OnDemand } from '../OnDemand.tsx';
import type { BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { DataFields, type SettingsProps, WordFields } from './DataFields.tsx';

const loadChoices = () => import('./choices.ts');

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
      {/* Last: the fields above can be used while it comes, and do not move. */}
      <OnDemand load={loadChoices} notLoaded={texts.blocks.notLoaded}>
        {({ FigureFields }) => <FigureFields {...{ block, data, ...settings }} />}
      </OnDemand>
    </>
  );
}
