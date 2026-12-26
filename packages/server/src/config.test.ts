import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, expect, test } from 'vitest';
import { loadConfig, loadIndicators } from './config.ts';

const folder = mkdtempSync(join(tmpdir(), 'mapstudio-'));
afterAll(() => rmSync(folder, { recursive: true }));
const fileOf = (name: string, text: string) => {
  writeFileSync(join(folder, name), text);
  return join(folder, name);
};
const indicator = {
  id: 'repairs',
  version: 1,
  name: 'Réparations',
  definition: 'Nombre de réparations.',
  source: { layerUrl: 'https://server.example/arcgis/rest/services/Repairs/MapServer/0', label: 'Suivi' },
  measure: { kind: 'count' },
  date: null,
  entityFields: {},
  dimensions: [],
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};
const env = {
  DATABASE_URL: 'postgres://mapstudio@database:5432/mapstudio',
  RENDER_URL: 'http://render:21001',
  PORTAL_URL: 'https://portal.example/portal/',
  OAUTH_CLIENT_ID: 'mapstudio',
  TIME_ZONE: 'Etc/UTC',
  APP_DIR: resolve(import.meta.dirname, 'testing/app'),
};

test('reads the variables', () => {
  expect(loadConfig(env)).toEqual({
    databaseUrl: env.DATABASE_URL,
    renderUrl: env.RENDER_URL,
    port: 21000,
    portalUrl: 'https://portal.example/portal',
    clientId: 'mapstudio',
    trustedUrls: [],
    publicUrls: [],
    timeZone: 'Etc/UTC',
    adminGroupId: null,
    dataGroupId: null,
    deployment: {
      ...{ zonings: [], licences: [], defaultLicence: null, projection: null, charter: null },
      maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
    },
    jobsKey: null,
    publicUrl: null,
    appDir: env.APP_DIR,
    assistant: null,
  });
  const more = {
    ...env,
    PORT: '21031',
    TRUSTED_URLS: ' https://a.example/arcgis , http://b.example:6080 ',
    PUBLIC_URLS: 'https://open.example,https://a.example/other',
    ADMIN_GROUP_ID: 'a'.repeat(32),
    DATA_GROUP_ID: 'd'.repeat(32),
    DEPLOYMENT_FILE: fileOf('deployment.json', '{"projection":3857}'),
  };
  expect(loadConfig(more)).toMatchObject({
    port: 21031,
    trustedUrls: ['https://a.example/arcgis', 'http://b.example:6080'],
    publicUrls: ['https://open.example', 'https://a.example/other'],
    adminGroupId: 'a'.repeat(32),
    dataGroupId: 'd'.repeat(32),
    deployment: { zonings: [], projection: 3857 },
  });
});
test('the print service is under a trusted address: it receives the token of the person', () => {
  const load = (printUrl: string, trusted: string) =>
    loadConfig({
      ...{ ...env, TRUSTED_URLS: trusted },
      DEPLOYMENT_FILE: fileOf('print.json', JSON.stringify({ maps: { printUrl } })),
    }).deployment.maps.printUrl;
  const print = 'https://a.example/arcgis/rest/services/Print/GPServer/Export';
  expect(load(print, 'https://b.example,https://a.example/arcgis/')).toBe(print);
  expect(load(print, 'https://A.example:443')).toBe(print);
  for (const trusted of [
    '',
    'https://b.example',
    'https://a.example/arc',
    'http://a.example',
    'https://a.example:6443',
  ])
    expect(() => load(print, trusted)).toThrow(
      /^Configuration refused\nDEPLOYMENT_FILE: invalid at maps.printUrl: not under one of TRUSTED_URLS$/,
    );
});
test('reads the indicators alone, when they are asked for', () => {
  expect(loadIndicators(env)).toEqual([]);
  const file = fileOf('indicators.json', JSON.stringify([indicator]));
  expect(loadIndicators({ ...env, INDICATORS_FILE: file })).toMatchObject([indicator]);
  // Once the catalogue is filled, nobody reads the file: it may be gone.
  expect(loadConfig({ ...env, INDICATORS_FILE: '/nowhere' }).port).toBe(21000);
});
test('an empty variable counts as a missing one', () => {
  expect(loadConfig({ ...env, TRUSTED_URLS: '', INDICATORS_FILE: '', PORT: '' }).port).toBe(21000);
  expect(() => loadConfig({ ...env, TIME_ZONE: '' })).toThrow('TIME_ZONE');
});
const JOBS_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
test('the key of the jobs never shows, even when it is refused', () => {
  const text = Buffer.alloc(32, '\x07\x08').toString('base64');
  const { jobsKey } = loadConfig({ ...env, JOBS_KEY: text, PUBLIC_URL: 'https://studio.example' });
  expect(jobsKey?.export()).toEqual(Buffer.alloc(32, '\x07\x08'));
  expect(`${inspect(jobsKey, { depth: 9, showHidden: true })}${JSON.stringify(jobsKey)}`).not.toMatch(
    /BwgH|0708|07 08|7, 8/,
  );
  for (const wrong of [text.slice(4), `${text}AAAA`, `${text.slice(0, -2)}!=`, 'x'.repeat(44)]) {
    const start = () => loadConfig({ ...env, JOBS_KEY: wrong });
    expect(start).toThrow('JOBS_KEY: must be 32 bytes in base64');
    expect(start).not.toThrow(wrong);
  }
});
test.each([0, 7, 255])('refuses a key made of the byte %i alone', (byte) => {
  const wrong = Buffer.alloc(32, byte).toString('base64');
  const start = () => loadConfig({ ...env, JOBS_KEY: wrong, PUBLIC_URL: 'https://studio.example' });
  expect(start).toThrow('JOBS_KEY: must be 32 bytes at random');
  expect(start).not.toThrow(wrong);
});
test('the long jobs need their key and the address of the application, or neither', () => {
  expect(() => loadConfig({ ...env, JOBS_KEY })).toThrow('PUBLIC_URL: missing');
  expect(() => loadConfig({ ...env, PUBLIC_URL: 'https://studio.example' })).toThrow('JOBS_KEY: missing');
  for (const url of ['https://studio.example', 'https://studio.example:8443', 'http://localhost:21000'])
    expect(loadConfig({ ...env, JOBS_KEY, PUBLIC_URL: url }).publicUrl).toBe(url);
  // The cookie would not travel, or the routes would not be there.
  for (const wrong of [
    'http://studio.example',
    'http://localhost.example',
    'https://studio.example/maps',
    'studio',
    // Other spellings: the Portal compares the address of return letter by letter.
    'https://studio.example/',
    'https://studio.example/maps/..',
    'https://studio.example:443',
    'https://STUDIO.example',
    'https://studio.example\\maps',
    ' https://studio.example',
    'https://amber:secret@studio.example',
  ]) {
    const start = () => loadConfig({ ...env, JOBS_KEY, PUBLIC_URL: wrong });
    expect(start, wrong).toThrow(/PUBLIC_URL: must be .* such as https:\/\/studio\.example or/);
    expect(start).not.toThrow('secret');
  }
});
test('names every variable at fault at once', () => {
  expect(() => loadConfig({})).toThrow(
    /DATABASE_URL.*RENDER_URL.*PORTAL_URL.*OAUTH_CLIENT_ID.*TIME_ZONE.*APP_DIR/s,
  );
});
const secret = 'hidden-value';
test.each([
  ['DATABASE_URL', `mysql://a:${secret}@host/x`],
  ['DATABASE_URL', `postgres://a:${secret}@host:port/x`],
  ['RENDER_URL', secret],
  ['PORTAL_URL', `https://someone:${secret}@portal.example`],
  ['PORTAL_URL', `https://portal.example/portal?token=${secret}`],
  ['PORTAL_URL', `https://portal.example/${secret}#x`],
  // Refused by the address schema of the security policy.
  ['PORTAL_URL', `https://[::1]:7443/${secret}`],
  ['PORTAL_URL', `HTTPS://portal.example/${secret}`],
  ['PORTAL_URL', `https://portal.example:99999/${secret}`],
  ['TRUSTED_URLS', `https://a.example,https://[::1]/${secret}`],
  ['TRUSTED_URLS', `https://a.example,HTTPS://b.example/${secret}`],
  ['TRUSTED_URLS', `https://a.example,,https://b.example/${secret}`],
  ['TRUSTED_URLS', `https://a.example https://b.example/${secret}`],
  ['PUBLIC_URLS', `https://a.example,https://[::1]/${secret}`],
  ['PORT', secret],
  ['PORT', '70000'],
  ['TIME_ZONE', secret],
  ['APP_DIR', `/nowhere/${secret}`],
  ['ADMIN_GROUP_ID', `the group ${secret}`],
  ['DATA_GROUP_ID', `https://portal.example/${secret}`],
  ['DEPLOYMENT_FILE', `/nowhere/${secret}.json`],
  ['DEPLOYMENT_FILE', fileOf('broken-deployment.json', `{"${secret}"`)],
  ['DEPLOYMENT_FILE', fileOf('refused-deployment.json', `{"${secret}":1}`)],
  ['INDICATORS_FILE', `/nowhere/${secret}.json`],
  ['INDICATORS_FILE', fileOf('broken.json', `{"${secret}"`)],
  ['INDICATORS_FILE', fileOf('refused.json', JSON.stringify([{ ...indicator, [secret]: 1 }]))],
])('names %s, never its value (%#)', (name, value) => {
  let error: Error | undefined;
  try {
    loadConfig({ ...env, [name]: value });
    loadIndicators({ ...env, [name]: value });
  } catch (e) {
    error = e as Error;
  }
  expect(error?.message).toContain(name);
  expect(error?.message.match(/[A-Z]+_[A-Z_]+|PORT\b/g)).toEqual([name]);
  expect(`${error?.stack}${JSON.stringify(error)}${error?.cause}`).not.toContain(secret);
});
// A server that may receive the token, or never: not both.
test.each([
  ['TRUSTED_URLS', 'https://server.example/arcgis', 'https://server.example/arcgis/'],
  ['TRUSTED_URLS', 'https://a.example,https://server.example/arcgis', 'https://server.example'],
  ['TRUSTED_URLS', 'https://server.example', 'https://open.example,https://server.example/open'],
  ['TRUSTED_URLS', 'https://server.example/arcgis', 'https://server.example:443/ArcGIS'],
  ['PORTAL_URL', 'https://portal.example/portal', 'https://portal.example/portal/sharing'],
])('an address under %s and PUBLIC_URLS stops the start (%#)', (name, value, open) => {
  const start = () => loadConfig({ ...env, [name]: value, PUBLIC_URLS: open });
  expect(start).toThrow(new RegExp(`PUBLIC_URLS.*${name}`));
  expect(start).not.toThrow(/example/);
});
test('says what is wrong with an address', () => {
  expect(() => loadConfig({ ...env, PORTAL_URL: 'https://[::1]' })).toThrow(
    'PORTAL_URL: must start with http:// or https:// in lower case, then a host name or an IPv4 address (no IPv6), without credentials, query or fragment',
  );
  for (const name of ['ADMIN_GROUP_ID', 'DATA_GROUP_ID'])
    expect(() => loadConfig({ ...env, [name]: 'Data managers' })).toThrow(
      `${name}: must be the identifier of a group, not its name or its address`,
    );
  const indicators = fileOf('place.json', JSON.stringify([indicator, { ...indicator, version: 0 }]));
  expect(() => loadIndicators({ ...env, INDICATORS_FILE: indicators })).toThrow(
    'INDICATORS_FILE: invalid at 1.version',
  );
});

