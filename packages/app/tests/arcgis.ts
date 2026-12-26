// The map services of a fake portal, true enough for the real map SDK: see the files of arcgis/. Every datum is
// invented. A request that they do not know fails the test and says its address: no answer is « probably fine ».
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PORTAL } from '@mapstudio/auth/testing';
import { RECORDINGS } from '@mapstudio/data/testing';
import type { BrowserContext, Route } from '@playwright/test';
import { answerBasemap } from './arcgis/basemaps.ts';
import {
  addressOf,
  describeLayer,
  describeService,
  generateRenderer,
  type Layer,
  layerAt,
  query,
  SERVER,
  SERVICE,
  wkidOf,
} from './arcgis/layers.ts';
import {
  describePrintService,
  describePrintTask,
  drawPage,
  type PrintedMap,
  pdfOf,
  svgOf,
} from './arcgis/print.ts';
import { ServiceError, UnknownRequest } from './arcgis/sql.ts';
import { answerPortal, type Item, PRINT, webMapItem } from './arcgis/webmaps.ts';
import type { Portal } from './portal.ts';

export { ADDRESSES, CENTER } from './arcgis/layers.ts';
export { BASEMAPS, FOREIGN, GROUPS, LAYER_ITEM, PRINT, WEBMAPS } from './arcgis/webmaps.ts';

export type MapRequest = {
  method: string;
  /** Without its query, which is in `params`. */
  url: string;
  /** Without the token. */
  params: Record<string, string>;
  /** Where the token was, if there was one. Never in an address, for the application. */
  token: 'address' | 'body' | 'header' | null;
};
export type PrintJob = {
  format: 'PDF' | 'SVG' | 'PNG32';
  webMap: PrintedMap;
  /** That of the last feature layer, on top of the others. */
  renderer: unknown;
  /** Asked, but missing from the file: the labels, and the points as groups. */
  notDrawn: string[];
};
export type Maps = {
  requests: MapRequest[];
  prints: PrintJob[];
  /** Waited for before each answer. */
  before: (url: URL) => Promise<unknown> | undefined;
  /**
   * What stops working. A refresh that fails is `portal.oauth.options.failure`. `token`: no token for a server.
   * `print-size`: a file of another size. `print-html`: a web page answers the request, or with `file-html` the file.
   */
  fail: Set<'layer' | 'webmap' | 'print' | 'print-size' | 'print-html' | 'file-html' | 'glyphs' | 'token'>;
  /** For this test. Gives its address. */
  addLayer(layer: Omit<Layer, 'id'>): string;
  /** For this test. `data` replaces parts of an empty web map. Gives its id. */
  addWebMap(title: string, data: object): string;
  tokens: {
    /** The layers and the print refuse every token known so far. The portal still accepts them. */
    layerDies(): void;
  };
};
type Asked = { method: string; url: string; params: Record<string, string>; token: string };

const PRINTS = [
  { task: decodeURI(PRINT.sync), kind: 'Synchronous' },
  { task: decodeURI(PRINT.async), kind: 'Asynchronous' },
] as const;
const OUTPUT = `${SERVER}/rest/directories/arcgisoutput/Atlas`;
// The addresses that portal.ts answers.
const RECORDED = new Set(
  readdirSync(RECORDINGS).map((file) => {
    const { request } = JSON.parse(readFileSync(join(RECORDINGS, file), 'utf8'));
    return new URL(request.url).pathname;
  }),
);
const TYPES = { PDF: 'application/pdf', SVG: 'image/svg+xml', PNG32: 'image/png' } as const;
/** The same drawing in pixels, by a reader of PDF. */
const pngOf = (pdf: Uint8Array, dpi: number) =>
  new ReadableStream<Uint8Array>({
    async start(stream) {
      // Written in JavaScript, without types.
      const reader = new URL('../../../scripts/pdf-checks/fidelity.mjs', import.meta.url).href;
      const { drawPdf } = await import(reader);
      stream.enqueue(new Uint8Array(await drawPdf(pdf, dpi)));
      stream.close();
    },
  });
