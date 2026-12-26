import { type BlockOf, type ChartOptions, WITH_AXIS, WITH_ICON } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import { type ReactNode, useId } from 'react';
import { blockOf } from '../editor/announce.ts';
import { IconPicker } from '../icons/IconPicker.tsx';
import { Committed } from '../map/Committed.tsx';
import { decimal, numberIn } from '../numbers.ts';
import { chartTabTexts as say } from '../texts/chart-tab.ts';
import { panelTexts } from '../texts/map-panel.ts';
import type { Change } from './AdvancedPanel.tsx';
import styles from './advanced.module.css';
import { hasLabels } from './defaults.ts';

const MAX_TITLE = 80;

/** On demand: the pictograms have their search, and few charts need any of this. */
export function ChartTab({ block, change }: { block: BlockOf<'chart'>; change: Change }): ReactNode {
  const id = useId();
  const { kind, options } = block;
  const { axis } = options;
  const edit = (label: string, recipe: (options: ChartOptions) => void) =>
    change(label, (draft) => {
      const target = blockOf(draft, block.id);
      if (target?.type === 'chart') recipe(target.options);
    });
  const end = (key: 'from' | 'to') => (
    <Committed
      label={say.axis[key]}
      value={axis[key] === null ? '' : decimal(axis[key])}
      check={(text) => {
        if (text.trim() === '') return null;
        const number = numberIn(text);
        if (number === null) return say.axis.number;
        const [from, to] = key === 'from' ? [number, axis.to] : [axis.from, number];
        return from !== null && to !== null && from >= to ? say.axis.order : null;
      }}
      onCommit={(text) =>
        edit(say.steps.axis, (target) => {
          target.axis[key] = numberIn(text);
        })
      }
    />
  );
  const hasAxis = WITH_AXIS.includes(kind) && !(kind === 'line' && options.multiples);
  return (
    <>
      {hasAxis && (
        <fieldset className={styles.group}>
          <legend>{kind === 'line' ? say.axis.title : say.axis.across}</legend>
          {end('from')}
          {end('to')}
          <p>{say.axis.hint}</p>
          <Committed
            label={say.axis.name}
            value={axis.title ?? ''}
            check={(text) => (text.length > MAX_TITLE ? panelTexts.tooLong(MAX_TITLE) : null)}
            onCommit={(text) =>
              edit(say.steps.axis, (target) => {
                target.axis.title = text.trim() || null;
              })
            }
          />
        </fieldset>
      )}
      {hasLabels(block) && (
        <Select
          label={say.labels.title}
          value={options.labels}
          options={(['auto', 'all', 'none'] as const).map((value) => ({ value, label: say.labels[value] }))}
          onChange={(labels) =>
            edit(say.steps.labels, (target) => {
              target.labels = labels;
            })
          }
        />
      )}
      {WITH_ICON.includes(kind) && (
        <section aria-labelledby={id} className={styles.group}>
          <h3 id={id}>{say.icon.title}</h3>
          {options.icon === null && <p>{say.icon.none}</p>}
          <IconPicker
            value={options.icon ?? ''}
            onChange={(icon) =>
              edit(say.steps.icon, (target) => {
                target.icon = icon;
              })
            }
          />
        </section>
      )}
    </>
  );
}
