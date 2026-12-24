import { readFile } from 'node:fs/promises';
import { neutralRequest } from '@mapstudio/core';
import { afterEach, expect, test, vi } from 'vitest';
import { parseCapabilities } from '../planner/capabilities.ts';
import { planRequest } from '../planner/plan.ts';
import { REPAIRS } from '../testing/indicators.ts';
import type { WorkerMessage } from './compute.worker.ts';

afterEach(() => vi.unstubAllGlobals());

// The network guard of the tests does not cover Workers.
const NETWORK =
  /\b(?:fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|importScripts|sendBeacon)\b|\bimport\s*\(/;
const IMPORT = /(?:^|\n)\s*(?:import|export)\s(?:[^;'"]*?\sfrom\s)?\s*['"]([^'"]+)['"]/g;

test('the Worker and all it imports have no way to reach the network', async () => {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const read = async (url: URL) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const text = await readFile(url, 'utf8');
    expect(NETWORK.exec(text)?.[0], url.pathname).toBe(undefined);
    for (const [, name = ''] of text.matchAll(IMPORT)) {
      if (name.startsWith('.')) await read(new URL(name, url));
      else if (name === '@mapstudio/core') await read(new URL('../../../core/src/index.ts', import.meta.url));
      else if (name === '@mapstudio/core/schema')
        await read(new URL('../../../core/src/schema/index.ts', import.meta.url));
      else packages.add(name);
    }
  };
  await read(new URL('./compute.worker.ts', import.meta.url));
  expect([...seen].map((href) => href.split('/').at(-1))).toEqual(
    expect.arrayContaining(['compute.ts', 'disclosure.ts', 'plan.ts', 'data.ts']),
  );
  expect([...seen].filter((href) => /request|token|client/.test(href.split('/').at(-1) ?? ''))).toEqual([]);
  expect([...packages].filter((name) => /esri|^node:/.test(name))).toEqual([]);
});
test('it answers with the result, or with the code of the error', async () => {
  const postMessage = vi.fn();
  vi.stubGlobal('postMessage', postMessage);
  vi.stubGlobal('onmessage', null);
  await import('./compute.worker.ts');
  const layer = parseCapabilities({
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID' },
      { name: 'repaired_on', type: 'esriFieldTypeDate' },
    ],
    capabilities: 'Query',
    maxRecordCount: 10,
    supportsStatistics: true,
  });
  const request = {
    ...({ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' } as const),
    ...neutralRequest(),
  };
  const scope = {
    period: { kind: 'year', year: 2024 },
    entity: null,
    today: '2026-01-15',
    timeZone: 'UTC',
  } as const;
  const plan = planRequest(REPAIRS, request, layer, scope);
  const input = { indicator: REPAIRS, request, plan, tables: [], updatedAt: null, queriedAt: '' };
  const send = (data: unknown) =>
    (globalThis as unknown as { onmessage: (event: { data: WorkerMessage }) => void }).onmessage({
      data: data as WorkerMessage,
    });
  // Not a computation yet: nothing is answered.
  send({ table: 0, rows: [{ n: 7 }] });
  expect(postMessage).not.toHaveBeenCalled();
  send({ input });
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({ result: { total: 7 } });
  // One more row than a total can have.
  send({ table: 0, rows: [{ n: 8 }] });
  send({ input });
  expect(postMessage.mock.lastCall?.[0]).toEqual({ code: 'unexpected', reason: null });
  // A bug, whose message could quote a row.
  send({ input: null });
  expect(postMessage.mock.lastCall?.[0]).toEqual({ code: 'unexpected', reason: null });
});
