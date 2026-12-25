import type { BlockOf } from '@mapstudio/core';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { otherTexts as own } from '../texts/others.ts';
import styles from './choices.module.css';
import { DataFields, OtherFields, type SettingsProps, WordFields } from './DataFields.tsx';
import { RequestFields } from './RequestFields.tsx';

type Decor = keyof BlockOf<'table'>['decor'];

export function TablePanel({
  block,
  data,
  ...settings
}: SettingsProps & { block: BlockOf<'table'>; data: BlockData | null }): ReactNode {
  const { edit } = settings;
  const request = block.data.from === 'catalogue' ? block.data.request : null;
  const needs = [
    ...(block.decor.arrows && request?.compare === 'none' ? [own.decorNeeds.arrows] : []),
    ...(block.decor.sparkline && request?.splitBy?.kind !== 'time' ? [own.decorNeeds.sparkline] : []),
  ];
  return (
    <>
      <DataFields data={block.data} {...settings} grouped />
      <RequestFields data={block.data} {...settings} />
      <OtherFields data={block.data} {...settings} />
      <fieldset className={styles.group}>
        <legend className={styles.label}>{own.decor}</legend>
        {(Object.entries(own.decors) as [Decor, string][]).map(([name, label]) => (
          <label key={name} className={styles.check}>
            <input
              type="checkbox"
              checked={block.decor[name]}
              onChange={({ target }) =>
                edit((block) => {
                  if (block.type === 'table') block.decor[name] = target.checked;
                })
              }
            />
            {label}
          </label>
        ))}
        {/* Always mounted: a region added with its text may not be announced. */}
        <p role="status" className={styles.note}>
          {needs.join(' ')}
        </p>
      </fieldset>
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
