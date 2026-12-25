import {
  availableCharts,
  type BlockOf,
  type ChartKind,
  type ChartOptions,
  type ChartProblem,
  chartRefusal,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { chartInputOf } from '../data/bindings.ts';
import type { BlockData } from '../page/content.ts';
import { texts } from '../texts.ts';
import { DataFields, OtherFields, type SettingsProps, WordFields } from './DataFields.tsx';

const { fields, kinds, problems, impossible, impossibleOne } = texts.blocks;

/** The forms that cannot show these data, and why. */
function refusalsOf(
  offered: ChartKind[],
  data: BlockData | null,
  options: ChartOptions,
): Map<ChartKind, ChartProblem> {
  // What even bars cannot show is a lack of data, not a matter of form.
  if (data?.status !== 'ready') return new Map();
  const input = chartInputOf(data.loaded, options);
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
  ...settings
}: SettingsProps & {
  block: BlockOf<'chart'>;
  data: BlockData | null;
}): ReactNode {
  const { edit } = settings;
  // All those whose file came: `SidePanel` asks for them before it shows this panel.
  const offered = availableCharts();
  const refused = refusalsOf(offered, data, block.options);
  // One that is not offered stays named, as long as it is not replaced.
  const shown = offered.includes(block.kind) ? offered : [block.kind, ...offered];
  const reasons = [...refused].map(([kind, problem]) => impossibleOne(kinds[kind], problems[problem]));
  return (
    <>
      <DataFields data={block.data} {...settings} grouped everyGroup={block.kind === 'schematic-map'} />
      <OtherFields data={block.data} {...settings} />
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
