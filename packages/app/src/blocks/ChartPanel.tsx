import type { BlockOf } from '@mapstudio/core';
import { type ReactNode, useState } from 'react';
import type { BlockData } from '../page/content.ts';
import type { OfPage } from './advice.ts';
import { DataFields, OtherFields, type SettingsProps, WordFields } from './DataFields.tsx';
import type { SpaceOf } from './FormFields.tsx';

/** What the fields of a chart need beside those of every block. */
export type ChartSettings = {
  // On demand, and there before this panel is shown.
  choices: typeof import('./choices.ts');
  /** For a table only. */
  others: typeof import('./others.ts') | null;
  page: OfPage;
  /** What changes the colours of the page. */
  look: string;
  spaceOf: SpaceOf;
};

export function ChartPanel({
  block,
  data,
  choices: { ChartOptionsFields, FormFields, RequestFields },
  page,
  look,
  spaceOf,
  ...settings
}: SettingsProps &
  Omit<ChartSettings, 'others'> & {
    block: BlockOf<'chart'>;
    data: BlockData | null;
  }): ReactNode {
  const { edit, indicators, zonings } = settings;
  const [isAiming, setAiming] = useState(false);
  return (
    <>
      <FormFields
        {...{ block, data, indicators, zonings, page, look, spaceOf, edit }}
        onAim={() => setAiming(true)}
      />
      <DataFields data={block.data} {...settings} grouped />
      <RequestFields data={block.data} {...settings} />
      <OtherFields data={block.data} {...settings} />
      <ChartOptionsFields {...{ block, data, spaceOf, edit, isAiming }} />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
