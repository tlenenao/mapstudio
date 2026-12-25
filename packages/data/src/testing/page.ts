/** The blocks of an invented page, as the planner and `compute` give them. */
import { neutralRequest } from '@mapstudio/core';
import type { Asked } from '../../../core/src/disclosure/testing/index.ts';
import type { World } from '../../../core/src/disclosure/testing/small.ts';
import type { LayerCapabilities } from '../planner/capabilities.ts';
import { planRequest } from '../planner/plan.ts';
import { compute, type Table } from '../runtime/compute.ts';
import { answerQuery, type LayerRow } from './layer.ts';

const TEXTS = ['zone_code', 'region_code', 'kind', 'outcome'];
const layer: LayerCapabilities = {
  objectIdField: 'OBJECTID',
  fields: new Map([
    ['OBJECTID', 'esriFieldTypeOID'],
    ['repaired_on', 'esriFieldTypeDateOnly'],
    ['minutes', 'esriFieldTypeInteger'],
    ...TEXTS.map((field) => [field, 'esriFieldTypeString'] as const),
  ]),
  maxRecordCount: 100_000,
  ...{ statistics: true, percentiles: true, orderBy: true, orderByStatistics: true },
  ...{ pagination: true, aggregatedPagination: true, lastEditDate: null, dataEditDate: null },
  domains: new Map(),
  timeZones: new Map(),
};

const known = new WeakMap<World, LayerRow[]>();
/** One row for each repair. */
function rowsOf(world: World, regionOf: Readonly<Record<string, string>>): LayerRow[] {
  const rows =
    known.get(world) ??
    world.flatMap(({ zone, kind, month, failed, count, minutes }) =>
      Array.from({ length: count }, (_, i): LayerRow => {
        const each = Math.floor(minutes / count);
        return {
          ...{ repaired_on: `${month}-15`, zone_code: zone, region_code: regionOf[zone] ?? null, kind },
          outcome: failed ? 'failed' : 'fixed',
          minutes: i === 0 ? minutes - each * (count - 1) : each,
        };
      }),
    );
  rows.forEach((row, i) => {
    row.OBJECTID = i + 1;
  });
  known.set(world, rows);
  return rows;
}

export const computedAnswer =
  (regionOf: Readonly<Record<string, string>>) =>
  (world: World, { indicator, period, by, split, limit, entity, compared, spread = false }: Asked) => {
    const grouped = (some: Asked['by']) =>
      some.kind === 'dimension' ? { kind: some.kind, dimension: some.dimension, limit } : some;
    const request = {
      ...neutralRequest(),
      indicator: `${indicator.id}@${indicator.version}`,
      groupBy: grouped(by),
      splitBy: split ? grouped(split) : null,
      compare: compared ? 'previous-year' : 'none',
      spread,
    } as Parameters<typeof planRequest>[1];
    const scope = {
      period: { kind: 'between', ...period },
      ...{ entity, today: '2025-01-15', timeZone: 'UTC' },
    } as const;
    const plan = planRequest(indicator, request, layer, scope);
    if (plan.kind === 'refused') throw new Error(plan.reason);
    const rows = rowsOf(world, regionOf);
    const tables = plan.queries.map(({ params }): Table => {
      const answer = answerQuery(rows, params, layer);
      return 'features' in answer ? answer.features.map(({ attributes }) => attributes) : [];
    });
    const queriedAt = '2025-01-15T10:00:00.000Z';
    return {
      result: compute({ indicator, request, plan, tables, updatedAt: null, queriedAt }),
      ...{ indicator, entity },
    };
  };
