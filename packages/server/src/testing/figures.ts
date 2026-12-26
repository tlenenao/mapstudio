/** An invented page with figures, and its layers in memory. */
import {
  type BlockOf,
  type DataRequest,
  type Definition,
  type Indicator,
  neutralOptions,
  neutralRequest,
  newDefinition,
} from '@mapstudio/core';
import {
  drawn,
  type LayerRow,
  LOCATED,
  layerAnswer,
  PARTS,
  repairsIn,
  SECTOR_ROWS,
  SECTORS,
  ZONE_ROWS,
  ZONES,
} from '@mapstudio/data/testing';

export const DRAWN_ZONES = { ...ZONES, hasShapes: true };
export const ZONINGS = [DRAWN_ZONES, SECTORS];
export const ADDED: Indicator = { ...LOCATED, id: 'parts', name: 'Pièces', measure: PARTS.measure };
export const indicatorsOf = (...all: Indicator[]) =>
  new Map(all.map((one) => [`${one.id}@${one.version}`, one] as const));
export const ROWS = repairsIn([
  ['Z06', 20],
  ['Z05', 9],
  ['Z04', 2],
  ['Z03', 40],
  ['Z01', 8],
  [null, 1],
  // The most parts are in the zone with the fewest repairs.
]).map((row) => (row.zone_code === 'Z04' ? { ...row, parts: 100 } : row));

const BY_ZONE = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
const common = (id: string, request: Partial<DataRequest>) => ({
  ...{ id, mode: 'auto' as const, alt: null, group: null },
  placement: { mode: 'grid' as const, slot: 'main' as const, order: 0, span: null },
  data: {
    from: 'catalogue' as const,
    request: {
      ...{ indicator: 'repairs@1', groupBy: { kind: 'none' as const }, compare: 'none' as const },
      ...neutralRequest(),
      ...request,
    },
  },
});
export const kpi = (id: string, request: Partial<DataRequest> = {}): BlockOf<'kpi'> => ({
  ...common(id, request),
  ...{ type: 'kpi', kind: 'figure', target: null, label: null },
});
export const chart = (
  id: string,
  request: Partial<DataRequest> = { groupBy: BY_ZONE },
  kind: BlockOf<'chart'>['kind'] = 'bar',
): BlockOf<'chart'> => ({
  ...common(id, request),
  ...{ type: 'chart', kind, title: null, options: neutralOptions() },
});
export const table = (
  id: string,
  request: Partial<DataRequest> = { groupBy: BY_ZONE },
): BlockOf<'table'> => ({
  ...common(id, request),
  ...{ type: 'table', title: null },
  decor: { bars: true, arrows: false, heat: false, sparkline: false },
});
export const pageWith = (...blocks: Definition['pages'][number]['blocks']): Definition => {
  const definition = newDefinition('page-1');
  return {
    ...definition,
    parameters: { ...definition.parameters, period: { kind: 'year', year: 2024 } },
    pages: [{ id: 'page-1', grid: null, blocks }],
  };
};
/** Six blocks, four different requests. */
export const sixBlocks = () =>
  pageWith(
    ...[kpi('total'), kpi('again'), chart('zones'), table('table')],
    ...[
      chart('months', { groupBy: { kind: 'time', unit: 'month' } }),
      kpi('parts', { indicator: 'parts@1' }),
    ],
  );

export type LayerCall = { url: string; params: Record<string, string> };
/** In place of `fetch`, for the layers. */
export function layersOf(rows: readonly LayerRow[] = ROWS) {
  const calls: LayerCall[] = [];
  const described = new Map([
    [ZONES.source.layerUrl, drawn(ZONE_ROWS)],
    [SECTORS.source.layerUrl, SECTOR_ROWS],
  ]);
  return {
    calls,
    queries: () =>
      calls.filter(({ url }) => url.endsWith('/query') && url.startsWith(LOCATED.source.layerUrl)),
    fetch: (async (address, init) => {
      const url = String(address);
      const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
      calls.push({ url, params });
      const found = described.get(url.replace(/\/query$/, '')) ?? rows;
      return Response.json(layerAnswer(found, params, url.endsWith('/query')));
    }) as typeof fetch,
  };
}