const free = { ASSISTANT: 'on', ASSISTANT_PROVIDER: 'mistral-free' };
test('the assistant: off without its variable, and then nothing else of it is read', () => {
  expect(
    loadConfig({ ...env, ASSISTANT: '', ASSISTANT_KEY: 'k', ASSISTANT_PER_DAY: 'x' }).assistant,
  ).toBeNull();
});
test('the assistant: simulated when it is only on', () => {
  expect(loadConfig({ ...env, ASSISTANT: 'on' }).assistant).toEqual({
    ...{ provider: 'simulated', url: null, key: null, model: '', openPortals: [], agreement: false },
    perDay: 200,
  });
});
test('the assistant: every variable', () => {
  const values = {
    ...{ ASSISTANT: 'on', ASSISTANT_PROVIDER: 'production', ASSISTANT_URL: 'https://model.example/v1' },
    ...{
      ASSISTANT_MODEL: 'large',
      ASSISTANT_KEY: 'k',
      ASSISTANT_AGREEMENT: 'signed',
      ASSISTANT_PER_DAY: '50',
    },
    ASSISTANT_OPEN_PORTALS: ' https://a.example , https://b.example ',
  };
  expect(loadConfig({ ...env, ...values }).assistant).toEqual({
    ...{ provider: 'production', url: 'https://model.example/v1', model: 'large', key: 'k', agreement: true },
    ...{ openPortals: ['https://a.example', 'https://b.example'], perDay: 50 },
  });
});
test.each([
  ['ASSISTANT', { ASSISTANT: 'hidden' }],
  ['ASSISTANT_PROVIDER', { ...free, ASSISTANT_PROVIDER: 'hidden' }],
  ['ASSISTANT_AGREEMENT', { ...free, ASSISTANT_AGREEMENT: 'hidden' }],
  ['ASSISTANT_PER_DAY', { ...free, ASSISTANT_PER_DAY: 'hidden' }],
  ['ASSISTANT_PER_DAY', { ...free, ASSISTANT_PER_DAY: '0' }],
])('the assistant: %s refused, without its value', (name, values) => {
  const load = () => loadConfig({ ...env, ...values });
  expect(load).toThrow(`${name}: `);
  expect(load).not.toThrow('hidden');
});
