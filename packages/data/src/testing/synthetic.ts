/**
 * Synthetic responses: bicycle repairs in imaginary zones. Everything here is invented.
 * Esri's terms of use give no right to redistribute the responses of its sample server, so it only
 * served to check the shape of these. It denies anonymous access to its feature services: only the
 * answers of the map service are of an observed shape. Those of the feature service and of the print
 * service follow Esri's documentation, and were not observed.
 */
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { answerQuery, type LayerRow } from './layer.ts';
import { type RequestSpec, recordAll } from './recording.ts';

const root = resolve(import.meta.dirname, '../..');
export const RECORDINGS = resolve(root, 'recordings');
export const requests: RequestSpec[] = JSON.parse(await readFile(resolve(root, 'requests.json'), 'utf8'));

const ORIGIN = 'https://synthetic.invalid';
const PAGE = 100;
const ZONES = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'];

type Repair = ReturnType<typeof generate>[number];

function generate(count: number) {
  let state = 1;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647; // Park-Miller: exact in a double, easy to port
    return state % limit;
  };
  return Array.from({ length: count }, (_, i) => {
    const zone = next(ZONES.length);
    const draw = next(20);
    // Every fortieth repair has no zone, for a group whose key is null.
    const located = (i + 1) % 40 !== 0;
    const outcome = draw < 14 ? 'fixed' : draw < 19 ? 'replaced' : 'failed';
    return {
      OBJECTID: i + 1,
      zone_code: located ? `Z0${zone + 1}` : null,
      zone_name: located ? (ZONES[zone] as string) : null,
      outcome,
      parts: outcome === 'fixed' ? next(2) : 1 + next(4),
      // Quarters of a minute: sums stay exact. One value in ten is missing.
      wait_min: next(10) === 0 ? null : (8 + next(80)) / 4,
      repaired_on: Date.UTC(2024, 0, 1 + next(366)),
    };
  });
}
const repairs = generate(240);

const integer = (name: string) => ({ name, type: 'esriFieldTypeInteger', alias: name });
const double = (name: string) => ({ name, type: 'esriFieldTypeDouble', alias: name });
// Observed on an 11.5 map service: counts and sums of integers are big integers, whose values stay JSON
// numbers; other statistics are doubles. The type may depend on the database, so application code must
// accept any numeric field type for a statistic.
const bigInteger = (name: string) => ({ name, type: 'esriFieldTypeBigInteger', alias: name });
const text = (name: string, length: number) => ({ name, type: 'esriFieldTypeString', alias: name, length });
const zoneFields = [text('zone_code', 3), text('zone_name', 50)];
const fields = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID' },
  ...zoneFields,
  text('outcome', 10),
  integer('parts'),
  double('wait_min'),
  { name: 'repaired_on', type: 'esriFieldTypeDate', alias: 'repaired_on', length: 8 },
];

const table = (columns: { name: string; alias: string }[], rows: LayerRow[], displayFieldName = '') => ({
  displayFieldName,
  fieldAliases: Object.fromEntries(columns.map(({ name, alias }) => [name, alias])),
  fields: columns,
  features: rows.map((attributes) => ({ attributes })),
});
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const parts = (rows: Repair[]) => sum(rows.map((row) => row.parts));

const waits = repairs.flatMap((row) => row.wait_min ?? []).sort((a, b) => a - b);
const at = (index: number) => waits[index] as number;
/** Interpolated, like PERCENTILE_CONT. */
function percentile(p: number): number {
  const position = p * (waits.length - 1);
  const low = Math.floor(position);
  return at(low) + (at(Math.ceil(position)) - at(low)) * (position - low);
}

