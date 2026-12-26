import { type DataBinding, type DataRequest, neutralRequest, type OwnIndicator, ownRef } from '../index.ts';

/** A statistic that the author of a page wrote for the block of this identifier. */
export const ownData = (
  block: string,
  indicator: Partial<OwnIndicator> = {},
  request: Partial<DataRequest> = {},
): Extract<DataBinding, { from: 'own' }> => ({
  from: 'own',
  indicator: {
    ...{ name: 'Prix', date: null, entityFields: {}, dimensions: [], measure: { kind: 'count' } },
    source: { layerUrl: 'https://maps.example/rest/services/Parts/FeatureServer/0', label: 'Pièces' },
    ...{ unit: '', decimals: 0, additivity: 'sum', direction: 'neutral', disclosureThreshold: 5 },
    ...indicator,
  },
  request: {
    ...{ ...neutralRequest(), indicator: ownRef(block), groupBy: { kind: 'none' }, compare: 'none' },
    ...request,
  },
});
