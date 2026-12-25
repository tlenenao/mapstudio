// Synthetic layers: a repair workshop network in invented zones, in the middle of an ocean. The shape of the answers
// is that of the ArcGIS REST API. What was neither recorded nor found in its documentation is marked ASSUMPTION.
import { compile, isNumber, type Read, type Row, ServiceError, UnknownRequest, type Value } from './sql.ts';

export type { Row };
export type Point = [x: number, y: number];
export type Shape = { x: number; y: number } | { paths: Point[][] } | { rings: Point[][] };
export type Feature = { attributes: Row; geometry: Shape };
type Field = { name: string; type: string; alias: string; length?: number };
export type Layer = {
  id: number;
  name: string;
  geometryType: 'esriGeometryPoint' | 'esriGeometryPolyline' | 'esriGeometryPolygon';
  fields: Field[];
  nameField: string;
  renderer: object;
  features: Feature[];
  maxRecordCount: number;
  forbidden?: true;
  /** What its server cannot do, instead of all that the others can. */
  cannot?: readonly ('supportsStatistics' | 'supportsSqlExpression')[];
};

export const SERVER = 'https://portal.example/server';
export const SERVICE = `${SERVER}/rest/services/Atlas/FeatureServer`;
export const MERCATOR = { wkid: 102100, latestWkid: 3857 };
export const CENTER: Point = [-4_000_000, 5_000_000];
const CELL = 10_000;
const [COLUMNS, LINES] = [10, 6];

// Park-Miller, as in the synthetic recordings of `data`: the same numbers at every run.
let state = 1;
const next = (limit: number) => {
  state = (state * 48271) % 2147483647;
  return state % limit;
};
const pick = <T>(values: readonly T[]) => values[next(values.length)] as T;

const id: Field = { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID' };
const text = (name: string, alias: string): Field => ({
  name,
  type: 'esriFieldTypeString',
  alias,
  length: 60,
});
const whole = (name: string, alias: string): Field => ({ name, type: 'esriFieldTypeInteger', alias });
const double = (name: string, alias: string): Field => ({ name, type: 'esriFieldTypeDouble', alias });
const date = (name: string, alias: string): Field => ({
  name,
  type: 'esriFieldTypeDate',
  alias,
  length: 8,
});

// The corners that two zones share are the same: no gap between them.
const corners = Array.from({ length: LINES + 1 }, (_, line) =>
  Array.from({ length: COLUMNS + 1 }, (_, column): Point => {
    const shift = () => next(4001) - 2000;
    return [
      CENTER[0] + (column - COLUMNS / 2) * CELL + shift(),
      CENTER[1] + (LINES / 2 - line) * CELL + shift(),
    ];
  }),
);
const zones = Array.from({ length: COLUMNS * LINES }, (_, i): Feature => {
  const [line, column] = [Math.floor(i / COLUMNS), i % COLUMNS];
  const corner = (down: number, right: number) => corners[line + down]?.[column + right] as Point;
  const code = `Z${String(i + 1).padStart(2, '0')}`;
  const repairs = 5 + next(400);
  return {
    attributes: {
      OBJECTID: i + 1,
      code,
      name: `Zone ${i + 1}`,
      repairs,
      // Quarters: the sums stay exact. Two zones have no ratio.
      ratio: i % 30 === 29 ? null : next(240) / 4,
      // Zero in a few zones: a division by it must not reach the map.
      workshops: next(8),
      size: pick(['small', 'medium', 'large', 'very large']),
      area_km2: 60 + next(80),
      surveyed_on: Date.UTC(2024 + (i % 2), next(12), 1 + next(28)),
    },
    // Clockwise, and closed.
    geometry: { rings: [[corner(0, 0), corner(0, 1), corner(1, 1), corner(1, 0), corner(0, 0)]] },
  };
});
const inside = (): Point => [
  CENTER[0] + next(COLUMNS * CELL) - (COLUMNS * CELL) / 2,
  CENTER[1] + next(LINES * CELL) - (LINES * CELL) / 2,
];
const points = (count: number, attributes: (i: number) => Row): Feature[] =>
  Array.from({ length: count }, (_, i) => {
    const [x, y] = inside();
    return { attributes: { OBJECTID: i + 1, ...attributes(i) }, geometry: { x, y } };
  });
const TRADES = ['bells', 'brakes', 'chains', 'forks', 'frames', 'gears', 'hubs', 'lamps', 'locks']
  .concat(['pedals', 'pumps', 'racks', 'saddles', 'tyres'])
  .map((trade) => `Repair of ${trade}`);

const fill = (color: number[]) => ({
  type: 'esriSFS',
  style: 'esriSFSSolid',
  color,
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [110, 110, 110, 255], width: 0.75 },
});
const dot = (color: number[], size: number) => ({
  type: 'esriSMS',
  style: 'esriSMSCircle',
  color,
  size,
  angle: 0,
  xoffset: 0,
  yoffset: 0,
  outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 0.5 },
});
const simple = (symbol: object) => ({ type: 'simple', label: '', description: '', symbol });

