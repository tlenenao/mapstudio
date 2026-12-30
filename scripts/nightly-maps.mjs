// Draws and prints maps with real public services, by the code of the application, and compares the two pictures.
// Run by .github/workflows/nightly.yml, on the built pages of the tests. Never a required check.
// The secret NIGHTLY_MAPS, on one line, says what is used:
//   {"open":["https://gis.example.org/arcgis/rest/services/Example"],   where the layers and the backgrounds are
//    "print":"https://gis.example.org/arcgis/rest/services/…/Export%20Web%20Map%20Task",   not under them
//    "font":"Arial",                                       a font of the print service
//    "layers":{"point":{"url":"…/FeatureServer/0","field":"count","class":"kind","at":{"x":0,"y":0,"wkid":3857,"scale":1000000}},
//              "line":{…},"polygon":{…}},
//    "maps":["https://gis.example.org/portal/sharing/rest/content/items/…/data"]}   at most one
// `field` is a number, `class` a text with few values.
//
// Anonymous: the Portal is the false one of the tests. The application prints only on a server that it signs for: its
// false token is taken off here, and a request that still has one never leaves. Read only: no
// operation that could write, and at most ten prints, since a print leaves a file on its server for a while.
// The log is public. It gets our names, our codes and our measures: never an address, a name of a layer or of a font,
// nor the message of an error, which can quote them.
import { appendFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';
import { DEFAULT_THEME, needsOf, neutralLayer, neutralSpec, resolve } from '../packages/core/src/index.ts';
import { fontsOf } from '../packages/map/src/print-fonts.ts';
import { glyphFiles } from './glyphs.mjs';
import { compareShape } from './nightly.mjs';
import { drawPdf, operatorsOf } from './pdf-checks/fidelity.mjs';

const [WIDTH, HEIGHT] = [90, 60];
const HALF_MM = (0.5 * 96) / 25.4;
const PIXELS = 0.02;
const INK = 0.15;
const LONGEST = 60_000;
/** `random`: its marks are drawn at random, or as an image. Only their ink can be compared. */
const CASES = [
  { type: 'single', geometry: 'polygon' },
  { type: 'categories', geometry: 'polygon', from: 'class' },
  { type: 'classes', geometry: 'polygon' },
  { type: 'gradient', geometry: 'polygon' },
  { type: 'size', geometry: 'point' },
  { type: 'color-size', geometry: 'point' },
  { type: 'dot-density', geometry: 'polygon', random: true },
  { type: 'heatmap', geometry: 'point', random: true },
  { type: 'single', geometry: 'line', labelled: true },
];

const isAddress = (value) => typeof value === 'string' && /^https:\/\/[^?#]+$/.test(value);
/** The secret, or an error that says nothing of it. */
export function readPlan(text) {
  const plan = JSON.parse(text);
  const { open, print, font, layers, maps = [] } = plan;
  const isIn = (url) => isAddress(url) && isUnder(url, open);
  const isKnown =
    Array.isArray(open) &&
    open.length > 0 &&
    open.every(isAddress) &&
    isAddress(print) &&
    /\/rest\/services\/.*\/GPServer\/[^/]+$/.test(print) &&
    !isIn(print) &&
    maps.every(isIn) &&
    maps.length <= 1 &&
    typeof font === 'string' &&
    ['point', 'line', 'polygon'].every(
      (geometry) =>
        isIn(layers?.[geometry]?.url) &&
        ['x', 'y', 'wkid', 'scale'].every((name) => Number.isFinite(layers[geometry].at?.[name])),
    );
  if (!isKnown) throw new Error('not usable');
  // The file of a print is in another folder of the same server.
  return { ...plan, maps, server: print.slice(0, print.indexOf('/rest/services/')) };
}
function isUnder(address, places) {
  const { origin, pathname } = new URL(address);
  // A server may read an encoded path as another one.
  if (/%2f|%5c|%2e/i.test(pathname)) return false;
  return places.some((place) => {
    const root = new URL(place);
    return origin === root.origin && `${pathname}/`.startsWith(`${root.pathname.replace(/\/$/, '')}/`);
  });
}
const WRITES =
  /\/(applyEdits|addFeatures|updateFeatures|deleteFeatures|calculate|append|upload|addAttachment|updateAttachment|deleteAttachments|createReplica|synchronizeReplica)\b/i;
/** Whether the page may send this. Anonymous, and nothing that writes. */
export function mayLeave({ url, method, headers, body }, hosts) {
  const { searchParams, pathname } = new URL(url);
  const names = Object.keys(headers).join();
  return (
    isUnder(url, hosts) &&
    !WRITES.test(pathname) &&
    ['GET', 'POST', 'OPTIONS'].includes(method) &&
    !searchParams.has('token') &&
    !/authorization|cookie/i.test(names) &&
    !/(^|&)token=[^&]|"token":"[^"]/.test(
      decodeURIComponent((body ?? '').replace(/%(?![\da-f]{2})/gi, '%25')),
    )
  );
}

/** `code`: one of ours, whatever was thrown. */
class Failed extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const need = (answer, step) => {
  if ('failure' in answer) throw new Failed(`${step}: ${answer.failure.code ?? 'cancelled'}`);
  return answer;
};

/** What this service says of its print task, against what the tests hold it says. */
async function shapeOf(plan, request, model) {
  const { status, body } = await request(`${plan.print}?f=json`);
  if (status !== 200) throw new Failed(`HTTP ${status}`);
  let live;
  try {
    live = JSON.parse(body);
  } catch {
    throw new Failed('not JSON');
  }
  // Each parameter with its own, whatever their order.
  const byName = ({ parameters, ...task }) => ({
    ...task,
    parameters: Object.fromEntries((parameters ?? []).map((one) => [one?.name, one])),
  });
  const paths = compareShape(byName(model), byName(live ?? {}));
  if (paths.length > 0) throw new Failed(`another shape: ${paths.join(', ')}`);
  return 'same shape';
}

/**
 * All the checks: `{ name, state: 'ok' | 'failed', details }`. `base`: the built pages of the tests. `send`: how a
 * request that may leave is answered, the network if absent.
 */
export async function checkMaps(plan, { base, send }) {
  // The false Portal of the tests, and their measures.
  const { simulatePortal } = await import('../packages/app/tests/portal.ts');
  const { simulateMaps } = await import('../packages/app/tests/arcgis.ts');
  const { describePrintTask } = await import('../packages/app/tests/arcgis/print.ts');
  const { differenceOf, shiftOf } = await import('../packages/app/tests/printed.ts');
  const results = [];
  const check = async (name, body) => {
    try {
      results.push({ name, state: 'ok', details: await body() });
    } catch (error) {
      // The message of any other error can hold an address.
      results.push({ name, state: 'failed', details: error instanceof Failed ? error.code : 'unexpected' });
    }
  };
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1000, height: 700 },
      // The policy of the built pages only knows the servers of the tests. Here, `mayLeave` decides.
      bypassCSP: true,
    });
    let refused = 0;
    const ask =
      send ??
      // Not followed: it could lead to another host.
      (async (route, headers) => {
        const answer = await route.fetch({ headers, maxRedirects: 0, timeout: LONGEST });
        return { status: answer.status(), headers: answer.headers(), body: await answer.body() };
      });
    // First, so that the false services are asked before it.
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      if (isUnder(url, [base])) return route.continue();
      const { 'x-esri-authorization': _signed, ...headers } = request.headers();
      const asked = { url, method: request.method(), headers, body: request.postData() };
      if (!mayLeave(asked, [...plan.open, plan.server])) {
        refused++;
        return route.abort();
      }
      try {
        const { status, headers: answered, body } = await ask(route, headers);
        const isElsewhere = status >= 300 && status < 400;
        if (isElsewhere) return await route.abort();
        const { 'content-encoding': _, 'content-length': __, 'set-cookie': ___, ...kept } = answered;
        await route.fulfill({ status, headers: { ...kept, 'access-control-allow-origin': '*' }, body });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    const portal = await simulatePortal(context);
    const maps = await simulateMaps(context, portal);
    await context.exposeFunction('authorize', (url) => portal.oauth.authorize(url));
    const maker = await context.newPage();
    const letters = createRequire(new URL('../packages/app/package.json', import.meta.url)).resolve(
      '@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff',
    );
    const { files } = await glyphFiles(maker, readFileSync(letters), plan.font);
    await context.route('**/glyphs/**', (route) => {
      const bytes = files.get(new URL(route.request().url()).pathname.split(/[/.]/).at(-2));
      return route.fulfill(bytes ? { body: Buffer.from(bytes) } : { status: 404, body: '' });
    });

    const page = await context.newPage();
    // The page itself asks, as the maps do: the same rules hold.
    const request = async (url) =>
      page
        .evaluate(async (url) => {
          const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          return { status: response.status, body: await response.text() };
        }, url)
        .catch(() => {
          throw new Failed('no answer');
        });
    await page.goto(`${base}/tests/pages/map-view.html`);
    await page.waitForFunction(() => 'view' in window);
    await page.evaluate(
      async ([server, open]) => {
        await window.view.signIn();
        await window.view.start(['https://portal.example/server', server], open);
      },
      [plan.server, plan.open],
    );

    const model = JSON.parse(JSON.stringify(describePrintTask('Synchronous')));
    await check('print service', () => shapeOf(plan, request, model));

    const open = async (state) => {
      const ended = await page.evaluate(
        ([state, width, height]) => {
          window.view.frame(width, height);
          return window.view.open(state);
        },
        [state, WIDTH, HEIGHT],
      );
      if (ended !== 'done') throw new Failed(`map: ${ended.code ?? 'cancelled'}`);
    };
    /** The file of the map that is open. The application checks the size of its page. */
    const print = async () => {
      const wanted = { widthMm: WIDTH, heightMm: HEIGHT, dpi: 300, format: 'pdf', url: plan.print };
      const { file } = need(await page.evaluate((wanted) => window.view.print(wanted), wanted), 'print');
      return Buffer.from(file, 'latin1');
    };
    /** How far the file is from the screen. */
    const compared = async (pdf, isRandom) => {
      const screen = (await page.locator('#map').screenshot({ timeout: 30_000 })).toString('base64');
      const file = (await drawPdf(pdf, 96)).toString('base64');
      const { x, y } = await shiftOf(maker, screen, file);
      const { pixels, ink } = await differenceOf(maker, screen, file);
      const [value, limit] = isRandom ? [ink, INK] : [pixels, PIXELS];
      const measures = `${x} and ${y} px away, ${isRandom ? 'ink' : 'pixels'} ${value.toFixed(3)}`;
      // Nothing has a clear place in a picture drawn at random.
      const isAway = !isRandom && Math.max(Math.abs(x), Math.abs(y)) >= HALF_MM;
      if (isAway || !(value < limit)) throw new Failed(measures);
      return measures;
    };

    const STATE = { rotation: 0, wkid: 3857, widthMm: WIDTH, where: {}, layers: [] };
    for (const { type, geometry, from = 'field', random = false, labelled = false } of CASES)
      await check(`${type}, ${geometry}`, async () => {
        const { url, at, [from]: field } = plan.layers[geometry];
        const operational = { id: geometry, title: geometry, url, layerType: 'ArcGISFeatureLayer' };
        const webmap = maps.addWebMap(`${type} ${geometry}`, {
          operationalLayers: [{ ...operational, visibility: true, opacity: 1 }],
        });
        const state = { ...STATE, webmap, extent: at };
        state.basemap = { source: { from: 'none' }, opacity: 1, grey: false };
        await open(state);
        const facts = (await page.evaluate(() => window.view.layers())).find(({ key }) => key === geometry);
        if (!facts || facts.problem) throw new Failed(`layer: ${facts?.problem ?? 'missing'}`);
        const spec = { ...neutralSpec(type), field: type === 'single' ? null : field };
        if (type === 'color-size') spec.second = field;
        const { found } = need(
          await page.evaluate(
            ([key, wanted]) => window.view.statistics(key, wanted),
            [geometry, needsOf(spec)],
          ),
          'statistics',
        );
        const renderer = resolve(spec, found, facts, DEFAULT_THEME);
        const labels = labelled
          ? {
              ...{ text: { from: 'field', field: facts.nameField ?? field }, font: plan.font, bold: false },
              ...{ size: 9, color: '#000000', halo: null, placement: 'auto', once: true },
              scales: { min: null, max: null },
            }
          : null;
        const style = { from: null, spec, renderer, edited: false };
        await open({ ...state, layers: [{ ...neutralLayer(geometry, url), style, labels }] });
        const pdf = await print();
        // The letters of the screen are not those of the service: only the file says its fonts.
        if (labelled) {
          const plain = (name) => name.toLowerCase().replace(/[^a-z\d]/g, '');
          const fonts = await fontsOf(new Uint8Array(pdf));
          if (!fonts) return 'fonts not measured: the file is too large';
          if (!fonts.some((name) => plain(name).startsWith(plain(plan.font))))
            throw new Failed('another font');
          return 'the font that was asked';
        }
        const measures = await compared(pdf, random);
        if (type !== 'heatmap') return measures;
        const isImage = (await operatorsOf(pdf)).some((name) => /^paint(Inline)?Image/.test(name));
        return `${measures}, ${isImage ? 'an image' : 'not an image'}`;
      });

    for (const address of plan.maps)
      await check('web map', async () => {
        const { status, body } = await request(`${address}?f=json`);
        if (status !== 200) throw new Failed(`HTTP ${status}`);
        const data = JSON.parse(body);
        if (!Array.isArray(data.operationalLayers)) throw new Failed('another shape');
        const basemap = { source: { from: 'web-map' }, opacity: 1, grey: false };
        await open({ ...STATE, wkid: null, extent: null, webmap: maps.addWebMap('web map', data), basemap });
        await print();
        return 'drawn and printed';
      });
    await check('requests', () => {
      if (refused > 0) throw new Failed(`${refused} stopped: to another host, signed, or writing`);
      return 'all to the given hosts, without a token';
    });
  } finally {
    await browser.close();
  }
  return results;
}

export function report(lines) {
  const text = ['## Nightly check of the maps', '', ...lines, ''].join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
export const linesOf = (results) =>
  results.map(({ name, state, details }, i) => `${i + 1}. ${name}: ${state}: ${details}`);

async function main({ NIGHTLY_MAPS: secret, MAPS_PAGES: base = 'http://127.0.0.1:21000' }) {
  if (!secret) {
    report(['Not measured: the secret NIGHTLY_MAPS is not set.']);
    return 0;
  }
  let plan;
  try {
    plan = readPlan(secret);
  } catch {
    report(['Not measured: NIGHTLY_MAPS is not usable. See scripts/nightly-maps.mjs.']);
    return 1;
  }
  const results = await checkMaps(plan, { base });
  report(linesOf(results));
  return results.every(({ state }) => state === 'ok') ? 0 : 1;
}

if (import.meta.main) {
  // What a false service throws in a route goes there too, with its address.
  for (const event of ['uncaughtException', 'unhandledRejection'])
    process.on(event, () => {
      report(['The check itself failed.']);
      process.exit(1);
    });
  process.exitCode = await main(process.env).catch(() => {
    report(['The check itself failed.']); // no details: they could quote a server
    return 1;
  });
}
