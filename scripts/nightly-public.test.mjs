import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layerAnswer } from '../packages/data/src/testing/index.ts';
import { check, LAYERS } from './nightly-public.mjs';

const layer = { name: 'x', url: 'https://gis.example/rest/services/x/MapServer/0', by: null };
const mean = { ...layer, field: 'wait_min', kind: 'mean' };
const rows = [4, null, 2].map((wait_min, i) => ({ OBJECTID: i + 1, wait_min }));

/** The application sends its queries in a body. The rows of the comparison are asked by an address. */
async function checked(answer, asked = answer) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, { body } = {}) => {
    const found = (body ? answer : asked)(String(url), body);
    return found instanceof Response ? found : Response.json(found);
  };
  try {
    return await check(mean);
  } finally {
    globalThis.fetch = real;
  }
}
const application = (url, body) =>
  layerAnswer(rows, Object.fromEntries(new URLSearchParams(body)), url.endsWith('/query'), {
    maxRecordCount: 2000,
  });
const values = (...found) => ({ features: found.map((wait_min) => ({ attributes: { wait_min } })) });

test('the figure of the application is compared with that of the rows', async () => {
  assert.equal(await checked(application, () => values(4, 2)), 'same figure');
  assert.equal(await checked(application, () => values(4, 3)), 'another figure');
});
test('what cannot be compared is not a change', async () => {
  assert.equal(await checked(application, () => ({ error: { code: 500 } })), 'unavailable');
  const partial = { ...values(4), exceededTransferLimit: true };
  assert.equal(await checked(application, () => partial), 'unavailable');
  const down = () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(await checked(down), 'unavailable');
});
test('a server that says it is down with a status of 200 is not a change', async () => {
  assert.equal(await checked(() => ({ error: { code: 500, message: 'private text' } })), 'unavailable');
  assert.equal(await checked(() => new Response('<html>maintenance</html>')), 'unavailable');
});
test('an answer that the application cannot read is a change', async () => {
  const text = { error: { code: 400, message: 'private text' } };
  assert.match(await checked(() => text), /^error [a-z]+$/);
  assert.match(await checked(() => ({ error: { code: 500 } }), application), /^error [a-z]+$/);
});
test('only public servers, named here, are asked', () => {
  for (const { url } of LAYERS)
    assert.match(url, /^https:\/\/(services|sampleserver6)\.arcgis(online)?\.com\//);
});