function byZone(): LayerRow[] {
  return [...Map.groupBy(repairs, (row) => row.zone_code).values()]
    .map((rows) => {
      const { zone_code, zone_name } = rows[0] as Repair;
      return { zone_code, zone_name, repairs: rows.length, parts_sum: parts(rows) };
    })
    .sort((a, b) => b.repairs - a.repairs || String(a.zone_code).localeCompare(String(b.zone_code), 'en'));
}
// The two forms of a last page: without the property here, with `false` for the failed repairs.
function page(number: number) {
  const end = number * PAGE;
  const result = table(fields, repairs.slice(end - PAGE, end), 'zone_name');
  return end < repairs.length ? { ...result, exceededTransferLimit: true } : result;
}

const spatialReference = { wkid: 4326, latestWkid: 4326 };
const layer = {
  currentVersion: 11.5,
  id: 0,
  name: 'Repairs',
  type: 'Feature Layer',
  description: 'Synthetic data',
  geometryType: 'esriGeometryPoint',
  sourceSpatialReference: spatialReference,
  copyrightText: '',
  parentLayer: null,
  subLayers: [],
  minScale: 0,
  maxScale: 0,
  defaultVisibility: true,
  extent: { xmin: 0, ymin: 0, xmax: 3, ymax: 2, spatialReference },
  hasAttachments: false,
  displayField: 'zone_name',
  typeIdField: null,
  fields: [...fields, { name: 'SHAPE', type: 'esriFieldTypeGeometry', alias: 'SHAPE' }].map((field) => ({
    ...field,
    domain: null,
  })),
  geometryField: { name: 'SHAPE', type: 'esriFieldTypeGeometry', alias: 'SHAPE' },
  relationships: [],
  capabilities: 'Map,Query,Data',
  maxRecordCount: PAGE,
  supportsStatistics: true,
  supportsAdvancedQueries: true,
  supportedQueryFormats: 'JSON, geoJSON, PBF',
  useStandardizedQueries: true,
  advancedQueryCapabilities: {
    useStandardizedQueries: true,
    supportsStatistics: true,
    supportsPercentileStatistics: true,
    supportsHavingClause: true,
    supportsOrderBy: true,
    supportsDistinct: true,
    supportsCountDistinct: true,
    supportsPagination: true,
    supportsReturningQueryExtent: true,
    supportsQueryWithDistance: true,
    supportsSqlExpression: true,
  },
  dateFieldsTimeReference: null,
  datesInUnknownTimezone: false,
};

