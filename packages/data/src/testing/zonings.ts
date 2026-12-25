/** Two invented zonings: seven zones in two sectors, and the repairs made there. */
import type { Indicator, Zoning } from '@mapstudio/core';
import { REPAIRS } from './indicators.ts';
import { answerQuery, type LayerRow, SHAPE } from './layer.ts';

const SERVICES = 'https://portal.example/server/rest/services/Synthetic';
const RESIDENTS = {
  id: 'residents',
  name: 'Habitants',
  field: 'residents',
  per: 1000,
  unit: 'pour 1 000 habitants',
};
export const ZONES: Zoning = {
  id: 'zone',
  singular: 'zone',
  plural: 'zones',
  source: { layerUrl: `${SERVICES}/Zones/MapServer/0`, label: 'Zones de l’atelier' },
  codeField: 'code',
  nameField: 'name',
  parent: { zoning: 'sector', field: 'sector_code' },
  denominators: [RESIDENTS],
  hasShapes: false,
};
export const SECTORS: Zoning = {
  ...ZONES,
  id: 'sector',
  singular: 'secteur',
  plural: 'secteurs',
  source: { layerUrl: `${SERVICES}/Sectors/MapServer/0`, label: 'Secteurs de l’atelier' },
  parent: null,
  denominators: [],
};
const zone = (code: string, name: string | null, sector_code: string, residents: number | null) => ({
  code,
  name,
  sector_code,
  residents,
});
export const ZONE_ROWS: LayerRow[] = [
  zone('Z01', 'Slate', 'S1', 1000),
  zone('Z02', 'Émeraude', 'S1', 3000),
  zone('Z03', 'Ochre', 'S1', 500),
  zone('Z04', 'Indigo', 'S2', 2040),
  zone('Z05', 'Cobalt', 'S2', 1960),
  zone('Z06', 'Amber', 'S2', 4000),
  zone('Z07', null, 'S2', 0),
].map((row, i) => ({ OBJECTID: i + 1, ...row }));
export const SECTOR_ROWS: LayerRow[] = [
  { OBJECTID: 1, code: 'S1', name: 'Nord' },
  { OBJECTID: 2, code: 'S2', name: 'Sud' },
];
/** The same rows with a square each, 10 km wide, three to a line. */
export const drawn = (rows: readonly LayerRow[]): LayerRow[] =>
  rows.map((row, i) => {
    const [x, y] = [600_000 + 10_000 * (i % 3), 200_000 + 10_000 * Math.floor(i / 3)];
    const [right, top] = [x + 10_000, y + 10_000];
    return {
      ...row,
      [SHAPE]: {
        rings: [
          [
            [x, y],
            [x, top],
            [right, top],
            [right, y],
            [x, y],
          ],
        ],
      },
    };
  });

/** The repairs, with their sector, which may be compared with that of the zone or with everything. */
export const LOCATED: Indicator = {
  ...REPAIRS,
  entityFields: { zone: 'zone_code', sector: 'sector_code' },
  dimensions: [
    ...REPAIRS.dimensions,
    { id: 'sector', name: 'Secteur', field: 'sector_code', zoning: 'sector' },
  ],
  references: [
    { id: 'sector', label: 'Son secteur', level: 'sector', source: null },
    { id: 'all', label: 'Tout l’atelier', level: null, source: null },
  ],
};
/** Repairs in the zones of the table above, one in five a failure. Null: no zone. */
export function repairsIn(counts: readonly (readonly [zone: string | null, count: number])[]): LayerRow[] {
  const rows = counts.flatMap(([code, count]) => {
    const home = ZONE_ROWS.find((row) => row.code === code);
    return Array.from({ length: count }, (_, i) => ({
      zone_code: code,
      zone_name: home?.name ?? null,
      sector_code: home?.sector_code ?? null,
      outcome: i % 5 === 0 ? 'failed' : 'fixed',
      parts: i % 3,
      wait_min: i % 7,
      repaired_on: Date.UTC(2024, i % 12, 1),
    }));
  });
  return rows.map((row, i) => ({ OBJECTID: i + 1, ...row }));
}

const TYPES: Readonly<Record<string, string>> = {
  OBJECTID: 'OID',
  repaired_on: 'Date',
  residents: 'Double',
  parts: 'Integer',
  wait_min: 'Double',
};
/** A layer in memory, as `fetch` would find it. `columns`: needed without any row. */
export function layerAnswer(
  rows: readonly LayerRow[],
  params: Readonly<Record<string, string>>,
  isQuery: boolean,
  { maxRecordCount = 1000, columns = Object.keys(rows[0] ?? {}), types = TYPES } = {},
): Record<string, unknown> {
  if (isQuery) return answerQuery(rows, params, { maxRecordCount });
  const fields = columns.map((name) => ({ name, type: `esriFieldType${types[name] ?? 'String'}` }));
  const supports = ['Statistics', 'OrderBy', 'Pagination', 'PercentileStatistics'];
  return {
    fields,
    capabilities: 'Query',
    maxRecordCount,
    advancedQueryCapabilities: Object.fromEntries(supports.map((name) => [`supports${name}`, true])),
  };
}
