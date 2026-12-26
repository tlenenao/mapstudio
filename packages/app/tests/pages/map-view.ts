// `openMap`, without the application: the test drives it from its own side.
import {
  type LayerFacts,
  type MapExtent,
  neutralLayer,
  type ProtectedLayer,
  policyProblems,
  type StatisticsRequest,
} from '@mapstudio/core';
import type {
  countsOf,
  MapErrorCode,
  MapState,
  OpenMap,
  PrintRequest,
  StatisticsSource,
  TemplateRequest,
} from '@mapstudio/map';
import { auth, signIn, start, told } from './person.ts';

const page = document.getElementById('page') as HTMLDivElement;
const container = document.getElementById('map') as HTMLDivElement;
Object.assign(container.style, { position: 'relative' });
Object.assign(page.style, { transformOrigin: '0 0' });
const PX_PER_MM = 96 / 25.4;

let map: OpenMap | undefined;
const moves: MapExtent[] = [];
const NEVER = new AbortController().signal;
/** What a promise became, in a form that leaves the page. */
type Ended = 'done' | 'AbortError' | { code: MapErrorCode; layer: string | null };
const ended = (promise: Promise<unknown>): Promise<Ended> =>
  promise.then(
    () => 'done' as const,
    (error) => (error.name === 'AbortError' ? error.name : { code: error.code, layer: error.layer }),
  );
type Maps = typeof import('@mapstudio/map');
let asking = new AbortController();
let hidden: ProtectedLayer[] = [];
// As the application does: the policies judge what the map says of the layer.
const mayRead = (facts: LayerFacts) =>
  policyProblems({ setting: neutralLayer(facts.key, facts.url), facts }, [], {
    ...{ freeColors: true, labelFonts: [], protectedLayers: hidden },
  }).length === 0;
async function ask<T>(
  key: string,
  read: (maps: Maps, source: StatisticsSource, signal: AbortSignal) => Promise<T>,
): Promise<{ found: T } | { failure: Ended }> {
  asking = new AbortController();
  let found: T | undefined;
  const end = await ended(
    read(await import('@mapstudio/map'), { key, mayRead }, asking.signal).then((answer) => {
      found = answer;
    }),
  );
  return end === 'done' ? { found: found as T } : { failure: end };
}
const opened = () => {
  if (!map) throw new Error('No map');
  return map;
};

