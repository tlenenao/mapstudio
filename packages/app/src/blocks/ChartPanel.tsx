import {
  availableCharts,
  type BlockOf,
  type ChartKind,
  type ChartOptions,
  type ChartProblem,
  chartRefusal,
  type Indicator,
  inputOf,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { VersionState } from '../data/useBlockData.ts';
import type { BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { DataFields, type Edit, WordFields } from './DataFields.tsx';

const { fields, kinds, problems, impossible, impossibleOne } = texts.blocks;

/** The forms that cannot show these data, and why. */
function refusalsOf(
  offered: ChartKind[],
  data: BlockData | null,
  options: ChartOptions,
): Map<ChartKind, ChartProblem> {
  // What even bars cannot show is a lack of data, not a matter of form.
  if (data?.status !== 'ready') return new Map();
  const input = inputOf(data.result, { options });
  const bars = chartRefusal('bar', input);
  if (bars && bars !== 'not-loaded') return new Map();
  return new Map(
    offered.flatMap((kind) => {
      const problem = chartRefusal(kind, input);
      return problem ? [[kind, problem] as const] : [];
    }),
  );
}

export function ChartPanel({
  block,
  data,
  indicators,
  versions,
  timeZone,
  edit,
}: {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  indicators: readonly Indicator[];
  versions: ReadonlyMap<string, VersionState>;
  timeZone: string;
  edit: Edit;
}): ReactNode {
  // All those whose file came: `SidePanel` asks for them before it shows this panel.
  const offered = availableCharts();
  const refused = refusalsOf(offered, data, block.options);
  // One that is not offered stays named, as long as it is not replaced.
  const shown = offered.includes(block.kind) ? offered : [block.kind, ...offered];
  const reasons = [...refused].map(([kind, problem]) => impossibleOne(kinds[kind], problems[problem]));
  return (
    <>
      <DataFields
        data={block.data}
        indicators={indicators}
        versions={versions}
        timeZone={timeZone}
        edit={edit}
        grouped
      />
      <Select
        label={fields.kind}
        value={block.kind}
        options={shown.map((kind) => ({
          value: kind,
          label: kinds[kind],
          isDisabled: refused.has(kind) || !offered.includes(kind),
        }))}
        onChange={(kind) =>
          edit((block) => {
            if (block.type === 'chart') block.kind = kind;
          })
        }
        description={reasons.length > 0 ? [impossible, ...reasons].join('\n') : ''}
      />
      <WordFields block={block} data={data} edit={edit} />
    </>
  );
}
