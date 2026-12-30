/** In a process of its own, as the service runs: what the largest page asks of its memory, and of its time. */
import type { ComputeInput } from '@mapstudio/data';
import { compute, createDataClient } from '@mapstudio/data';
import { type LayerRow, LOCATED, layerAnswer } from '@mapstudio/data/testing';
import { type BlockFailed, MAX_JOB_ROWS, readFigures } from '../jobs/data.ts';
import { chart, indicatorsOf, pageWith } from './figures.ts';

const make = (count: number): LayerRow[] =>
  Array.from({ length: count }, (_, i) => ({
    ...{ OBJECTID: i + 1, zone_code: `Z${i % 50}`, zone_name: `Zone ${i % 50}`, wait_min: i % 97 },
    repaired_on: Date.UTC(2024, i % 12, 1 + (i % 28)),
  }));
let rows = make(MAX_JOB_ROWS);
globalThis.fetch = (async (url, init) => {
  const params = Object.fromEntries(new URLSearchParams(String(init?.body)));
  const answer = layerAnswer(rows, params, String(url).endsWith('/query'), { maxRecordCount: 2000 });
  // Without percentiles in the layer, the rows themselves are read.
  const advanced = answer.advancedQueryCapabilities as object | undefined;
  return Response.json({
    ...answer,
    ...(advanced && { advancedQueryCapabilities: { ...advanced, supportsPercentileStatistics: false } }),
  });
}) as typeof fetch;

const P90 = { ...LOCATED, measure: { kind: 'percentile', field: 'wait_min', percentile: 90 } } as const;
const by = { kind: 'dimension', dimension: 'zone', limit: 60 } as const;
const page = pageWith(chart('heavy', { groupBy: by }));
const tokens = { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) };
const common = { trustedUrls: ['https://portal.example/server'], thresholds: () => [] };
const now = new Date('2026-01-15T10:00:00Z');
const signal = new AbortController().signal;
const read = () =>
  readFigures(page, {
    ...{ lease: tokens, trustedUrls: common.trustedUrls, now, signal, indicators: indicatorsOf(P90) },
    settings: { zonings: [], projection: null, thresholds: [], timeZone: 'Etc/UTC', indicators: [] },
  });

// Two at once, as the jobs of the service.
await Promise.all([read(), read()]);
const megabytes = process.resourceUsage().maxRSS / 1024;

let input: ComputeInput | undefined;
const client = createDataClient({
  ...{ ...common, tokens, now: Date.now },
  compute: async (given) => {
    input = given;
    return compute(given);
  },
});
const block = page.pages[0]?.blocks[0];
if (block?.type !== 'chart' || block.data.from !== 'catalogue') throw new Error('No request');
const scope = { ...page.parameters, today: '2026-01-15', timeZone: 'Etc/UTC' };
await client.run(P90, block.data.request, scope, signal);
if (!input) throw new Error('Nothing computed');
// The best of ten: another program may hold the processor.
let milliseconds = Number.POSITIVE_INFINITY;
for (let i = 0; i < 10; i++) {
  const start = performance.now();
  compute(input);
  milliseconds = Math.min(milliseconds, performance.now() - start);
}

rows = make(25_000);
const refused = await read().then(
  () => null,
  ({ failure, block }: BlockFailed) => ({ failure, block }),
);
const count = input.tables.reduce((sum, { length }) => sum + length, 0);
console.log(JSON.stringify({ megabytes, milliseconds, refused, read: count }));
