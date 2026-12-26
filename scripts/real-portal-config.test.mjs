// Apart from check-real-portal.test.mjs: `loadConfig` needs the packages, which the job "guards" does not install.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadConfig } from '../packages/server/src/config.ts';
import { settingsOf } from './check-real-portal.mjs';

const folder = mkdtempSync(join(tmpdir(), 'mapstudio-'));
after(() => rmSync(folder, { recursive: true }));
const good = {
  PORTAL_URL: 'https://portal.example/portal',
  OAUTH_CLIENT_ID: 'mapstudio',
  PUBLIC_URL: 'https://mapstudio.example',
  TRUSTED_URLS: 'https://server.example/arcgis',
};
/** Whether the application starts with these settings. */
function starts({ PRINT_URL: printUrl, ...env }) {
  const DEPLOYMENT_FILE = join(folder, 'deployment.json');
  writeFileSync(DEPLOYMENT_FILE, JSON.stringify(printUrl ? { maps: { printUrl } } : {}));
  writeFileSync(join(folder, 'index.html'), '');
  const JOBS_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
  const others = { DATABASE_URL: 'postgres://database/mapstudio', RENDER_URL: 'http://render:21001' };
  try {
    loadConfig({ ...others, TIME_ZONE: 'Etc/UTC', APP_DIR: folder, DEPLOYMENT_FILE, JOBS_KEY, ...env });
    return true;
  } catch (error) {
    assert.match(error.message, /^Configuration refused\n(PORTAL|OAUTH|PUBLIC|TRUSTED|DEPLOYMENT)_/);
    return false;
  }
}
function passes(env) {
  try {
    settingsOf(env);
    return true;
  } catch (error) {
    assert.notEqual(error.advice ?? '', '', error.stack);
    return false;
  }
}

for (const [isGood, change] of [
  [true, {}],
  [true, { PORTAL_URL: 'https://portal.example/portal/' }],
  [true, { PUBLIC_URL: 'https://mapstudio.example:8443' }],
  [true, { PUBLIC_URL: 'http://127.0.0.1:21000' }],
  [true, { TRUSTED_URLS: '', PUBLIC_URLS: '' }],
  [true, { TRUSTED_URLS: 'https://server.example/arcgis/, http://old.example' }],
  [true, { PUBLIC_URLS: 'https://server.example/open' }],
  [true, { PRINT_URL: 'https://server.example/arcgis/rest/services/Print/GPServer/Export' }],
  [false, { PORTAL_URL: '' }],
  [false, { PORTAL_URL: 'HTTPS://Portal.example/portal' }],
  [false, { PORTAL_URL: 'portal.example/portal' }],
  [false, { PORTAL_URL: 'https://[::1]/portal' }],
  [false, { PORTAL_URL: 'https://portal.example/portal?f=json' }],
  [false, { PORTAL_URL: 'https://amber:secret@portal.example' }],
  [false, { OAUTH_CLIENT_ID: '' }],
  [false, { PUBLIC_URL: 'https://mapstudio.example/' }],
  [false, { PUBLIC_URL: 'https://mapstudio.example/maps' }],
  [false, { PUBLIC_URL: 'https://mapstudio.example:443' }],
  [false, { PUBLIC_URL: 'https://MapStudio.example' }],
  [false, { PUBLIC_URL: 'http://mapstudio.example' }],
  [false, { TRUSTED_URLS: 'https://server.example/arcgis,server.example/x' }],
  [false, { TRUSTED_URLS: 'https://server.example/arcgis,' }],
  [false, { TRUSTED_URLS: 'https://a.example https://b.example' }],
  [false, { TRUSTED_URLS: ' ' }],
  [false, { PUBLIC_URLS: 'open.example' }],
  [false, { PUBLIC_URLS: 'https://server.example/arcgis' }],
  [false, { PUBLIC_URLS: 'https://SERVER.example/ArcGIS/rest' }],
  [false, { PUBLIC_URLS: 'https://server.example' }],
  [false, { PUBLIC_URLS: 'https://portal.example' }],
  [false, { PRINT_URL: 'https://portal.example/portal/Print/GPServer/Export' }],
  [false, { PRINT_URL: 'https://server.example/arcgis2/Print/GPServer/Export' }],
  [false, { PRINT_URL: 'https://server.example/arcgis/Print/GPServer/Export?f=json' }],
  [
    false,
    { TRUSTED_URLS: 'http://server.example', PRINT_URL: 'http://server.example/Print/GPServer/Export' },
  ],
])
  test(`the trial and the application judge alike: ${JSON.stringify(change)}`, () => {
    const env = { ...good, ...change };
    assert.equal(starts(env), isGood);
    assert.equal(passes(env), isGood);
  });

test('stricter than the application: a Portal without https', () => {
  const env = { ...good, PORTAL_URL: 'http://portal.example' };
  assert.equal(starts(env), true);
  assert.equal(passes(env), false);
});
