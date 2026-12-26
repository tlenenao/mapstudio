import { type DataBinding, type DataRequest, type Indicator, neutralRequest, ownRef } from '../index.ts';

/** A statistic that the author of a page wrote for the block of this identifier. */
export function ownData(
  block: string,
  indicator: Partial<Indicator> = {},
  request: Partial<DataRequest> = {},
): Extract<DataBinding, { from: 'own' }> {
  const ref = ownRef(block);
  return {
    from: 'own',
    indicator: {
      ...{ id: ref.slice(0, -2), version: 1, name: 'Prix', definition: 'Prix des pièces.', subject: null },
      ...{ keywords: [], icon: null, updateEvery: null, date: null, entityFields: {}, dimensions: [] },
      source: { layerUrl: 'https://maps.example/rest/services/Parts/FeatureServer/0', label: 'Pièces' },
      measure: { kind: 'count' },
      ...{ references: [], sentence: null, unit: '', decimals: 0, additivity: 'sum', direction: 'neutral' },
      disclosureThreshold: 5,
      ...indicator,
    },
    request: { ...neutralRequest(), indicator: ref, groupBy: { kind: 'none' }, compare: 'none', ...request },
  };
}