const webPage = () =>
  new Response('<!doctype html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } });
const json = (body: unknown) => Response.json(body);
// ArcGIS answers its errors in a body of status 200.
const failed = (code: number, message: string, details: string[] = []) =>
  json({ error: { code, message, details } });

/** The answers, without a browser. Null: an address of someone else. */
export function mapServices(accessTokens: ReadonlySet<string>) {
  const dead = new Set<string>();
  // Those that the portal gives for one server, with the token that each comes from.
  const serverTokens = new Map<string, string>();
  const layers: Layer[] = [];
  const webMaps: Item[] = [];
  const maps: Maps = {
    requests: [],
    prints: [],
    before: () => undefined,
    fail: new Set(),
    addLayer(layer) {
      const { id, url } = addressOf(layers.length);
      layers.push({ ...layer, id });
      return url;
    },
    addWebMap(title, data) {
      const item = webMapItem(webMaps.length, title, data);
      webMaps.push(item);
      return item.id;
    },
    tokens: {
      layerDies() {
        for (const token of [...accessTokens, ...serverTokens.keys()]) dead.add(token);
      },
    },
  };
  const { fail } = maps;
  const accepts = (token = '') => accessTokens.has(serverTokens.get(token) ?? token) && !dead.has(token);
  const files = new Map<string, Response>();
  const jobs = new Map<string, { asked: number; file: string | null; cancelled?: true }>();

  // Returns the address of the file.
  function print(params: Record<string, string>): string {
    if (fail.has('print'))
      throw new ServiceError(400, 'Error executing tool.', ['Export Web Map Task failed.']);
    const { Web_Map_as_JSON, Format, Layout_Template, Report_Template, ...rest } = params;
    for (const [name, value] of Object.entries(rest))
      if (value !== '' && !['f', 'env:outSR', 'env:processSR'].includes(name))
        throw new UnknownRequest(`Parameter of a print not known: ${name}=${value}`);
    for (const name of ['env:outSR', 'env:processSR'])
      if (wkidOf(params[name]) !== 'mercator')
        throw new UnknownRequest(`A print in another projection: ${name}=${params[name]}`);
    const type = TYPES[Format as keyof typeof TYPES];
    if (!type || Layout_Template !== 'MAP_ONLY' || Report_Template)
      throw new UnknownRequest(`Print not known: ${Format}, ${Layout_Template}, ${Report_Template}`);
    const webMap = JSON.parse(Web_Map_as_JSON ?? '') as PrintedMap;
    const drawn = drawPage(webMap, accepts, layers);
    const file = fail.has('print-size') ? { ...drawn, width: drawn.width * 1.1 } : drawn;
    const renderers = webMap.operationalLayers.flatMap(({ layerDefinition, featureCollection }) =>
      [layerDefinition, ...(featureCollection?.layers ?? []).map((layer) => layer.layerDefinition)].flatMap(
        (definition) => definition?.drawingInfo?.renderer ?? [],
      ),
    );
    maps.prints.push({
      format: Format as keyof typeof TYPES,
      webMap,
      renderer: renderers.at(-1) ?? null,
      notDrawn: drawn.notDrawn,
    });
    const url = `${OUTPUT}/map-${maps.prints.length}.${type.split(/[/+]/)[1]}`;
    files.set(
      url,
      fail.has('file-html')
        ? webPage()
        : new Response(
            Format === 'PNG32'
              ? pngOf(pdfOf(file), webMap.exportOptions.dpi)
              : new Uint8Array(Format === 'PDF' ? pdfOf(file) : svgOf(file)),
            { headers: { 'content-type': type } },
          ),
    );
    return url;
  }
  const output = (url: string) => ({ paramName: 'Output_File', dataType: 'GPDataFile', value: { url } });

  function answerPrint(url: string, params: Record<string, string>): Response | null {
    const found = PRINTS.find(({ task }) => url === task.replace(/\/[^/]+$/, '') || url.startsWith(task));
    if (!found) return null;
    const { task, kind } = found;
    const rest = url.slice(task.length);
    if (!url.startsWith(task)) return json(describePrintService(kind));
    if (rest === '') return json(describePrintTask(kind));
    if (fail.has('print-html') && /^\/(execute|submitJob)$/.test(rest)) return webPage();
    if (rest === '/execute' && kind === 'Synchronous')
      return json({ results: [output(print(params))], messages: [] });
    if (rest === '/submitJob' && kind === 'Asynchronous') {
      const jobId = `j${jobs.size + 1}`;
      let file: string | null = null;
      try {
        file = print(params);
      } catch (error) {
        // The real one takes the job, then says that it failed.
        if (!(error instanceof ServiceError)) throw error;
      }
      jobs.set(jobId, { asked: 0, file });
      return json({ jobId, jobStatus: 'esriJobSubmitted' });
    }
    const [, jobId = '', part] = /^\/jobs\/(\w+)(\/cancel|\/results\/Output_File)?$/.exec(rest) ?? [];
    const job = jobs.get(jobId);
    if (!job) throw new UnknownRequest(`Not known of a print: ${rest}`);
    if (part === '/cancel') Object.assign(job, { cancelled: true, file: null });
    if (job.cancelled && part !== '/results/Output_File')
      return json({ jobId, jobStatus: 'esriJobCancelled', messages: [] });
    if (part && job.file) return json(output(job.file));
    if (part) return failed(400, 'Unable to complete operation.');
    // Not ready the first time.
    if (job.asked++ === 0) return json({ jobId, jobStatus: 'esriJobExecuting', messages: [] });
    return json({
      jobId,
      jobStatus: job.file ? 'esriJobSucceeded' : 'esriJobFailed',
      ...(job.file ? { results: { Output_File: { paramUrl: 'results/Output_File' } } } : {}),
      inputs: {},
      messages: job.file
        ? []
        : [{ type: 'esriJobMessageTypeError', description: 'Export Web Map Task failed.' }],
    });
  }

  function answer({ url, params, token }: Asked): Response | null {
    if (url.startsWith(`${PORTAL}/sharing/rest`)) {
      const path = url.slice(`${PORTAL}/sharing/rest`.length);
      const authInfo = {
        isTokenBasedSecurity: true,
        tokenServicesUrl: `${PORTAL}/sharing/rest/generateToken`,
      };
      if (path === '/info') return json({ owningSystemUrl: PORTAL, authInfo });
      const given = path === '/generateToken' ? (params.token ?? token) : token;
      if (!given) return failed(499, 'Token Required');
      if (!accessTokens.has(given)) return failed(498, 'Invalid token.');
      // ASSUMPTION: a token for a server of the portal, in exchange for that of the person.
      if (path === '/generateToken') {
        if (!params.serverUrl?.startsWith(SERVER))
          throw new UnknownRequest(`A token for another server: ${params.serverUrl}`);
        // ASSUMPTION: the words of a refusal.
        if (fail.has('token')) return failed(400, 'Unable to generate token.');
        const made = `server-${serverTokens.size + 1}`;
        serverTokens.set(made, given);
        return json({ token: made, expires: Date.now() + 1_800_000, ssl: true });
      }
      if (fail.has('webmap') && path.startsWith('/content/items/')) return failed(500, 'Internal error.');
      return answerPortal(path, params, 'demo', webMaps);
    }
    if (url === `${SERVER}/rest/info`)
      return json({
        currentVersion: 11.5,
        fullVersion: '11.5.0',
        owningSystemUrl: PORTAL,
        authInfo: { isTokenBasedSecurity: true, tokenServicesUrl: `${PORTAL}/sharing/rest/generateToken` },
      });
    // ASSUMPTION: a file is read without a token. Its name is a secret in the real service.
    const file = files.get(url);
    if (file) return file.clone();
    if (url.startsWith(OUTPUT)) return new Response('Not found', { status: 404 });
    const basemap = answerBasemap(url);
    if (basemap) return basemap;
    if (!url.startsWith(`${SERVER}/rest/services/Atlas/`)) {
      if (RECORDED.has(new URL(url).pathname)) return null;
      throw new UnknownRequest('Neither here nor in the recordings');
    }
    if (!token) return failed(499, 'Token Required');
    if (!accepts(token)) return failed(498, 'Invalid token.');
    const printed = answerPrint(url, params);
    if (printed) return printed;
    if (fail.has('layer')) return failed(500, 'Error performing query operation');
    if (url === SERVICE) return json(describeService(layers));
    const [, address = url, action] = /^(.*\/\d+)\/(query|generateRenderer)$/.exec(url) ?? [];
    const layer = layerAt(address, layers);
    if (layer.forbidden) return failed(403, 'You do not have permissions to access this resource.');
    if (action === 'query') return json(query(layer, params));
    if (action) return json(generateRenderer(layer, params));
    return json(describeLayer(layer));
  }

  return {
    maps,
    answer(asked: Asked): Response | null {
      try {
        return answer(asked);
      } catch (error) {
        if (error instanceof ServiceError) return failed(error.code, error.message, error.details);
        // Any other error too: a JSON that cannot be read. The token stays out of the message.
        const params = Object.entries(asked.params).filter(([name]) => name !== 'token');
        const written = params.map(([name, value]) => `${name}=${value.slice(0, 500)}`).join('&');
        throw new UnknownRequest(`${asked.method} ${asked.url}?${written}\n${error}`, { cause: error });
      }
    },
  };
}

// The SDK sends its cookies to the portal: a browser then refuses an answer for any origin.
const allowing = (origin = '*') => ({
  'access-control-allow-origin': origin,
  ...(origin === '*' ? {} : { 'access-control-allow-credentials': 'true' }),
});

/**
 * Adds the map services to a fake portal. Call it after `simulatePortal`: its routes come first. The recorded
 * addresses go on to the portal, and other hosts to the guard of fixtures.ts, which fails the test.
 */
export async function simulateMaps(context: BrowserContext, portal: Portal): Promise<Maps> {
  const { maps, answer } = mapServices(portal.oauth.accessTokens);
  const handle = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    // The data of the page, beside its maps.
    if (Object.keys(portal.tables).some((layer) => request.url().startsWith(layer))) return route.fallback();
    const body = new URLSearchParams(request.postData() ?? '');
    const headers = request.headers();
    const [, header] =
      /^Bearer (.+)$/.exec(headers['x-esri-authorization'] ?? headers.authorization ?? '') ?? [];
    const token = url.searchParams.get('token') ?? body.get('token') ?? header ?? '';
    const { token: _, ...params } = Object.fromEntries([...url.searchParams, ...body]);
    const asked = { method: request.method(), url: decodeURI(url.origin + url.pathname), params };
    await maps.before(url);
    let response: Response | null;
    try {
      response = answer({ ...asked, token });
    } catch (error) {
      await route.abort().catch(() => {});
      // Playwright fails the test with it.
      throw error;
    }
    if (!response) return route.fallback();
    maps.requests.push({
      ...asked,
      token: !token
        ? null
        : url.searchParams.has('token')
          ? 'address'
          : body.has('token')
            ? 'body'
            : 'header',
    });
    const answered = { ...Object.fromEntries(response.headers), ...allowing(headers.origin) };
    // The page may have aborted the request, or left.
    await route
      .fulfill({
        status: response.status,
        headers: answered,
        body: Buffer.from(await response.arrayBuffer()),
      })
      .catch(() => {});
  };
  await context.route(`${SERVER}/**`, handle);
  await context.route(`${PORTAL}/sharing/rest/**`, (route) =>
    new URL(route.request().url()).pathname.includes('/oauth2/') ? route.fallback() : handle(route),
  );
  await context.route('**/glyphs/**', (route) =>
    maps.fail.has('glyphs') ? route.fulfill({ status: 404, body: '' }) : route.fallback(),
  );
  return maps;
}