const LAYERS = [
  {
    name: 'Zones',
    geometryType: 'esriGeometryPolygon',
    fields: [
      ...[id, text('code', 'Code'), text('name', 'Name'), whole('repairs', 'Repairs')],
      ...[double('ratio', 'Repairs per 100 bicycles'), whole('workshops', 'Workshops')],
      ...[text('size', 'Size'), double('area_km2', 'Area'), date('surveyed_on', 'Surveyed on')],
    ],
    nameField: 'name',
    renderer: simple(fill([200, 215, 230, 255])),
    features: zones,
    maxRecordCount: 1000,
  },
  {
    name: 'Repairs',
    geometryType: 'esriGeometryPoint',
    fields: [
      ...[id, text('outcome', 'Outcome'), whole('parts', 'Parts'), double('wait_min', 'Wait')],
      date('repaired_on', 'Repaired on'),
    ],
    nameField: 'outcome',
    renderer: simple(dot([200, 80, 40, 255], 5)),
    features: points(800, () => ({
      outcome: pick(['fixed', 'fixed', 'fixed', 'replaced', 'failed']),
      parts: next(5),
      wait_min: next(10) === 0 ? null : (8 + next(80)) / 4,
      repaired_on: Date.UTC(2024, 0, 1 + next(731)),
    })),
    // Fewer than the points: they come in two pages.
    maxRecordCount: 500,
  },
  {
    name: 'Rounds',
    geometryType: 'esriGeometryPolyline',
    fields: [id, text('name', 'Name'), double('length_km', 'Length'), text('kind', 'Kind')],
    nameField: 'name',
    renderer: simple({ type: 'esriSLS', style: 'esriSLSSolid', color: [60, 90, 160, 255], width: 1.5 }),
    features: Array.from({ length: 40 }, (_, i) => {
      const path = Array.from({ length: 4 }, inside);
      const km = path.slice(1).reduce((sum, [x, y], j) => {
        const [fromX, fromY] = path[j] as Point;
        return sum + Math.hypot(x - fromX, y - fromY) / 1000;
      }, 0);
      return {
        attributes: {
          OBJECTID: i + 1,
          name: `Round ${i + 1}`,
          length_km: Math.round(km * 4) / 4,
          kind: pick(['daily', 'weekly']),
        },
        geometry: { paths: [path] },
      };
    }),
    maxRecordCount: 1000,
  },
  {
    name: 'Workshops',
    geometryType: 'esriGeometryPoint',
    fields: [id, text('name', 'Name'), text('trade', 'Trade')],
    nameField: 'name',
    renderer: simple(dot([40, 120, 90, 255], 7)),
    features: points(70, (i) => ({ name: `Workshop ${i + 1}`, trade: TRADES[i % TRADES.length] as string })),
    maxRecordCount: 1000,
  },
  {
    name: 'Private zones',
    geometryType: 'esriGeometryPolygon',
    fields: [id, text('name', 'Name')],
    nameField: 'name',
    renderer: simple(fill([120, 120, 120, 255])),
    features: zones.slice(0, 5).map(({ attributes: { OBJECTID = null, name = null }, geometry }) => ({
      attributes: { OBJECTID, name },
      geometry,
    })),
    maxRecordCount: 1000,
    forbidden: true,
  },
  {
    // Its drawing in the web map reads `old_ratio`, which it lost.
    name: 'Changed zones',
    geometryType: 'esriGeometryPolygon',
    fields: [id, text('name', 'Name'), double('ratio', 'Repairs per 100 bicycles')],
    nameField: 'name',
    renderer: simple(fill([230, 210, 180, 255])),
    features: zones.map(({ attributes: { OBJECTID = null, name = null, ratio = null }, geometry }) => ({
      attributes: { OBJECTID, name, ratio },
      geometry,
    })),
    maxRecordCount: 1000,
  },
].map((layer, i) => ({ ...layer, id: i })) as Layer[];

