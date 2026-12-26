// Computes a few figures from public layers with the code of the application, and again from their rows.
// Run by .github/workflows/nightly.yml. Never a required check: these servers are not ours, and may stop or change.
// Their layers are public, so they are named here. The log gets our names and codes, never a text of a server.
import { indicatorSchema, neutralRequest } from '../packages/core/src/index.ts';
import { createDataClient } from '../packages/data/src/index.ts';
import { compute } from '../packages/data/src/runtime/compute.ts';

const ESRI_FRANCE = 'https://services.arcgis.com/d3voDfTFbHOCRwVR/arcgis/rest/services';
const SAMPLES = 'https://sampleserver6.arcgisonline.com/arcgis/rest/services';
// One for each way of answering. Small layers, below one page of rows.
export const LAYERS = [
  {
    ...{ name: 'hosted layer, mean with its spread', field: 'hauteur_totale', kind: 'mean', by: 'code_reg' },
    url: `${ESRI_FRANCE}/EnR___Localisation_des_mâts_éoliens/FeatureServer/0`,
  },
  // Fails when a percentile follows another statistic.
  {
    ...{ name: 'map service, median', field: 'MED_AGE', kind: 'percentile', by: 'SUB_REGION' },
    url: `${SAMPLES}/Census/MapServer/3`,
  },
  // Counts the empty values too.
  {
    ...{ name: 'map service over a file, mean', field: 'num_deaths', kind: 'mean', by: null },
    url: `${SAMPLES}/Earthquakes_Since1970/MapServer/0`,
  },
];

const never = new AbortController().signal;
const refuse = async () => {
  throw new Error('the check is anonymous');
};
const setup = {
  tokens: { freshToken: refuse, refresh: refuse },
  trustedUrls: [],
  zonings: [],
  thresholds: () => [],
};

/** The same figure, from the rows that have a value. Null when they do not all come. */
async function fromRows({ url, field, kind }) {
  const params = { f: 'json', where: `${field} IS NOT NULL`, outFields: field, returnGeometry: 'false' };
  const answer = await fetch(`${url}/query?${new URLSearchParams(params)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  const { features, exceededTransferLimit } = await answer.json();
  if (!features?.length || exceededTransferLimit) return null;
  const values = features.map(({ attributes }) => attributes[field]).sort((a, b) => a - b);
  if (kind === 'mean') return values.reduce((sum, value) => sum + value, 0) / values.length;
  const middle = (values.length - 1) / 2;
  return (values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2;
}

/** Some servers say that they are down with a status of 200: an error in JSON, or a page. */
async function isDown({ url }) {
  try {
    const answer = await fetch(`${url}?f=json`, { signal: AbortSignal.timeout(30_000) });
    // Any other status is a layer that has gone: a change.
    return answer.ok ? (await answer.json()).error?.code >= 500 : answer.status >= 500;
  } catch {
    return true;
  }
}

export async function check(layer) {
  const { url, field, kind, by } = layer;
  const measure = kind === 'mean' ? { kind, field } : { kind, field, percentile: 0.5 };
  const indicator = indicatorSchema.parse({
    ...{ id: 'x', version: 1, name: 'x', definition: 'x', source: { layerUrl: url, label: 'x' }, measure },
    ...{ date: null, entityFields: {}, unit: '', decimals: 1, additivity: 'none', direction: 'neutral' },
    dimensions: by ? [{ id: 'by', name: 'by', field: by }] : [],
    disclosureThreshold: null,
  });
  const request = {
    ...{ ...neutralRequest(), indicator: 'x@1', compare: 'none', spread: by !== null && kind === 'mean' },
    groupBy: by ? { kind: 'dimension', dimension: 'by', limit: 50 } : { kind: 'none' },
  };
  const now = new Date();
  const scope = { period: { kind: 'year', year: now.getUTCFullYear() }, entity: null };
  const place = { today: now.toISOString().slice(0, 10), timeZone: 'Europe/Paris' };
  const client = createDataClient({ ...setup, now: Date.now, compute: async (input) => compute(input) });
  try {
    const { total } = await client.run(indicator, request, { ...scope, ...place }, never);
    const expected = await fromRows(layer).catch(() => null);
    if (expected === null) return 'unavailable';
    return Math.abs(total - expected) <= 1e-6 * Math.abs(expected) ? 'same figure' : 'another figure';
  } catch ({ code = 'unexpected' }) {
    return ['timeout', 'unreachable'].includes(code) || (await isDown(layer))
      ? 'unavailable'
      : `error ${code}`;
  }
}

if (import.meta.main) {
  const results = [];
  // One after the other: a small load for a server that is not ours.
  for (const layer of LAYERS) {
    const result = await check(layer);
    console.log(`${layer.name}: ${result}`);
    results.push(result);
  }
  if (results.includes('unavailable')) console.log('::warning::A public server did not answer.');
  const isRight = (result) => result === 'same figure' || result === 'unavailable';
  // Red as well when nothing answers: otherwise nobody would notice a check that no longer checks anything.
  process.exitCode = results.every(isRight) && results.includes('same figure') ? 0 : 1;
}
