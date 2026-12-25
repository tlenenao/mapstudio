import {
  chartKindSchema,
  type DataRequest,
  type Definition,
  loadTable,
  newDefinition,
  pageOf,
  prepareCharts,
  type Variant,
} from '@mapstudio/core';
import { isData } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import { fingerprintQuery, useBlockData } from '../data/useBlockData.ts';
import { loadFonts } from '../text/measure.ts';

const load = async () => {
  const [{ VariantStep }] = await Promise.all([
    import('./VariantStep.tsx'),
    // The form of a chart is chosen among those that are there.
    prepareCharts(chartKindSchema.options),
    loadTable(),
    import('../page/auto-text.ts'),
    loadFonts(),
  ]);
  return { VariantStep };
};
let loading: ReturnType<typeof load> | null = null;
/** What the last step needs beside the data. Once, unless it failed. */
export function loadVariants(): ReturnType<typeof load> {
  loading ??= load().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** One page that asks for all that the variants show: the first one, then the others. The figures first in each. */
export function dataOf(variants: readonly Variant[]): Definition {
  const [first] = variants;
  const definition = first ? structuredClone(first.definition) : newDefinition('page-1');
  const blocks = variants.flatMap(({ definition }, i) =>
    pageOf(definition)
      .blocks.filter(isData)
      .map((block) => {
        const rank = 2 * Number(i > 0) + Number(block.type !== 'kpi');
        return { rank, block: { ...block, id: `${i}-${block.id}` } };
      }),
  );
  pageOf(definition).blocks = blocks.toSorted((a, b) => a.rank - b.rank).map(({ block }) => block);
  return definition;
}
/** The state of the layers, before what is asked of them is known. */
export function loadLayers({ cache, data, settings }: DataSession, requests: readonly DataRequest[]): void {
  const refs = new Set(requests.map(({ indicator }) => indicator));
  for (const indicator of settings.indicators)
    if (refs.has(`${indicator.id}@${indicator.version}`))
      void cache.prefetchQuery(fingerprintQuery(data, indicator));
}
/** Asks for the data as the editor will, and stops asking for those of another choice. */
export function Preload({ session, definition }: { session: DataSession; definition: Definition }): null {
  useBlockData(session, definition);
  return null;
}