export const ADDRESSES = {
  zones: `${SERVICE}/0`,
  repairs: `${SERVICE}/1`,
  rounds: `${SERVICE}/2`,
  workshops: `${SERVICE}/3`,
  forbidden: `${SERVICE}/4`,
  changed: `${SERVICE}/5`,
};
/** The address of the first layer, second… that a test adds. */
export const addressOf = (added: number) => ({
  id: LAYERS.length + added,
  url: `${SERVICE}/${LAYERS.length + added}`,
});
export const LAST_EDIT = Date.UTC(2025, 11, 1, 9, 30);

/** `added`: those of one test. */
export function layerAt(url: string, added: readonly Layer[] = []): Layer {
  const layer = [...LAYERS, ...added].find(({ id }) => url === `${SERVICE}/${id}`);
  if (!layer) throw new UnknownRequest(`No synthetic layer at ${url}`);
  return layer;
}

export type Box = { xmin: number; ymin: number; xmax: number; ymax: number };
export const partsOf = (shape: Shape): Point[][] =>
  'rings' in shape ? shape.rings : 'paths' in shape ? shape.paths : [[[shape.x, shape.y]]];
export function boxOf(shapes: readonly Shape[]): Box {
  const box = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
  for (const [x, y] of shapes.flatMap(partsOf).flat()) {
    box.xmin = Math.min(box.xmin, x);
    box.ymin = Math.min(box.ymin, y);
    box.xmax = Math.max(box.xmax, x);
    box.ymax = Math.max(box.ymax, y);
  }
  return box;
}

/** The centre of gravity. */
export function centroid(ring: readonly Point[]): Point {
  const [first = [0, 0]] = ring;
  let [area, x, y] = [0, 0, 0];
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length] as Point;
    const cross = (a[0] - first[0]) * (b[1] - first[1]) - (b[0] - first[0]) * (a[1] - first[1]);
    area += cross;
    x += cross * (a[0] + b[0] - 2 * first[0]);
    y += cross * (a[1] + b[1] - 2 * first[1]);
  }
  return area === 0 ? first : [first[0] + x / (3 * area), first[1] + y / (3 * area)];
}

// Of Web Mercator, to and from degrees.
const RADIUS = 6378137;
export const toDegrees = ([x, y]: Point): Point => [
  (x / RADIUS) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(y / RADIUS)) - Math.PI / 2) * (180 / Math.PI),
];
const fromDegrees = ([x, y]: Point): Point => [
  (x * Math.PI * RADIUS) / 180,
  RADIUS * Math.log(Math.tan(Math.PI / 4 + (y * Math.PI) / 360)),
];
export function wkidOf(value: string | undefined): 'mercator' | 'degrees' {
  if (!value) return 'mercator';
  const read: unknown = JSON.parse(value);
  const { latestWkid, wkid } = typeof read === 'number' ? { latestWkid: read, wkid: read } : (read as never);
  const code = latestWkid ?? wkid;
  if (code === 3857 || code === 102100) return 'mercator';
  if (code === 4326) return 'degrees';
  throw new UnknownRequest(`The synthetic layers are not known in this projection: ${value}`);
}
function projected(shape: Shape, project: (point: Point) => Point): Shape {
  if ('rings' in shape) return { rings: shape.rings.map((ring) => ring.map(project)) };
  if ('paths' in shape) return { paths: shape.paths.map((path) => path.map(project)) };
  const [x, y] = project([shape.x, shape.y]);
  return { x, y };
}