const view = {
  ...{ signIn, start },
  told: () => told,
  moved: () => moves,
  status: () => auth.getState().status,
  /** The frame, in millimetres of the page, and the zoom of the page or of the element itself. */
  frame(widthMm: number, heightMm: number, zoom: { page?: number; element?: number } = {}) {
    const { page: ofPage = 1, element = 1 } = zoom;
    page.style.transform = `scale(${ofPage})`;
    container.style.width = `${widthMm * PX_PER_MM * element}px`;
    container.style.height = `${heightMm * PX_PER_MM * element}px`;
  },
  async open(state: MapState, abortAfter?: number): Promise<Ended> {
    const { openMap } = await import('@mapstudio/map');
    map?.close();
    map = undefined;
    const signal = abortAfter === undefined ? NEVER : aborted(abortAfter);
    return ended(
      openMap(container, state, signal).then((next) => {
        map = next;
      }),
    );
  },
  /** At once, without waiting for one another. */
  update: (...states: MapState[]): Promise<Ended[]> =>
    Promise.all(states.map((state) => ended(opened().update(state, NEVER)))),
  /** The second one after this time, in milliseconds. */
  async replace(first: MapState, second: MapState, after: number): Promise<Ended[]> {
    const one = ended(opened().update(first, NEVER));
    await new Promise((resolve) => setTimeout(resolve, after));
    return [...(await Promise.all([one, ended(opened().update(second, NEVER))]))];
  },
  layers: () => opened().layers(),
  background: () => opened().background(),
  original: (key: string) => opened().original(key),
  symbols: () => opened().symbols(),
  printFacts: () => opened().printFacts(),
  backdrop: () => opened().backdrop(),
  attributions: () => opened().attributions(),
  extent: () => opened().extent(),
  movable: (yes: boolean) => opened().movable(yes ? (extent) => moves.push(extent) : null),
  async picture() {
    const bitmap = await createImageBitmap(await opened().picture());
    return { width: bitmap.width, height: bitmap.height };
  },
  statistics: (key: string, request: StatisticsRequest) =>
    ask(key, (maps, source, signal) => maps.statisticsOf(opened(), source, request, signal)),
  bins: (key: string, request: Parameters<Maps['binsOf']>[2]) =>
    ask(key, (maps, source, signal) => maps.binsOf(opened(), source, request, signal)),
  counts: (key: string, renderer: Parameters<typeof countsOf>[2]) =>
    ask(key, (maps, source, signal) => maps.countsOf(opened(), source, renderer, signal)),
  forget: async () => (await import('@mapstudio/map')).forgetStatistics(),
  /** What came back, one character for each byte, or why nothing did. */
  async print(request: PrintRequest, abortAfter?: number) {
    asking = new AbortController();
    if (abortAfter !== undefined) setTimeout(() => asking.abort(), abortAfter);
    const { printMap } = await import('@mapstudio/map');
    return printMap(opened(), request, asking.signal).then(
      ({ bytes }) => ({ file: Array.from(bytes, (byte) => String.fromCharCode(byte)).join('') }),
      (error) => ({
        failure: error.name === 'AbortError' ? error.name : { code: error.code, layer: error.layer },
        said: whole(error),
      }),
    );
  },
  /** The map as a server will print it. The map is no longer good for anything else. */
  async template(request: TemplateRequest) {
    const { templateOf } = await import('@mapstudio/map');
    return templateOf(opened(), request, NEVER).then(
      (template) => ({ template }),
      (error) => ({ failure: { code: error.code as MapErrorCode, layer: error.layer as string | null } }),
    );
  },
  /** Ends the question that waits. */
  giveUp: () => asking.abort(),
  hide: (layers: ProtectedLayer[]) => {
    hidden = layers;
  },
  close: () => map?.close(),
  /** All that the errors of the layers hold, for whoever looks for a token there. */
  async errors(): Promise<string> {
    // Not given out of its package.
    const { viewOf } = await import('../../../map/src/view.ts');
    return whole(
      viewOf(opened())
        .map?.allLayers.toArray()
        .map(({ loadError }) => loadError),
    );
  },
  /** How the background is drawn. */
  async looks() {
    const { viewOf } = await import('../../../map/src/view.ts');
    const layers = viewOf(opened()).map?.basemap?.baseLayers.toArray() ?? [];
    return layers.map((layer) => ({
      ...{ opacity: layer.opacity, effect: (layer as { effect?: unknown }).effect, loaded: layer.loaded },
    }));
  },
  logged: () => logged,
  left: () => container.childElementCount,
};
/** The texts of an object, whatever its depth. */
function whole(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== 'object' || value === null)
    return `${typeof value === 'function' ? '' : String(value)} `;
  if (seen.has(value) || value instanceof Node) return '';
  seen.add(value);
  // Those of an error are not enumerable.
  const names = new Set([
    ...Object.keys(value),
    ...(value instanceof Error ? ['name', 'message', 'stack'] : []),
  ]);
  return [...names]
    .map((name) => `${name}: ${whole((value as Record<string, unknown>)[name], seen)}`)
    .join('');
}
const logged: string[] = [];
for (const level of ['error', 'warn', 'log', 'info', 'debug'] as const) {
  const write = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    logged.push(whole(args));
    write(...args);
  };
}
function aborted(after: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), after);
  return controller.signal;
}
export type MapViewPage = typeof view;
Object.assign(window, { view });
