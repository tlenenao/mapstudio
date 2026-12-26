import {
  composeRequestSchema,
  createRequestSchema,
  DEFAULT_THEME,
  neutralOptions,
  neutralRequest,
  newDefinition,
  newMapBlock,
} from '../../packages/core/src/index.ts';

const [ZONES, POINTS] = [500, 230];
const code = (_, i) => `Z${i}`;
// A closed contour with waves: nothing in it can be left out.
const ringOf = (zone) =>
  Array.from({ length: POINTS }, (_, i) => {
    const angle = (2 * Math.PI * (i % (POINTS - 1))) / (POINTS - 1);
    const radius = 900 + 90 * Math.sin(9 * angle);
    return [
      Math.round(600_000 + 2000 * (zone % 25) + radius * Math.cos(angle)),
      Math.round(6_800_000 + 2000 * Math.floor(zone / 25) + radius * Math.sin(angle)),
    ];
  });

/** The heaviest page that the service sends to have it composed: four maps, each with 2 MB of contours. */
export function fourMaps() {
  const codes = Array.from({ length: ZONES }, code);
  const request = { ...neutralRequest(), indicator: 'repairs@1', compare: 'none' };
  const maps = Array.from({ length: 4 }, (_, order) => ({
    ...{
      id: `map-${order}`,
      type: 'chart',
      kind: 'schematic-map',
      mode: 'auto',
      alt: null,
      title: null,
      group: null,
    },
    options: neutralOptions(),
    data: {
      from: 'catalogue',
      request: { ...request, groupBy: { kind: 'dimension', dimension: 'area', limit: 50 } },
    },
    placement: { mode: 'grid', slot: 'main', order, span: null },
  }));
  const sources = {
    ...{ id: 'sources', type: 'text', role: 'sources', mode: 'locked', alt: null, group: null },
    placement: { mode: 'grid', slot: 'footer', order: 0, span: null },
    text: [{ kind: 'body', align: 'left', runs: [{ text: 'Source : Atelier' }] }],
  };
  const result = {
    ...{ indicator: 'repairs@1', name: 'Réparations', unit: '', decimals: 0, additivity: 'sum' },
    ...{ direction: 'neutral', period: null, compare: 'none', total: (ZONES * (ZONES - 1)) / 2 },
    grouping: { kind: 'dimension', dimension: 'area', name: 'Zone' },
    points: codes.map((key, value) => ({ key, label: `Zone ${value}`, value })),
    source: { label: 'Atelier', updatedAt: null, queriedAt: '2026-01-15T09:00:00.000Z' },
  };
  const shapes = {
    zoning: 'zone',
    zones: codes.map((one, i) => ({ code: one, name: `Zone ${i}`, rings: [ringOf(i)] })),
  };
  return composeRequestSchema.parse({
    definition: {
      ...newDefinition('page-1'),
      pages: [{ id: 'page-1', grid: null, blocks: [...maps, sources] }],
    },
    ...{ layout: null, theme: DEFAULT_THEME, timeZone: 'Europe/Paris' },
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1 },
    results: maps.map(({ id }) => ({ block: id, result, others: [], reference: null, shapes })),
    about: { indicators: [], subjects: [], entityName: null, licences: [], defaultLicence: null },
  });
}

/** What creates an infographic with these maps, by page. */
export function withMapBlocks(maps) {
  const pages = maps.map((ids, i) => ({
    ...{ id: `page-${i + 1}`, grid: null },
    blocks: ids.map((id, order) => newMapBlock(id, { mode: 'grid', slot: 'main', order, span: null })),
  }));
  return createRequestSchema.parse({ definition: { ...newDefinition('page-1'), pages }, layout: null });
}