const compare = (a: Value, b: Value) => (a === b ? 0 : a === null ? 1 : b === null || a < b ? -1 : 1);

type Statistic = {
  statisticType: string;
  onStatisticField: string;
  outStatisticFieldName?: string;
  statisticParameters?: { value: number; orderBy?: string };
};
/** An expression that gives a value, not a condition. */
function columnOf(expression: string, { fields }: Pick<Layer, 'fields'>): Read {
  const read = compile(expression, fields);
  if (read.kind === 'boolean') throw new UnknownRequest(`A condition in place of a value: ${expression}`);
  return read;
}
export function numberOf(expression: string, layer: Pick<Layer, 'fields'>): Read {
  const read = columnOf(expression, layer);
  if (!isNumber(read))
    throw new ServiceError(400, 'Unable to complete operation.', [`Not a number: ${expression}`]);
  return read;
}
const STATISTICS = ['count', 'sum', 'avg', 'min', 'max', 'var', 'stddev', 'percentile_cont'];
export function statistic(type: string, values: readonly Value[], parameter = 0.5): number | string | null {
  if (!STATISTICS.includes(type)) throw new UnknownRequest(`Statistic not computed: ${type}`);
  const present = values.filter((value) => value !== null) as number[];
  const { length } = present;
  if (type === 'count') return length;
  if (length === 0) return null;
  const sum = present.reduce((total, value) => total + value, 0);
  if (type === 'sum') return sum;
  if (type === 'avg') return sum / length;
  if (type === 'min' || type === 'max') {
    const sign = type === 'min' ? 1 : -1;
    return present.reduce((a, b) => (sign * compare(a, b) <= 0 ? a : b));
  }
  if (type === 'var' || type === 'stddev') {
    // Of a sample, as in most databases.
    if (length < 2) return null;
    const variance = present.reduce((total, value) => total + (value - sum / length) ** 2, 0) / (length - 1);
    return type === 'var' ? variance : Math.sqrt(variance);
  }
  const sorted = present.toSorted((a, b) => a - b);
  const position = parameter * (length - 1);
  const [low, high] = [sorted[Math.floor(position)], sorted[Math.ceil(position)]] as [number, number];
  return low + (high - low) * (position % 1);
}

/** The features of a layer that a query keeps, before their order and their pages. */
export function select(layer: Layer, params: Record<string, string>): Feature[] {
  const test = compile(params.where || '1=1', layer.fields);
  if (test.kind !== 'boolean') throw new UnknownRequest(`Not a condition: ${params.where}`);
  let found = layer.features.filter(({ attributes }) => test(attributes) === true);
  if (params.objectIds) {
    const ids = new Set(params.objectIds.split(',').map(Number));
    found = found.filter(({ attributes }) => ids.has(attributes.OBJECTID as number));
  }
  if (!params.geometry) return found;
  const relation = params.spatialRel || 'esriSpatialRelIntersects';
  if (params.geometryType !== 'esriGeometryEnvelope' || relation !== 'esriSpatialRelIntersects')
    throw new UnknownRequest(`Filter not computed: ${params.geometryType} ${relation}`);
  const area = JSON.parse(params.geometry) as Box & { spatialReference?: object };
  const from = area.spatialReference ? JSON.stringify(area.spatialReference) : params.inSR;
  const degrees = wkidOf(from) === 'degrees';
  const [xmin, ymin] = degrees ? fromDegrees([area.xmin, area.ymin]) : [area.xmin, area.ymin];
  const [xmax, ymax] = degrees ? fromDegrees([area.xmax, area.ymax]) : [area.xmax, area.ymax];
  // ponytail: the box of the feature, not its shape. A few neighbours too many in the statistics of an area.
  return found.filter(({ geometry }) => {
    const box = boxOf([geometry]);
    return box.xmin <= xmax && box.xmax >= xmin && box.ymin <= ymax && box.ymax >= ymin;
  });
}

