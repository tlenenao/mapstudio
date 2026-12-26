import type { Zoning } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import { createDataClient } from '../runtime/client.ts';
import { drawn, layerAnswer, ZONE_ROWS, ZONES } from '../testing/zonings.ts';

const AREAS: Zoning = { ...ZONES, hasShapes: true };
const never = new AbortController().signal;
const entity = (code: string) => ({ level: 'zone', code });

test('the extent of an entity is read once for the session, without its contour', async () => {
  const asked: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const params = Object.fromEntries(new URLSearchParams(String(init.body)));
    const isQuery = url.endsWith('/query');
    if (isQuery) asked.push(params);
    return Response.json(layerAnswer(drawn(ZONE_ROWS), params, isQuery, {}));
  });
  const client = createDataClient({
    tokens: { freshToken: async () => ({ token: 't' }), refresh: async () => ({ token: 't' }) },
    ...{ trustedUrls: [], now: () => 0, zonings: [AREAS], thresholds: () => [] },
  });
  const read = (code: string) => client.extent(AREAS, entity(code), 3857, never);
  const first = await read('Z01');
  expect(first).toEqual({ xmin: 600_000, ymin: 200_000, xmax: 610_000, ymax: 210_000 });
  expect(await read('Z01')).toBe(first);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ returnExtentOnly: 'true', returnGeometry: 'false', outSR: '3857' });
  expect(asked[0]?.where).toContain("'Z01'");
  // A code that nobody has: not the extent of everything, nor a place at 0.
  const refused = await read('nowhere').catch((error: DataError) => error.code);
  expect(refused).toBe('refused');
  vi.unstubAllGlobals();
});
