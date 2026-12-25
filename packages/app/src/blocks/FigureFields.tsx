import { type BlockOf, figureProblem, requestFor } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { type BlockData, inputIn, shownIn } from '../data/bindings.ts';
import { chartTexts as say } from '../texts/charts.ts';
import { otherTexts as own } from '../texts/others.ts';
import { sentence, texts } from '../texts.ts';
import { TargetFields } from './ChartOptionsFields.tsx';
import type { SettingsProps } from './DataFields.tsx';
import { refOf } from './data-blocks.ts';

type Figure = BlockOf<'kpi'>['kind'];

/** What is drawn beside a key figure. */
export function FigureFields({
  block,
  data,
  indicators,
  versions,
  edit,
}: Pick<SettingsProps, 'indicators' | 'versions' | 'edit'> & {
  block: BlockOf<'kpi'>;
  data: BlockData | null;
}): ReactNode {
  const { kind, target } = block;
  const ref = block.data.from === 'catalogue' ? block.data.request.indicator : '';
  const version = versions.get(ref);
  const indicator =
    indicators.find((one) => refOf(one) === ref) ??
    (version?.status === 'ready' ? version.indicator : undefined);
  // One point for each month, or for what the indicator has.
  const time = indicator && requestFor('over-time', null, indicator)?.groupBy;
  const loaded = shownIn(data);
  const found = loaded ? figureProblem(kind, inputIn(block, loaded)) : null;
  // Until the page has loaded it, there is nothing to correct.
  const problem = found === 'not-loaded' ? null : found;
  return (
    <>
      <Select<Figure>
        label={own.show}
        value={kind}
        options={(Object.entries(own.figures) as [Figure, string][]).map(([value, label]) => ({
          ...{ value, label },
          isDisabled: value === 'sparkline' && !time && kind !== 'sparkline',
        }))}
        onChange={(kind) =>
          edit((block) => {
            if (block.type !== 'kpi') return;
            block.kind = kind;
            if (block.data.from === 'catalogue')
              block.data.request.groupBy = kind === 'sparkline' && time ? time : { kind: 'none' };
          })
        }
        description={[
          time || !indicator ? '' : say.impossible(`${own.figures.sparkline} :`, say.obstacles['no-date']),
          problem === 'needs-target'
            ? own.needsTarget
            : problem && `${sentence(texts.blocks.problems[problem])}.`,
          problem === 'not-enough-points' && say.fixes.longer,
        ]
          .filter(Boolean)
          .join('\n')}
      />
      {(kind !== 'figure' && kind !== 'sparkline') || target ? (
        <TargetFields
          target={target}
          onChange={(target, field) =>
            edit((block) => {
              if (block.type === 'kpi') block.target = target;
            }, field)
          }
        />
      ) : null}
    </>
  );
}
