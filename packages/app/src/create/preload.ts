import {
  chartKindSchema,
  type DataRequest,
  type Definition,
  loadTable,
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

/** The data of a variant, the figures first. One page for each: with a threshold, a page is judged as a whole. */
export function dataOf({ definition: own }: Variant): Definition {
  const definition = structuredClone(own);
  const page = pageOf(definition, 0);
  page.blocks = page.blocks
    .filter(isData)
    .toSorted((a, b) => Number(a.type !== 'kpi') - Number(b.type !== 'kpi'));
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
