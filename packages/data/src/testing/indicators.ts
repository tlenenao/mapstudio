/** Invented indicators on the synthetic corpus, for the tests of the whole project. */
import type { Indicator } from '@mapstudio/core';

export const REPAIRS: Indicator = {
  id: 'repairs',
  version: 1,
  name: 'Réparations',
  definition: 'Nombre de vélos réparés.',
  source: {
    layerUrl: 'https://portal.example/server/rest/services/Synthetic/Repairs/MapServer/0',
    label: 'Suivi des réparations',
  },
  measure: { kind: 'count' },
  date: { field: 'repaired_on', precision: 'day' },
  entityFields: { zone: 'zone_code' },
  dimensions: [
    { id: 'zone', name: 'Zone', field: 'zone_code', labelField: 'zone_name' },
    { id: 'outcome', name: 'Issue', field: 'outcome' },
  ],
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};

export const PARTS: Indicator = {
  ...REPAIRS,
  id: 'parts',
  name: 'Pièces changées',
  definition: 'Nombre de pièces changées pendant les réparations.',
  measure: { kind: 'sum', field: 'parts' },
};

export const WAIT_TIME: Indicator = {
  ...REPAIRS,
  id: 'wait-time',
  name: 'Attente moyenne',
  definition: 'Durée moyenne entre l’arrivée du vélo et le début de sa réparation.',
  measure: { kind: 'mean', field: 'wait_min' },
  unit: 'min',
  decimals: 1,
  additivity: 'ratio',
  direction: 'down-is-good',
};

export const WAIT_P90: Indicator = {
  ...WAIT_TIME,
  id: 'wait-p90',
  name: 'Attente, 9e décile',
  definition: 'Durée sous laquelle restent 90 % des attentes.',
  measure: { kind: 'percentile', field: 'wait_min', percentile: 0.9 },
  additivity: 'none',
};

export const FAILURE_RATE: Indicator = {
  ...REPAIRS,
  id: 'failure-rate',
  name: 'Taux d’échec',
  definition: 'Part des réparations qui ont échoué.',
  measure: {
    kind: 'rate',
    numerator: { kind: 'count', where: "outcome = 'failed'" },
    denominator: { kind: 'count' },
    per: 100,
  },
  unit: '%',
  decimals: 1,
  additivity: 'ratio',
  direction: 'down-is-good',
};
