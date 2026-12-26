// The check that runs each night with real services, against false ones on an open server: what it measures, and that
// its public log says nothing of them.
import type { Route } from '@playwright/test';
import { webMapItem } from './arcgis/webmaps.ts';
import { ADDRESSES, CENTER, type Maps, mapServices, PRINT, WEBMAPS } from './arcgis.ts';
import { expect, test } from './fixtures.ts';

const HOST = 'https://secret-host.example/arcgis';
const SERVER = 'https://portal.example/server';
const LAYERS = { point: 'repairs', line: 'rounds', polygon: 'zones' } as const;
const at = { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 };
const open = (url: string) => url.replace(SERVER, HOST);
const field = { point: 'parts', line: 'length_km', polygon: 'repairs' };
const PLAN = {
  ...{
    open: [
      `${HOST}/rest/services/Atlas/FeatureServer`,
      `${HOST}/rest/services/Atlas/Ground`,
      `${HOST}/items`,
    ],
    server: HOST,
    print: open(PRINT.sync),
    font: 'Example Sans',
  },
  layers: Object.fromEntries(
    Object.entries(LAYERS).map(([geometry, name]) => [
      geometry,
      { url: open(ADDRESSES[name]), at, class: 'size', field: field[geometry as keyof typeof field] },
    ]),
  ),
  maps: [`${HOST}/items/one/data`],
};
type Result = { name: string; state: 'ok' | 'failed'; details: string };
type Answer = { status: number; headers: Record<string, string>; body: string | Buffer };

/** The false services, open to anyone: here is where their tokens are added. */
function openServer() {
  const { maps, answer } = mapServices(new Set(['open']));
  const send = async (route: Route): Promise<Answer> => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown) => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body).replaceAll(SERVER, HOST),
    });
    if (url.pathname.endsWith('/rest/info')) return json({ currentVersion: 11.5, authInfo: {} });
    if (url.pathname.endsWith('/items/one/data')) {
      const layer = { id: 'zones', title: 'Zones', url: ADDRESSES.zones, layerType: 'ArcGISFeatureLayer' };
      return json(webMapItem(0, WEBMAPS.simple, { operationalLayers: [layer] }).data);
    }
    const sent = [...url.searchParams, ...new URLSearchParams(request.postData() ?? '')];
    const params = Object.fromEntries(sent.map(([name, value]) => [name, value.replaceAll(HOST, SERVER)]));
    if (params.Web_Map_as_JSON) {
      const map = JSON.parse(params.Web_Map_as_JSON);
      for (const layer of map.operationalLayers) if (layer.url) layer.token = 'open';
      params.Web_Map_as_JSON = JSON.stringify(map);
    }
    const address = decodeURI(url.origin + url.pathname).replace(HOST, SERVER);
    const response = answer({ method: request.method(), url: address, params, token: 'open' });
    if (!response) throw new Error('nothing there');
    const headers = Object.fromEntries(response.headers);
    const file = Buffer.from(await response.arrayBuffer());
    // The false service writes no text: the name of the font that a real one would put in the file.
    const isLabelled = maps.prints.at(-1)?.notDrawn.some((what) => what.startsWith('labels'));
    const body =
      isLabelled && file.subarray(0, 5).toString() === '%PDF-'
        ? Buffer.concat([file, Buffer.from('\n<< /FontName /ABCDEF+ExampleSans /FontFile2 9 0 R >>\n')])
        : file;
    const isText = /json/.test(headers['content-type'] ?? '');
    return {
      ...{ status: response.status, headers },
      body: isText ? body.toString().replaceAll(SERVER, HOST) : body,
    };
  };
  return { maps, send };
}
async function run(base: string, change: (maps: Maps, send: (route: Route) => Promise<Answer>) => unknown) {
  const { maps, send } = openServer();
  // Written in JavaScript, without types.
  const script = new URL('../../../scripts/nightly-maps.mjs', import.meta.url).href;
  const { checkMaps, linesOf } = await import(script);
  const results: Result[] = await checkMaps(PLAN, { base, send: change(maps, send) ?? send });
  const log: string = linesOf(results).join('\n');
  expect(log).not.toMatch(/https?:|secret-host|portal\.example|Zones|Repairs|Rounds|Example Sans|Atlas/i);
  return { maps, results, log };
}
test.describe.configure({ timeout: 240_000 });

test('eight types, the font of a label and a web map, in ten prints without a token', async ({ baseURL }) => {
  const { maps, results, log } = await run(baseURL as string, () => null);
  expect(log).toContain('heatmap, point: ok');
  expect(results.filter(({ state }) => state !== 'ok')).toEqual([]);
  expect(results).toHaveLength(12);
  expect(maps.prints).toHaveLength(10);
});

test('a service that changed, is silent or draws something else fails with a code', async ({ baseURL }) => {
  const { results, log } = await run(baseURL as string, (maps, send) => (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/items/one/data')) throw new Error(`no answer from ${HOST}`);
    if (/\/GPServer\/[^/]+$/.test(pathname))
      return { status: 200, headers: {}, body: JSON.stringify({ name: HOST }) };
    maps.fail.add('print');
    return send(route);
  });
  const of = (name: string) => results.find((result) => result.name === name);
  expect(of('print service')?.details).toContain('another shape: ');
  expect(of('single, polygon')?.details).toMatch(/^print: /);
  expect(of('web map')).toMatchObject({ state: 'failed', details: 'no answer' });
  expect(log).toContain('failed');
});
