/**
 * Synthetic responses: road accidents in an imaginary territory. Everything here is invented.
 * Esri's terms of use give no right to redistribute the responses of its sample server, so it only
 * served to check the shape of these. It denies anonymous access to its feature services: this corpus
 * covers a map service only, whose answers differ from those of a feature service. The shape of the
 * print response comes from Esri's documentation.
 */
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { type RequestSpec, recordAll } from './recording.ts';

const root = resolve(import.meta.dirname, '../..');
export const RECORDINGS = resolve(root, 'recordings');
export const requests: RequestSpec[] = JSON.parse(await readFile(resolve(root, 'requests.json'), 'utf8'));

const ORIGIN = 'https://synthetic.invalid';
const PAGE = 100;
const ZONES = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'];

type Row = Record<string, string | number | null>;
type Accident = ReturnType<typeof generate>[number];

function generate(count: number) {
  let state = 1;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647; // Park-Miller: exact in a double, easy to port
    return state % limit;
  };
  return Array.from({ length: count }, (_, i) => {
    const zone = next(ZONES.length);
    const draw = next(20);
    // Every fortieth accident has no zone, for a group whose key is null.
    const located = (i + 1) % 40 !== 0;
    const severity = draw < 14 ? 'minor' : draw < 19 ? 'serious' : 'fatal';
    return {
      OBJECTID: i + 1,
      zone_code: located ? `Z0${zone + 1}` : null,
      zone_name: located ? (ZONES[zone] as string) : null,
      severity,
      injured: severity === 'minor' ? next(2) : 1 + next(4),
      // Quarters of a minute: sums stay exact. One value in ten is missing.
      response_min: next(10) === 0 ? null : (8 + next(80)) / 4,
      accident_date: Date.UTC(2024, 0, 1 + next(366)),
    };
  });
}
const accidents = generate(240);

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
  text('severity', 10),
  integer('injured'),
  double('response_min'),
  { name: 'accident_date', type: 'esriFieldTypeDate', alias: 'accident_date', length: 8 },
];

const table = (columns: { name: string; alias: string }[], rows: Row[], displayFieldName = '') => ({
  displayFieldName,
  fieldAliases: Object.fromEntries(columns.map(({ name, alias }) => [name, alias])),
  fields: columns,
  features: rows.map((attributes) => ({ attributes })),
});
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const injured = (rows: Accident[]) => sum(rows.map((row) => row.injured));

const responses = accidents.flatMap((row) => row.response_min ?? []).sort((a, b) => a - b);
const at = (index: number) => responses[index] as number;
/** Interpolated, like PERCENTILE_CONT. */
function percentile(p: number): number {
  const position = p * (responses.length - 1);
  const low = Math.floor(position);
  return at(low) + (at(Math.ceil(position)) - at(low)) * (position - low);
}

function byZone(): Row[] {
  return [...Map.groupBy(accidents, (row) => row.zone_code).values()]
    .map((rows) => {
      const { zone_code, zone_name } = rows[0] as Accident;
      return { zone_code, zone_name, accidents: rows.length, injured_sum: injured(rows) };
    })
    .sort(
      (a, b) => b.accidents - a.accidents || String(a.zone_code).localeCompare(String(b.zone_code), 'en'),
    );
}
// The two forms of a last page: without the property here, with `false` for the fatal accidents.
function page(number: number) {
  const end = number * PAGE;
  const result = table(fields, accidents.slice(end - PAGE, end), 'zone_name');
  return end < accidents.length ? { ...result, exceededTransferLimit: true } : result;
}

const spatialReference = { wkid: 4326, latestWkid: 4326 };
const layer = {
  currentVersion: 11.5,
  id: 0,
  name: 'Accidents',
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

const replies: Record<string, object> = {
  layer,
  totals: table(
    [
      bigInteger('accidents'),
      bigInteger('injured_sum'),
      double('response_avg'),
      double('response_lowest'),
      double('response_highest'),
    ],
    [
      {
        accidents: accidents.length,
        injured_sum: injured(accidents),
        response_avg: sum(responses) / responses.length,
        response_lowest: at(0),
        response_highest: at(responses.length - 1),
      },
    ],
  ),
  'by-zone': table([...zoneFields, bigInteger('accidents'), bigInteger('injured_sum')], byZone()),
  percentiles: table(
    [double('response_p50'), double('response_p90'), double('response_p90_cont')],
    [
      {
        response_p50: percentile(0.5),
        response_p90: at(Math.ceil(0.9 * responses.length) - 1),
        response_p90_cont: percentile(0.9),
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
  fatal: {
    ...table(
      fields,
      accidents.filter((row) => row.severity === 'fatal'),
      'zone_name',
    ),
    exceededTransferLimit: false,
  },
  nothing: table([bigInteger('accidents'), bigInteger('injured_sum')], [{ accidents: 0, injured_sum: null }]),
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

function toResponse(name = ''): Response {
  const reply = replies[name];
  if (!reply) throw new Error('no synthetic reply');
  if (reply instanceof Buffer) {
    return new Response(new Uint8Array(reply), { headers: { 'content-type': 'application/pdf' } });
  }
  return Response.json(reply, { headers: { 'content-type': 'application/json; charset=UTF-8' } });
}

/** Writes the whole corpus again in `dir`, whose previous content is removed. */
export async function recordSynthetic(dir: string, specs: RequestSpec[] = requests): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  const names = specs.map(({ name }) => name);
  await recordAll(specs, ORIGIN, dir, { upstream: async () => toResponse(names.shift()) });
}
