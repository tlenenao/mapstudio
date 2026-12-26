/** Invented indicators on the synthetic corpus, for the tests of the whole project. */
import type { AppSettings, Indicator } from '@mapstudio/core';

export const REPAIRS: Indicator = {
  id: 'repairs',
  version: 1,
  subject: 'workshop',
  name: 'Réparations',
  definition: 'Nombre de vélos réparés.',
  keywords: ['atelier', 'vélo'],
  icon: null,
  updateEvery: 'month',
  source: {
    layerUrl: 'https://portal.example/server/rest/services/Synthetic/Repairs/MapServer/0',
    label: 'Suivi des réparations',
  },
  measure: { kind: 'count' },
  date: { field: 'repaired_on', precision: 'day', finest: 'day' },
  entityFields: { zone: 'zone_code' },
  dimensions: [
    { id: 'zone', name: 'Zone', field: 'zone_code', labelField: 'zone_name', zoning: 'zone' },
    { id: 'outcome', name: 'Issue', field: 'outcome', zoning: null },
  ],
  references: [],
  sentence: { subject: 'les réparations', plural: true },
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
  sentence: { subject: 'les pièces changées', plural: true },
};

export const WAIT_TIME: Indicator = {
  ...REPAIRS,
  id: 'wait-time',
  name: 'Attente moyenne',
  definition: 'Durée moyenne entre l’arrivée du vélo et le début de sa réparation.',
  measure: { kind: 'mean', field: 'wait_min' },
  sentence: { subject: 'l’attente moyenne', plural: false },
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
  sentence: { subject: 'le neuvième décile de l’attente', plural: false },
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
  sentence: { subject: 'le taux d’échec', plural: false },
  unit: '%',
  decimals: 1,
  additivity: 'ratio',
  direction: 'down-is-good',
};

/** What the service answers when nothing but one indicator is published. */
export const SETTINGS: AppSettings = {
  trustedUrls: [],
  publicUrls: [],
  timeZone: 'Europe/Berlin',
  subjects: [],
  indicators: [REPAIRS],
  skins: [],
  ownSkins: [],
  policies: [],
  thresholds: [],
  protectedLayers: [],
  zonings: [],
  licences: [],
  defaultLicence: null,
  projection: null,
  charter: null,
  maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
  rights: [],
  assistant: null,
  jobs: false,
};
