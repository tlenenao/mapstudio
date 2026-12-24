import {
  type BlockOf,
  type ChartKind,
  type ChartOptions,
  chartProblems,
  type Indicator,
  inputOf,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { DataFields, type Edit, WordFields } from './DataFields.tsx';

const { fields, kinds, problems, impossible } = texts.blocks;
// The task that draws another one adds it here.
const OFFERED: readonly ChartKind[] = [
  ...(['bar', 'grouped-bar', 'stacked-bar-100', 'line', 'area', 'donut', 'histogram'] as const),
];

/** The forms that cannot show these data, by reason. */
function refusedBy(data: BlockData | null, options: ChartOptions): Map<string, ChartKind[]> {
  // What even bars cannot show is a lack of data, not a matter of form.
  if (data?.status !== 'ready') return new Map();
  const input = inputOf(data.result, { options });
  if (chartProblems('bar', input).length > 0) return new Map();
  const refused = OFFERED.flatMap((kind) => {
    const [problem] = chartProblems(kind, input);
    return problem ? [{ kind, reason: problems[problem] }] : [];
  });
  return new Map(
    [...Map.groupBy(refused, ({ reason }) => reason)].map(([reason, all]) => [
      reason,
      all.map(({ kind }) => kind),
    ]),
  );
}

export function ChartPanel({
  block,
  data,
  indicators,
  timeZone,
  edit,
}: {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  indicators: readonly Indicator[];
  timeZone: string;
  edit: Edit;
}): ReactNode {
  const refused = refusedBy(data, block.options);
  const disabled = [...refused.values()].flat();
  // One that is not offered yet stays named, as long as it is not replaced.
  const shown = OFFERED.includes(block.kind) ? OFFERED : [block.kind, ...OFFERED];
  const reasons = [...refused].map(([reason, all]) =>
    impossible(reason, all.map((kind) => kinds[kind]).join(', ')),
  );
  return (
    <>
      <DataFields data={block.data} indicators={indicators} timeZone={timeZone} edit={edit} grouped />
      <Select
        label={fields.kind}
        value={block.kind}
        options={shown.map((kind) => ({
          value: kind,
          label: kinds[kind],
          isDisabled: disabled.includes(kind) || !OFFERED.includes(kind),
        }))}
        onChange={(kind) =>
          edit((block) => {
            if (block.type === 'chart') block.kind = kind;
          })
        }
        description={reasons.join(' ')}
      />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
