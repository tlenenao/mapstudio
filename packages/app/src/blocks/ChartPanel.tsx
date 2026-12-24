import {
  type BlockOf,
  type ChartKind,
  chartKindSchema,
  chartProblems,
  type Indicator,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { DataFields, type Edit, WordFields } from './DataFields.tsx';

const { fields, kinds, problems, impossible } = texts.blocks;

/** The forms that cannot show these data, by reason. */
function refusedBy(data: BlockData | null): Map<string, ChartKind[]> {
  // What even bars cannot show is a lack of data, not a matter of form.
  if (data?.status !== 'ready' || chartProblems('bar', data.result).length > 0) return new Map();
  const { result } = data;
  const refused = chartKindSchema.options.flatMap((kind) => {
    const [problem] = chartProblems(kind, result);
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
  const refused = refusedBy(data);
  const disabled = [...refused.values()].flat();
  const reasons = [...refused].map(([reason, all]) =>
    impossible(reason, all.map((kind) => kinds[kind]).join(', ')),
  );
  return (
    <>
      <DataFields data={block.data} indicators={indicators} timeZone={timeZone} edit={edit} grouped />
      <Select
        label={fields.kind}
        value={block.kind}
        options={chartKindSchema.options.map((kind) => ({
          value: kind,
          label: kinds[kind],
          isDisabled: disabled.includes(kind),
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
