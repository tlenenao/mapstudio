import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { describeWithDatabase, useDatabase } from './testing/database.ts';

// As phase 1 wrote it: none of the fields added since.
const OLD = {
  id: 'repairs',
  version: 2,
  name: 'Réparations',
  definition: 'Nombre de vélos réparés.',
  source: { layerUrl: 'https://server.example/arcgis/rest/services/Repairs/MapServer/0', label: 'Suivi' },
  measure: { kind: 'count' },
  date: { field: 'repaired_on', precision: 'day' },
  entityFields: { zone: 'zone_code' },
  dimensions: [{ id: 'zone', name: 'Zone', field: 'zone_code' }],
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};

describeWithDatabase('the process of the service', () => {
  const context = useDatabase(false);
  const { pool } = context.open();
  const folder = mkdtempSync(join(tmpdir(), 'mapstudio-'));
  const file = join(folder, 'indicators.json');
  const portal = createServer((_, response) => response.end('{"username":"amber"}'));
  const running: ChildProcess[] = [];
  afterAll(() => {
    for (const service of running) service.kill('SIGKILL');
    portal.close();
    rmSync(folder, { recursive: true });
  });
  const portOf = (server: ReturnType<typeof createServer>) => (server.address() as AddressInfo).port;
  async function start() {
    const free = createServer().listen(0, '127.0.0.1');
    await once(free, 'listening');
    const port = portOf(free);
    await new Promise((closed) => free.close(closed));
    const service = spawn(process.execPath, [resolve(import.meta.dirname, 'main.ts')], {
      stdio: 'ignore',
      env: {
        ...{ DATABASE_URL: context.url, RENDER_URL: 'http://127.0.0.1:1', PORT: String(port) },
        ...{ PORTAL_URL: `http://127.0.0.1:${portOf(portal)}`, OAUTH_CLIENT_ID: 'x', TIME_ZONE: 'Etc/UTC' },
        ...{ APP_DIR: resolve(import.meta.dirname, 'testing/app'), INDICATORS_FILE: file },
      },
    });
    running.push(service);
    const headers = { 'x-esri-authorization': 'Bearer a' };
    return vi.waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/api/settings`, { headers });
        return ((await response.json()) as { indicators: unknown }).indicators;
      },
      { timeout: 12_000, interval: 100 },
    );
  }

  test('two of them start on an empty base with the file of phase 1, then without it', async () => {
    portal.listen(0, '127.0.0.1');
    await once(portal, 'listening');
    writeFileSync(file, JSON.stringify([OLD]));
    const [first, second] = await Promise.all([start(), start()]);
    expect(first).toMatchObject([OLD]);
    expect(second).toEqual(first);
    const { rows } = await pool.query('select id, version from catalogue_entries');
    expect(rows).toEqual([{ id: 'repairs', version: 2 }]);
    // Read no more: it may change, or be gone.
    writeFileSync(file, '{');
    expect(await start()).toEqual(first);
  });
});
