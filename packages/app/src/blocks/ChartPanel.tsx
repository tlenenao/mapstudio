import type { BlockOf } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import type { OfPage } from './advice.ts';
import { DataFields, OtherFields, type SettingsProps, WordFields } from './DataFields.tsx';
import type { SpaceOf } from './FormFields.tsx';

/** What the fields of a chart need beside those of every block. */
export type ChartSettings = {
  // On demand, and there before this panel is shown.
  choices: typeof import('./choices.ts');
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
  ChartSettings & {
    block: BlockOf<'chart'>;
    data: BlockData | null;
  }): ReactNode {
  const { edit, indicators } = settings;
  return (
    <>
      <FormFields {...{ block, data, indicators, page, look, spaceOf, edit }} />
      <DataFields data={block.data} {...settings} grouped />
      <RequestFields data={block.data} {...settings} />
      <OtherFields data={block.data} {...settings} />
      <ChartOptionsFields {...{ block, data, spaceOf, edit }} />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
