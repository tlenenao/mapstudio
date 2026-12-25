import { setTimeout } from 'node:timers/promises';
import { DEFAULT_THEME, opsSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { config, fakePortal, open, startService } from '../testing/service.ts';

const URL = '/api/ops';
const PDF = () => new Response('%PDF-file', { headers: { 'content-length': '9' } });
const exportOf = (output = 'pdf') => ({
  output,
  document: {
    ...{ version: 1, title: 'Bilan', language: 'fr', bleed: 0, theme: DEFAULT_THEME },
    ...{ pages: [{ title: 'Page 1', format: 'square', blocks: [] }], files: [] },
    metadata: {
      author: 'Zoé Exemple',
      date: '2026-01-15T10:00:00.000Z',
      revision: 1,
      sources: [],
      dataDate: null,
    },
  },
});

describeWithDatabase('the supervision', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  portal.groups.jade = [config.adminGroupId as string];
  let answer: (init: RequestInit) => Promise<Response>;
  const fetch = async (url: string | globalThis.URL, init: RequestInit) =>
    String(url).startsWith('http://render.example') ? answer(init) : portal.fetch(url, init);
  const service = startService(database, { fetch });
  const read = async () => {
    const { status, body } = await service.as('jade')('GET', URL);
    expect(status).toBe(200);
    return opsSchema.parse(body);
  };
  const measureOf = async (name: string) => (await read()).measures.find((one) => one.name === name);
  beforeEach(() => {
    answer = async () => PDF();
  });
  afterEach(async () => void (await sql`truncate counters, exports`.execute(database)));

  test('only for the right to change the settings', async () => {
    const { status, body } = await service.as('amber')('GET', URL);
    expect([status, body]).toEqual([403, { error: 'forbidden' }]);
  });
  test('nothing measured yet: nulls, and every name', async () => {
    const { measures, ...rest } = await read();
    expect(rest).toEqual({
      ...{ since: '2025-12-17', days: 30, exports: { running: 0 }, failures: [] },
      databaseBytes: expect.any(Number),
    });
    expect(rest.databaseBytes).toBeGreaterThan(1_000_000);
    expect(measures).toHaveLength(8);
    expect(measures[1]).toEqual({ name: 'interaction', count: 0, budget: 200, within: null, p75: null });
  });
  test('100 measures, 80 of them within 200 ms, over 30 days', async () => {
    await sql`insert into counters values
      ('2026-01-15', 'interaction', 3, 50), ('2025-12-17', 'interaction', 1, 30), ('2026-01-14', 'interaction', 15, 20),
      ('2025-12-16', 'interaction', 15, 900), ('2026-01-15', 'open', 15, 1)`.execute(database);
    expect(await measureOf('interaction')).toMatchObject({ count: 100, within: 0.8, p75: 200 });
    // Longer than the last edge: how much is not known.
    expect(await measureOf('open')).toMatchObject({ count: 1, within: 0, p75: null });
  });
  test('an export of 8 seconds, and nobody in the answer', async () => {
    const url = await open(service.as('amber'));
    let during = 0;
    answer = async () => {
      during = (await read()).exports.running;
      service.clock.now += 8000;
      return PDF();
    };
    const sent = await service.app.inject({
      method: 'POST',
      url: `${url}/exports`,
      headers: { 'x-esri-authorization': 'Bearer token-amber' },
      payload: exportOf(),
    });
    expect([sent.statusCode, during]).toEqual([200, 1]);
    await expect.poll(() => measureOf('export-pdf')).toMatchObject({ count: 1, budget: null, p75: 10_000 });
    const all = await read();
    expect(all).toMatchObject({ failures: [], exports: { running: 0 } });
    expect(JSON.stringify(all)).not.toMatch(/amber|jade|Bilan|Zoé/);
  });
  test('counts what failed, once, and not what was refused as it should be', async () => {
    const url = await open(service.as('violet'));
    const send = async (id = url) => (await service.as('violet')('POST', `${id}/exports`, exportOf())).status;
    answer = async () => new Response(null, { status: 503 });
    expect(await send()).toBe(503);
    answer = async () => new Response(null, { status: 504 });
    expect(await send()).toBe(504);
    // Nothing of the file has left yet: the same error is seen in the file, then by the route.
    answer = async () =>
      new Response(new ReadableStream({ pull: (file) => file.error(new Error('cut')) }), {
        headers: { 'content-length': '9' },
      });
    expect(await send()).toBe(503);
    expect(await send('/api/definitions/00000000-0000-4000-8000-000000000009')).toBe(404);
    // An edition is not an export.
    expect((await service.as('violet')('POST', `${url}/editions`, {})).status).toBe(400);
    await sql`insert into audit (at, actor, action, detail)
      select '2026-01-15T10:00:00Z', 'violet', 'export', '{}' from generate_series(1, 30)`.execute(database);
    expect(await send()).toBe(429);
    await expect
      .poll(async () => (await read()).failures)
      .toEqual([
        { name: 'export-failed-busy', count: 1 },
        { name: 'export-failed-export-timeout', count: 1 },
        { name: 'export-failed-unavailable', count: 1 },
      ]);
  });
  test('a person who leaves is not a failure', async () => {
    const url = await open(service.as('olive'));
    const asked = Promise.withResolvers<void>();
    const given = Promise.withResolvers<void>();
    answer = ({ signal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => {
          reject(signal.reason);
          given.resolve();
        });
        asked.resolve();
      });
    const { app } = startService(database, { fetch });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const stop = new AbortController();
    const sent = globalThis
      .fetch(`${address}${url}/exports`, {
        method: 'POST',
        headers: { 'x-esri-authorization': 'Bearer token-olive', 'content-type': 'application/json' },
        body: JSON.stringify(exportOf()),
        signal: stop.signal,
      })
      .catch(() => 'left');
    await asked.promise;
    stop.abort();
    expect(await sent).toBe('left');
    await given.promise;
    // Longer than a count takes.
    await setTimeout(200);
    await app.close();
    expect((await read()).failures).toEqual([]);
  });
});
