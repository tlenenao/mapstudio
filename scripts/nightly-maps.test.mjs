import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { mayLeave, readPlan } from './nightly-maps.mjs';

const HOST = 'https://secret-host.example/arcgis';
const layer = { url: `${HOST}/rest/services/A/FeatureServer/0`, at: { x: 0, y: 0, wkid: 3857, scale: 1 } };
const PLAN = {
  ...{ open: [`${HOST}/rest/services/A`], print: `${HOST}/rest/services/P/GPServer/T`, font: 'Arial' },
  layers: { point: layer, line: layer, polygon: layer },
};
const run = (secret) => {
  const { GITHUB_STEP_SUMMARY: _, NIGHTLY_MAPS: __, ...env } = process.env;
  return spawnSync(process.execPath, [resolve(import.meta.dirname, 'nightly-maps.mjs')], {
    env: { ...env, ...(secret === undefined ? {} : { NIGHTLY_MAPS: secret }) },
    encoding: 'utf8',
  });
};

test('without the secret, says that nothing was measured, and succeeds', () => {
  const { status, stdout } = run();
  assert.equal(status, 0);
  assert.match(stdout, /Not measured: the secret NIGHTLY_MAPS is not set/);
});
test('a secret that is not usable fails, and nothing of it is in the log', () => {
  for (const secret of [
    `not JSON ${HOST}`,
    JSON.stringify({ ...PLAN, print: 'https://other-host.example/P' }),
    JSON.stringify({ ...PLAN, maps: [HOST, HOST] }),
  ]) {
    const { status, stdout, stderr } = run(secret);
    assert.equal(status, 1);
    assert.match(stdout, /not usable/);
    assert.doesNotMatch(stdout + stderr, /secret-host|other-host|arcgis/);
  }
  assert.equal(readPlan(JSON.stringify(PLAN)).server, HOST);
});
test('only an anonymous request that reads may leave, to the given addresses', () => {
  const asked = (changes) =>
    mayLeave({ url: `${layer.url}/query`, method: 'GET', headers: {}, body: null, ...changes }, [HOST]);
  assert.ok(asked({}));
  assert.ok(asked({ method: 'POST', body: 'f=json&token=&x=100%' }));
  for (const changes of [
    { url: 'https://secret-host.example/other/query' },
    { url: 'https://secret-host.example/arcgis/%2e%2e/other' },
    { url: 'https://secret-host.example.evil.example/arcgis/query' },
    { url: `${layer.url}/applyEdits` },
    { url: `${layer.url}/query?token=a` },
    { method: 'DELETE' },
    { headers: { 'x-esri-authorization': 'Bearer a' } },
    { method: 'POST', body: 'f=json&token=a' },
    { method: 'POST', body: `Web_Map_as_JSON=${encodeURIComponent('{"token":"a"}')}` },
  ])
    assert.ok(!asked(changes), JSON.stringify(changes));
});