const KNOWN = new Set(
  `f token where objectIds geometry geometryType spatialRel inSR outSR outFields returnGeometry returnCountOnly
  returnExtentOnly returnIdsOnly returnDistinctValues outStatistics groupByFieldsForStatistics orderByFields
  resultOffset resultRecordCount resultType maxRecordCountFactor returnCentroid returnExceededLimitFeatures`.split(
    /\s+/,
  ),
);
// They change the precision or the cache of an answer, not what it says.
const HARMLESS = new Set(
  `returnZ returnM returnTrueCurves maxAllowableOffset geometryPrecision cacheHint sqlFormat`.split(/\s+/),
);
const is = (value: string | undefined) => value === 'true';

export function query(layer: Layer, params: Record<string, string>): object {
  for (const [name, value] of Object.entries(params))
    if (value !== '' && !KNOWN.has(name) && !HARMLESS.has(name))
      throw new UnknownRequest(`Parameter of a query not known: ${name}=${value}`);
  if (params.f !== 'json') throw new UnknownRequest(`Format of a query not known: ${params.f}`);
  const names = layer.fields.map(({ name }) => name);
  const found = select(layer, params);
  const degrees = wkidOf(params.outSR) === 'degrees';
  const spatialReference = degrees ? { wkid: 4326, latestWkid: 4326 } : MERCATOR;
  const shown = (shape: Shape) => (degrees ? projected(shape, toDegrees) : shape);

  if (is(params.returnExtentOnly))
    return {
      extent:
        found.length === 0
          ? { xmin: 'NaN', ymin: 'NaN', xmax: 'NaN', ymax: 'NaN', spatialReference }
          : { ...boxOf(found.map(({ geometry }) => shown(geometry))), spatialReference },
      ...(is(params.returnCountOnly) ? { count: found.length } : {}),
    };

  const named = (asked: string) =>
    layer.fields.find(({ name }) => name.toUpperCase() === asked.toUpperCase());
  const list = (value: string | undefined) => (value ? value.split(',').map((name) => name.trim()) : []);
  let fields: Field[];
  let rows: { attributes: Row; geometry?: Shape; source: Row }[];
  if (params.outStatistics) {
    const statistics = (JSON.parse(params.outStatistics) as Statistic[]).map((asked, i) => {
      const type = asked.statisticType.toLowerCase();
      const own = named(asked.onStatisticField);
      const name = asked.outStatisticFieldName ?? `${type}_${i}`;
      if (asked.statisticParameters?.orderBy?.toUpperCase() === 'DESC')
        throw new UnknownRequest('A percentile from the top is not computed');
      const anyKind = ['count', 'min', 'max'].includes(type);
      return {
        type,
        read: (anyKind ? columnOf : numberOf)(asked.onStatisticField, layer),
        parameter: asked.statisticParameters?.value,
        // The first and the last date are dates.
        field:
          type === 'min' || type === 'max' ? { ...(own ?? double(name, name)), name } : double(name, name),
      };
    });
    // ponytail: one expression, or names. A comma inside an expression would need the reader of SQL.
    const asked = params.groupByFieldsForStatistics ?? '';
    const groups = (/^\s*(case|\()/i.test(asked) ? [asked] : list(asked)).map((expression, i) => ({
      // ASSUMPTION: the name of a column that is an expression.
      field: named(expression) ?? double(`EXPR_${i + 1}`, `EXPR_${i + 1}`),
      expression,
      read: columnOf(expression, layer),
    }));
    fields = [...groups, ...statistics].map(({ field }) => field);
    const grouped = Map.groupBy(found, ({ attributes }) =>
      JSON.stringify(groups.map(({ read }) => read(attributes))),
    );
    // Without groups there is one row, even over nothing.
    rows = (groups.length > 0 ? [...grouped.values()] : [found]).map((features) => {
      const keys = groups.map(({ field, expression, read }) => {
        const value = read(features[0]?.attributes ?? {}) as string | number | null;
        return { name: field.name, expression, value };
      });
      const attributes: Row = Object.fromEntries([
        ...keys.map(({ name, value }) => [name, value]),
        ...statistics.map(({ field, type, read, parameter }) => [
          field.name,
          statistic(
            type,
            features.map((feature) => read(feature.attributes)),
            parameter,
          ),
        ]),
      ]);
      return {
        attributes,
        source: {
          ...attributes,
          ...Object.fromEntries(keys.map(({ expression, value }) => [expression, value])),
        },
      };
    });
  } else {
    const asked = params.outFields === '*' ? names : list(params.outFields || 'OBJECTID');
    fields = asked.map((name) => {
      const field = named(name);
      if (!field) throw new ServiceError(400, 'Unable to complete operation.', [`Invalid field: ${name}`]);
      return field;
    });
    rows = found.map(({ attributes, geometry }) => ({
      attributes: Object.fromEntries(fields.map(({ name }) => [name, attributes[name] ?? null])),
      source: attributes,
      ...(params.returnGeometry === 'false' || is(params.returnDistinctValues) ? {} : { geometry }),
    }));
    if (is(params.returnDistinctValues))
      rows = [...new Map(rows.map((row) => [JSON.stringify(row.attributes), row])).values()];
  }
  // Counted once grouped, as the real layer does with distinct values.
  if (is(params.returnCountOnly)) return { count: rows.length };

  const order = params.orderByFields ?? '';
  for (const part of (/^\s*(case|\()/i.test(order) ? [order] : list(order)).reverse()) {
    const [, name = '', direction] = /^(.*?)(?:\s+(asc|desc))?$/is.exec(part) ?? [];
    const key = Object.keys(rows[0]?.source ?? {}).find(
      (known) => known.toUpperCase() === name.toUpperCase(),
    );
    if (rows.length > 0 && key === undefined)
      throw new ServiceError(400, 'Unable to complete operation.', [`Invalid field: ${name}`]);
    const sign = direction?.toLowerCase() === 'desc' ? -1 : 1;
    if (key !== undefined)
      rows = rows.toSorted((a, b) => sign * compare(a.source[key] ?? null, b.source[key] ?? null));
  }
  if (is(params.returnIdsOnly))
    return { objectIdFieldName: 'OBJECTID', objectIds: rows.map(({ source }) => source.OBJECTID) };

  const start = Number(params.resultOffset || 0);
  const most = layer.maxRecordCount * Number(params.maxRecordCountFactor || 1);
  const size = Math.min(Number(params.resultRecordCount || most), most);
  const exceeded = start + size < rows.length;
  const page =
    exceeded && params.returnExceededLimitFeatures === 'false' ? [] : rows.slice(start, start + size);
  const centered = is(params.returnCentroid) && layer.geometryType === 'esriGeometryPolygon';
  const centerOf = (shape: Shape) => {
    const [x, y] = centroid(partsOf(shown(shape))[0] as Point[]);
    return { x, y };
  };
  return {
    objectIdFieldName: 'OBJECTID',
    globalIdFieldName: '',
    ...(params.outStatistics ? {} : { geometryType: layer.geometryType, spatialReference }),
    fields,
    features: page.map(({ attributes, geometry }) => ({
      attributes,
      ...(geometry ? { geometry: shown(geometry) } : {}),
      ...(geometry && centered ? { centroid: centerOf(geometry) } : {}),
    })),
    ...(exceeded ? { exceededTransferLimit: true } : {}),
  };
}

/** The upper limits of `count` classes. `values` in increasing order. */
export function limitsOf(method: string, values: readonly number[], count: number, interval = 1): number[] {
  const [min, max] = [values[0], values.at(-1)] as [number, number];
  if (method === 'esriClassifyEqualInterval')
    return Array.from({ length: count }, (_, i) =>
      i === count - 1 ? max : min + ((max - min) * (i + 1)) / count,
    );
  if (method === 'esriClassifyQuantile')
    // ASSUMPTION: where the real server cuts equal values.
    return [
      ...new Set(
        Array.from(
          { length: count },
          (_, i) => values[Math.ceil((values.length * (i + 1)) / count) - 1] as number,
        ),
      ),
    ];
  if (method === 'esriClassifyStandardDeviation') {
    // ASSUMPTION: one class around the mean, then one for each interval, as many as the values need.
    const mean = statistic('avg', values) as number;
    const step = interval * ((statistic('stddev', values) as number | null) ?? 0);
    if (step === 0) return [max];
    const limits: number[] = [];
    for (let i = Math.ceil((min - mean) / step - 0.5); mean + (i + 0.5) * step < max; i++)
      if (mean + (i + 0.5) * step > min) limits.push(mean + (i + 0.5) * step);
    return [...limits, max];
  }
  if (method !== 'esriClassifyNaturalBreaks') throw new UnknownRequest(`Classes not computed: ${method}`);
  // Fisher's exact method: the smallest sum of squared distances to the means.
  const sums = [0];
  const squares = [0];
  for (const [i, value] of values.entries()) {
    sums.push((sums[i] as number) + value);
    squares.push((squares[i] as number) + value * value);
  }
  const cost = (from: number, to: number) => {
    const sum = (sums[to] as number) - (sums[from] as number);
    return (squares[to] as number) - (squares[from] as number) - (sum * sum) / (to - from);
  };
  const classes = Math.min(count, new Set(values).size);
  let best = values.map((_, i) => cost(0, i + 1));
  const cuts: number[][] = [];
  for (let k = 1; k < classes; k++) {
    const cut: number[] = [];
    best = values.map((_, end) => {
      let least = Infinity;
      for (let from = k; from <= end; from++) {
        const total = (best[from - 1] as number) + cost(from, end + 1);
        if (total < least) {
          least = total;
          cut[end] = from;
        }
      }
      return least;
    });
    cuts.push(cut);
  }
  const limits = [max];
  let end = values.length - 1;
  for (const cut of cuts.reverse()) {
    end = (cut[end] as number) - 1;
    limits.unshift(values[end] as number);
  }
  return limits;
}

type Classification = {
  type: string;
  classificationField?: string;
  classificationMethod?: string;
  breakCount?: number;
  standardDeviationInterval?: number;
  normalizationType?: string;
  normalizationField?: string;
  uniqueValueFields?: string[];
};
// ASSUMPTION: the answer for classes is not shown in the documentation. Its form is that of the renderer.
export function generateRenderer(layer: Layer, params: Record<string, string>): object {
  for (const [name, value] of Object.entries(params))
    if (value !== '' && !['f', 'token', 'where', 'classificationDef'].includes(name))
      throw new UnknownRequest(`Parameter of generateRenderer not known: ${name}=${value}`);
  const asked = JSON.parse(params.classificationDef ?? '{}') as Classification;
  const rows = select(layer, { where: params.where ?? '' }).map(({ attributes }) => attributes);
  if (asked.type === 'uniqueValueDef' && asked.uniqueValueFields?.length === 1) {
    const read = compile(asked.uniqueValueFields[0] as string, layer.fields);
    const groups = Map.groupBy(rows, (row) => String(read(row) ?? '<Null>'));
    return {
      type: 'uniqueValue',
      field1: asked.uniqueValueFields[0],
      field2: '',
      field3: '',
      fieldDelimiter: ',',
      uniqueValueInfos: [...groups]
        .sort(([a], [b]) => compare(a, b))
        .map(([value, { length }]) => ({ value, count: length, label: value, description: '' })),
    };
  }
  const {
    classificationField = '',
    classificationMethod = '',
    normalizationType,
    normalizationField,
  } = asked;
  if (asked.type !== 'classBreaksDef')
    throw new UnknownRequest(`Classes not known: ${params.classificationDef}`);
  const read = numberOf(classificationField, layer);
  const total = statistic('sum', rows.map(read)) as number | null;
  const divide = normalizationField ? numberOf(normalizationField, layer) : null;
  const values = rows
    .flatMap((row) => {
      const value = read(row);
      if (typeof value !== 'number') return [];
      if (!normalizationType) return value;
      if (normalizationType === 'esriNormalizeByPercentOfTotal') return (value / (total ?? 1)) * 100;
      if (normalizationType === 'esriNormalizeByLog') return value > 0 ? Math.log10(value) : [];
      const by = divide?.(row);
      if (normalizationType !== 'esriNormalizeByField' || by === undefined)
        throw new UnknownRequest(`Normalisation not known: ${params.classificationDef}`);
      return typeof by === 'number' && by !== 0 ? value / by : [];
    })
    .sort((a, b) => a - b);
  const limits =
    values.length === 0
      ? []
      : limitsOf(classificationMethod, values, asked.breakCount ?? 5, asked.standardDeviationInterval);
  return {
    type: 'classBreaks',
    field: classificationField,
    classificationMethod,
    ...(normalizationType ? { normalizationType, normalizationField } : {}),
    ...(normalizationType === 'esriNormalizeByPercentOfTotal' ? { normalizationTotal: total } : {}),
    minValue: values[0] ?? null,
    classBreakInfos: limits.map((limit, i) => ({
      classMinValue: i === 0 ? values[0] : limits[i - 1],
      classMaxValue: limit,
      label: `${i === 0 ? values[0] : limits[i - 1]} - ${limit}`,
      description: '',
    })),
  };
}

export function describeLayer(layer: Layer): object {
  const lacking = Object.fromEntries((layer.cannot ?? []).map((name) => [name, false]));
  return {
    currentVersion: 11.5,
    id: layer.id,
    name: layer.name,
    type: 'Feature Layer',
    description: 'Synthetic data',
    copyrightText: 'Invented data',
    defaultVisibility: true,
    editingInfo: { lastEditDate: LAST_EDIT },
    relationships: [],
    isDataVersioned: false,
    hasAttachments: false,
    htmlPopupType: 'esriServerHTMLPopupTypeNone',
    displayField: layer.nameField,
    typeIdField: null,
    subtypeField: null,
    geometryType: layer.geometryType,
    minScale: 0,
    maxScale: 0,
    extent: { ...boxOf(layer.features.map(({ geometry }) => geometry)), spatialReference: MERCATOR },
    drawingInfo: { renderer: layer.renderer, transparency: 0, labelingInfo: null },
    hasM: false,
    hasZ: false,
    allowGeometryUpdates: false,
    objectIdField: 'OBJECTID',
    globalIdField: '',
    fields: layer.fields.map((field) => ({
      ...field,
      domain: null,
      nullable: field !== id,
      editable: false,
    })),
    indexes: [],
    types: [],
    templates: [],
    maxRecordCount: layer.maxRecordCount,
    // Neither PBF nor quantised coordinates, which a real layer offers: the answers here stay readable.
    supportedQueryFormats: 'JSON',
    supportsCoordinatesQuantization: false,
    capabilities: 'Query',
    supportsStatistics: true,
    supportsAdvancedQueries: true,
    useStandardizedQueries: true,
    advancedQueryCapabilities: {
      useStandardizedQueries: true,
      supportsStatistics: true,
      supportsPercentileStatistics: true,
      supportsHavingClause: false,
      supportsOrderBy: true,
      supportsDistinct: true,
      supportsCountDistinct: false,
      supportsPagination: true,
      supportsReturningQueryExtent: true,
      supportsQueryWithDistance: false,
      supportsSqlExpression: true,
      ...lacking,
    },
    ...lacking,
    dateFieldsTimeReference: { timeZone: 'UTC', respectsDaylightSaving: false },
  };
}

export const describeService = (added: readonly Layer[] = []) => ({
  currentVersion: 11.5,
  serviceDescription: 'Synthetic data',
  hasVersionedData: false,
  maxRecordCount: 1000,
  supportedQueryFormats: 'JSON',
  capabilities: 'Query',
  spatialReference: MERCATOR,
  allowGeometryUpdates: false,
  units: 'esriMeters',
  layers: [...LAYERS, ...added].map(({ id, name, geometryType }) => ({
    id,
    name,
    parentLayerId: -1,
    defaultVisibility: true,
    subLayerIds: null,
    minScale: 0,
    maxScale: 0,
    type: 'Feature Layer',
    geometryType,
  })),
  tables: [],
});