/** One page of 300 by 200 points: a coloured square and a code for each zone. */
function mapPdf(): Buffer {
  const zones = ZONES.map((_, i) => {
    const [x, y] = [(i % 3) * 100, i < 3 ? 100 : 0];
    const shade = (0.4 + i / 10).toFixed(1);
    return `${shade} 0.8 0.9 rg ${x} ${y} 100 100 re B 0 g BT /F1 14 Tf ${x + 38} ${y + 45} Td (Z0${i + 1}) Tj ET`;
  }).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${zones.length} >>\nstream\n${zones}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  // The second line marks the file as binary, as the PDF specification recommends.
  let file = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = objects.map((object, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const start = file.length;
  file += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}`;
  file += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}

/** The same answer from a feature service. */
const fromFeatures = ({ fields, features, ...rest }: ReturnType<typeof page>) => {
  const { displayFieldName: _, fieldAliases: __, ...others } = rest;
  return { objectIdFieldName: 'OBJECTID', globalIdFieldName: '', fields, features, ...others };
};
const { sourceSpatialReference: _, parentLayer: __, subLayers: ___, ...shared } = layer;
const featureLayer = {
  ...shared,
  objectIdField: 'OBJECTID',
  globalIdField: '',
  capabilities: 'Query',
  editingInfo: { lastEditDate: Date.UTC(2025, 0, 2, 9, 30) },
};

const totals = table(
  [
    bigInteger('repairs'),
    bigInteger('parts_sum'),
    double('wait_avg'),
    double('wait_lowest'),
    double('wait_highest'),
  ],
  [
    {
      repairs: repairs.length,
      parts_sum: parts(repairs),
      wait_avg: sum(waits) / waits.length,
      wait_lowest: at(0),
      wait_highest: at(waits.length - 1),
    },
  ],
);
const zoneTotals = table([...zoneFields, bigInteger('repairs'), bigInteger('parts_sum')], byZone());

const replies: Record<string, object> = {
  layer,
  totals,
  'by-zone': zoneTotals,
  'feature-layer': featureLayer,
  'feature-totals': fromFeatures(totals),
  'feature-by-zone': fromFeatures(zoneTotals),
  'feature-page-1': fromFeatures(page(1)),
  percentiles: table(
    [double('wait_p50'), double('wait_p90'), double('wait_p90_cont')],
    [
      {
        wait_p50: percentile(0.5),
        wait_p90: at(Math.ceil(0.9 * waits.length) - 1),
        wait_p90_cont: percentile(0.9),
      },
    ],
  ),
  distinct: table(
    zoneFields,
    // Where the missing value is sorted depends on the database: do not rely on it.
    [
      ...ZONES.map((zone_name, i) => ({ zone_code: `Z0${i + 1}`, zone_name })),
      { zone_code: null, zone_name: null },
    ],
    'zone_name',
  ),
  'page-1': page(1),
  'page-2': page(2),
  'page-3': page(3),
  failed: {
    ...table(
      fields,
      repairs.filter((row) => row.outcome === 'failed'),
      'zone_name',
    ),
    exceededTransferLimit: false,
  },
  nothing: table([bigInteger('repairs'), bigInteger('parts_sum')], [{ repairs: 0, parts_sum: null }]),
  error: { error: { code: 400, message: 'Failed to execute query.', details: [] } },
  print: {
    results: [
      {
        paramName: 'Output_File',
        dataType: 'GPDataFile',
        value: { url: `${ORIGIN}${requests.find(({ name }) => name === 'print-file')?.path}` },
      },
    ],
    messages: [],
  },
  'print-file': mapPdf(),
};

/** Requests written by the planner, whose names start with `planned-`: the rows above answer them. */
function toPlanned({ path, params = {} }: RequestSpec): object {
  if (!path.endsWith('/query')) return layer;
  const answer = answerQuery(repairs, params, { maxRecordCount: PAGE });
  if ('count' in answer) return answer;
  const { features, ...rest } = answer;
  const typeOf = (name: string) => fields.find((field) => field.name === name)?.type;
  const statistics = (JSON.parse(params.outStatistics ?? '[]') as Record<string, string>[]).map(
    (statistic) => {
      const { statisticType, onStatisticField = '', outStatisticFieldName = '' } = statistic;
      // The latest date is a date.
      if (statisticType === 'max')
        return { name: outStatisticFieldName, type: typeOf(onStatisticField), alias: outStatisticFieldName };
      const whole = statisticType === 'count' || typeOf(onStatisticField) === 'esriFieldTypeInteger';
      return (whole ? bigInteger : double)(outStatisticFieldName);
    },
  );
  const asked =
    (params.outStatistics ? params.groupByFieldsForStatistics : params.outFields)?.split(',') ?? [];
  const columns = [...fields.filter(({ name }) => asked.includes(name)), ...statistics];
  return {
    ...table(
      columns,
      features.map(({ attributes }) => attributes),
    ),
    ...rest,
  };
}

function toResponse(spec?: RequestSpec): Response {
  const name = spec?.name ?? '';
  const reply = spec && name.startsWith('planned-') ? toPlanned(spec) : replies[name];
  if (!reply) throw new Error('no synthetic reply');
  if (reply instanceof Buffer) {
    return new Response(new Uint8Array(reply), { headers: { 'content-type': 'application/pdf' } });
  }
  return Response.json(reply, { headers: { 'content-type': 'application/json; charset=UTF-8' } });
}

/** Writes the whole corpus again in `dir`, whose previous content is removed. */
export async function recordSynthetic(dir: string, specs: RequestSpec[] = requests): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  const left = [...specs];
  await recordAll(specs, ORIGIN, dir, { upstream: async () => toResponse(left.shift()) });
}
