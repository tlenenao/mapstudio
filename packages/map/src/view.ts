import * as reactiveUtils from '@arcgis/core/core/reactiveUtils.js';
import type Geometry from '@arcgis/core/geometry/Geometry.js';
import * as projectOperator from '@arcgis/core/geometry/operators/projectOperator.js';
import Point from '@arcgis/core/geometry/Point.js';
import SpatialReference from '@arcgis/core/geometry/SpatialReference.js';
import Viewpoint from '@arcgis/core/Viewpoint.js';
import MapView from '@arcgis/core/views/MapView.js';
import type WebMap from '@arcgis/core/WebMap.js';
import {
  fittingScale,
  groundFactor,
  type LayerFacts,
  type MapExtent,
  type PrintFacts,
  viewScale,
} from '@mapstudio/core';
import { MapError, mapError } from './errors.ts';
import type { AnyLayer } from './facts.ts';
import { type Backdrop, openSheet, type Sheet, writtenOf } from './layers.ts';
import { afterSeen } from './seen.ts';
import { lacksFiles, onReturn, tell, trafficNow } from './session.ts';
import { isTrueToScale, type MapState } from './state.ts';

export type OpenMap = {
  /** Resolves once drawn; the image before stays until then. A later call replaces one that waits. */
  update(state: MapState, signal: AbortSignal): Promise<void>;
  /** What is shown. Changes only by `update`, or by the person while `movable`. */
  extent(): MapExtent;
  /** Where its web map is by itself. Null: it does not say, or not for this projection. */
  home(): MapHome | null;
  /** Lets the person move it, with the pointer and the keyboard. `onMove`: once, when they stop. */
  movable(onMove: ((extent: MapExtent) => void) | null): void;
  /** Ends a move that still slides, and tells it now. */
  settle(): void;
  /** From the bottom to the top, groups included, then those of the state that are not there. */
  layers(): readonly LayerFacts[];
  /** Those of the background, which no setting names. */
  background(): readonly LayerFacts[];
  /** False: it has one, which is not there or not whole. */
  hasBackground(): boolean;
  /** The browser no longer draws it: `onProblem` has just said so. To be closed. */
  isLost(): boolean;
  /** `drawingInfo.renderer` of the web map, or of the service. Null: none. */
  original(key: string): unknown;
  /** Once `original` has the pictures of the symbols that came after the map, or that never will. */
  symbols(): Promise<void>;
  /** Another text when the web map was saved with anything else. Says nothing of it. */
  written(): string;
  printFacts(): PrintFacts;
  backdrop(): Backdrop;
  attributions(): readonly string[];
  picture(): Promise<Blob>;
  close(): void;
};
/** Where a web map is by itself: a box to hold, or a point, without a size, and its scale. Metres of map. */
export type MapHome = Pick<MapExtent, 'x' | 'y' | 'wkid'> & {
  width: number;
  height: number;
  scale: number | null;
};
// `size`: in pixels, when the place was last given.
type Live = { root: HTMLDivElement; view: MapView; sheet: Sheet; size: string; home: MapHome | null };

// Some public servers need 20 s for a first map.
const LONGEST = 40_000;
// Then a file of the SDK that does not come is looked for.
const LATE_FILE = 10_000;
// Then a background whose server does not answer is given up: the layers have the rest of the time.
const SILENT_BACKGROUND = 25_000;
// One gesture may stop and go on, as the steps of a wheel.
const STILL = 150;
const WEB_MERCATOR = 3857;

type Shown = { view: MapView; state: MapState | null; labels: ReturnType<Sheet['labels']> };
const views = new WeakMap<OpenMap, () => Shown>();
/** For the other files of this package: never given out of it. */
export function viewOf(map: OpenMap): MapView {
  return shownBy(map).view;
}
/** With its state, which is another object after each change. Null once closed. */
export function shownBy(map: OpenMap): Shown {
  const shown = views.get(map);
  if (!shown) throw new Error('Not an open map');
  return shown();
}

/** Waits for what the signal of the caller, and the longest time, allow. `count`: what counts this time. */
export async function within<T>(
  signal: AbortSignal,
  waiting: () => string | null,
  work: (all: AbortSignal) => Promise<T>,
  longest = LONGEST,
  count: (delay: number, act: () => void) => () => void = afterSeen,
) {
  const limit = new AbortController();
  const stopCounting = count(longest, () => limit.abort());
  const all = AbortSignal.any([signal, limit.signal]);
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = () => reject(all.reason);
  all.addEventListener('abort', stop, { once: true });
  // The SDK waits for ever for a file that is not there.
  const asking = setTimeout(async () => {
    if (await lacksFiles(all)) reject(new MapError('sdk-missing'));
  }, LATE_FILE);
  try {
    signal.throwIfAborted();
    return await Promise.race([work(all), stopped]);
  } catch (error) {
    signal.throwIfAborted();
    if (!limit.signal.aborted) throw mapError(error);
    const why = trafficNow();
    if (why === 'silent') throw new MapError('unreachable', waiting(), 'too long');
    // No layer is to blame for the weight of them all.
    throw new MapError(why === 'slow' ? 'too-slow' : 'too-heavy');
  } finally {
    stopCounting();
    clearTimeout(asking);
    all.removeEventListener('abort', stop);
  }
}

async function projected<T extends Geometry>(geometry: T, to: SpatialReference): Promise<T> {
  if (geometry.spatialReference.equals(to)) return geometry;
  await projectOperator.load();
  const refusal = new MapError('unsupported', null, 'no such place in this projection');
  try {
    const found = projectOperator.execute(geometry as never, to);
    if (found) return found as unknown as T;
  } catch {
    // It does not know this projection.
  }
  throw refusal;
}
/** « Cette carte ne peut pas être imprimée à une échelle. » */
function refuseWithoutScale({ latestWkid, wkid, isGeographic, metersPerUnit }: SpatialReference): void {
  if (!isTrueToScale({ wkid: latestWkid ?? wkid ?? null, isGeographic, metersPerUnit }))
    throw new MapError('unsupported', null, 'no true scale');
}
/** Where a state is, in the projection of the view. */
async function placeOf(state: MapState, sheet: Sheet, view: MapView): Promise<MapExtent> {
  const place = await wantedPlace(state, sheet, view);
  if (![place.x, place.y, place.scale].every(Number.isFinite) || place.scale <= 0)
    throw new MapError('unsupported', null, 'no such place');
  return place;
}
const wkidOf = ({ spatialReference: { latestWkid, wkid } }: MapView) => latestWkid ?? wkid ?? WEB_MERCATOR;
async function wantedPlace(state: MapState, sheet: Sheet, view: MapView): Promise<MapExtent> {
  const { spatialReference } = view;
  const wkid = wkidOf(view);
  if (state.extent) {
    const { x, y, wkid: from, scale } = state.extent;
    const own = new SpatialReference({ wkid: from });
    // Its scale would mean nothing on the ground.
    refuseWithoutScale(own);
    const point = await projected(new Point({ x, y, spatialReference: own }), spatialReference);
    const there = { x: point.x, y: point.y, wkid, scale };
    // The same size on the ground.
    return { ...there, scale: (scale * groundFactor(state.extent)) / groundFactor(there) };
  }
  const { width, height, ...home } = await homeOf(sheet, view);
  const frame = { width: state.widthMm, height: (state.widthMm * view.height) / view.width };
  return { ...home, scale: home.scale ?? fittingScale({ width, height }, frame, state.rotation) };
}
const firstOf = ({ layers }: MapState) => layers.find(({ added }) => added)?.url;
const WHOLE = { width: 0, height: 0, scale: 50_000_000 };
async function homeOf({ map }: Sheet, view: MapView): Promise<MapHome> {
  const wkid = wkidOf(view);
  const viewpoint = (map as WebMap).initialViewProperties?.viewpoint;
  // The SDK reads as 0 what is not a number, and shows another place.
  const written = Object.entries(writtenOf(map).initialState?.viewpoint?.targetGeometry ?? {});
  if (written.some(([name, value]) => /^[xy](min|max)?$/.test(name) && !Number.isFinite(value ?? Number.NaN)))
    throw new MapError('unsupported', null, 'no such place');
  const layers = map.layers as unknown as Iterable<AnyLayer>;
  const target = viewpoint?.targetGeometry ?? [...layers].find(({ fullExtent }) => fullExtent)?.fullExtent;
  if (!target) return { x: 0, y: 0, wkid, ...WHOLE };
  const place = await projected(target as Geometry, view.spatialReference);
  if (place.type === 'point') {
    const { x, y } = place as Point;
    return { x, y, wkid, ...WHOLE, scale: viewpoint?.scale || WHOLE.scale };
  }
  const extent = place.extent;
  if (!extent) throw new MapError('unsupported', null, 'no such place in this projection');
  const { width, height } = extent;
  const { x, y } = extent.center;
  return { x, y, wkid, ...WHOLE, ...(width || height ? { width, height, scale: null } : {}) };
}
const sizeOf = ({ width, height }: MapView) => `${width} ${height}`;
const ratioOf = (extent: MapExtent, widthMm: number, { width }: MapView) =>
  viewScale({ ...extent, scale: 1 }, widthMm, width);
function go(view: MapView, sheet: Sheet, extent: MapExtent, { rotation, widthMm }: MapState): void {
  sheet.fit(ratioOf(extent, widthMm, view), extent.scale);
  const { x, y } = extent;
  const targetGeometry = new Point({ x, y, spatialReference: view.spatialReference });
  const scale = viewScale(extent, widthMm, view.width);
  // Its own setter: a viewpoint cannot turn a view that the person may not turn.
  view.rotation = rotation;
  view.viewpoint = new Viewpoint({ targetGeometry, scale, rotation }) as never;
}

/** Resolves when the view has nothing more to draw. */
export async function drawn(view: MapView, signal: AbortSignal): Promise<void> {
  // A change is only seen by the view at its next image.
  await new Promise(requestAnimationFrame);
  await reactiveUtils.whenOnce(() => view.fatalError || !view.updating, signal);
  if (view.fatalError) throw new MapError('context-lost');
}
const busy = (view: MapView, sheet: Sheet) =>
  sheet.waiting() ?? view.allLayerViews.find(({ updating }) => updating)?.layer.id ?? null;

/** Does this, without the background if its server does not answer. `silent`: once it does not. */
async function sparing<T>(
  live: () => { view: MapView | undefined; sheet: Sheet | undefined },
  work: (silent: AbortSignal) => Promise<T>,
): Promise<T> {
  const silent = new AbortController();
  let asking: ReturnType<typeof setInterval> | undefined;
  const look = () => {
    if (trafficNow() !== 'silent') return;
    silent.abort();
    const { view, sheet } = live();
    const isAwaited = (layer: AnyLayer) => {
      if (layer.loadStatus === 'failed' || sheet?.failed.has(layer)) return false;
      return view?.allLayerViews.find((one) => (one.layer as unknown) === layer)?.updating ?? true;
    };
    if (sheet?.bases().some(isAwaited)) sheet.dropBackground();
  };
  const stop = afterSeen(SILENT_BACKGROUND, () => {
    clearInterval(asking);
    asking = setInterval(look, 1000);
  });
  try {
    return await work(silent.signal);
  } finally {
    stop();
    clearInterval(asking);
  }
}

async function openLive(container: HTMLElement, state: MapState, signal: AbortSignal) {
  const root = document.createElement('div');
  Object.assign(root.style, { position: 'absolute', inset: '0' });
  // Nothing in it takes the pointer or the keyboard, until `movable`.
  root.inert = true;
  let sheet: Sheet | undefined;
  let view: MapView | undefined;
  const destroy = () => {
    view?.destroy();
    sheet?.destroy();
    root.remove();
  };
  try {
    return await within(
      signal,
      () => (sheet && (view ? busy(view, sheet) : sheet.waiting())) ?? null,
      (signal) =>
        sparing(
          () => ({ view, sheet }),
          async (silent) => {
            const opened = await openSheet(state, signal);
            sheet = opened;
            const { map, failed } = opened;
            const own = (map as WebMap).initialViewProperties?.spatialReference;
            const wkid = state.wkid ?? state.extent?.wkid ?? WEB_MERCATOR;
            const spatialReference = state.wkid === null && own ? own : new SpatialReference({ wkid });
            refuseWithoutScale(spatialReference);
            const apply = await opened.prepare(state, signal, silent);
            signal.throwIfAborted();
            apply();
            // Under the map that it replaces, which hides it until it is drawn.
            container.prepend(root);
            const made = new MapView({
              ...{ container: root, spatialReference, popupEnabled: false },
              ui: { components: [] },
              // Any scale, and never another rotation than that of the block.
              constraints: { snapToZoom: false, rotationEnabled: false },
            });
            view = made;
            made.on('layerview-create-error', ({ layer, error }) => failed.set(layer, error));
            await reactiveUtils.whenOnce(() => made.width > 0 && made.height > 0, signal);
            const place = await placeOf(state, opened, made);
            signal.throwIfAborted();
            go(made, opened, place, state);
            // Not in the constructor: its type refuses a WebMap under `exactOptionalPropertyTypes`.
            (made as { map: unknown }).map = map;
            await made.when();
            go(made, opened, place, state);
            await drawn(made, signal);
            made.addHandles(
              reactiveUtils.when(
                () => made.fatalError,
                () => tell(new MapError('context-lost')),
              ),
            );
            const home = await homeOf(opened, made).catch(() => null);
            signal.throwIfAborted();
            const lacking = [...failed.values()].map((error) => mapError(error));
            for (const error of lacking) if (error.code === 'sdk-missing') throw error;
            return { live: { root, view: made, sheet: opened, size: sizeOf(made), home }, place };
          },
        ),
    );
  } catch (error) {
    destroy();
    throw error;
  }
}

/**
 * Opens a map in this element, whose size is that of the frame, in millimetres of the page at any zoom. The element
 * must be positioned. `signal`: of the opening only.
 * `unsupported`: a map that cannot have a scale, in degrees, in 3D, or in a projection of the whole world.
 */
export async function openMap(
  container: HTMLElement,
  first: MapState,
  signal: AbortSignal,
): Promise<OpenMap> {
  let applied = first;
  const opened = await openLive(container, first, signal);
  let live: Live = opened.live;
  let shown = opened.place;
  const closed = new AbortController();
  let turn: AbortController | undefined;
  let onMove: ((extent: MapExtent) => void) | null = null;
  // The person has signed in again: all is to be asked again.
  let stale = false;
  // The gesture was ended from outside. The view may still have some of its moves to play.
  let isOver = false;
  let watching: { remove(): void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function report(): void {
    clearTimeout(timer);
    const { center, scale } = live.view;
    if (!center) return;
    const nominal = scale / ratioOf(shown, applied.widthMm, live.view);
    // A hundredth of a millimetre on paper: less is not a move.
    const least = nominal / 100_000;
    const moved =
      Math.abs(center.x - shown.x) > least ||
      Math.abs(center.y - shown.y) > least ||
      Math.abs(nominal / shown.scale - 1) > 1e-6;
    if (!moved) return;
    if (isOver) {
      go(live.view, live.sheet, shown, applied);
      return;
    }
    shown = { ...shown, x: center.x, y: center.y, scale: nominal };
    applied = { ...applied, extent: shown };
    live.sheet.fit(ratioOf(shown, applied.widthMm, live.view), nominal);
    onMove?.(shown);
  }
  function listen(): void {
    watching?.remove();
    live.root.inert = onMove === null;
    if (onMove === null) return;
    watching = reactiveUtils.watch(
      () => live.view.stationary,
      (still) => {
        clearTimeout(timer);
        if (still) timer = setTimeout(report, STILL);
      },
    );
  }
  const sayBackground = () => {
    const problem = live.sheet.backgroundProblem();
    if (problem) tell(problem);
  };

  async function update(state: MapState, signal: AbortSignal): Promise<void> {
    turn?.abort();
    turn = new AbortController();
    const all = AbortSignal.any([signal, turn.signal, closed.signal]);
    // Of several calls at once, only the last one goes on.
    await Promise.resolve();
    all.throwIfAborted();
    // A blank map without a place is framed on its first layer, which only an opening looks for.
    const isElsewhere = state.webmap === null && state.extent === null && firstOf(state) !== firstOf(applied);
    if (stale || isElsewhere || state.webmap !== applied.webmap || state.wkid !== applied.wkid) {
      const next = await openLive(container, state, all);
      const old = live;
      ({ live, place: shown } = next);
      applied = state;
      stale = false;
      listen();
      old.view.destroy();
      old.sheet.destroy();
      old.root.remove();
    } else {
      const { root, view, sheet } = live;
      await within(
        all,
        () => busy(view, sheet),
        (signal) =>
          sparing(
            () => live,
            async (silent) => {
              const apply = await sheet.prepare(state, signal, silent);
              const changes = (from: MapState) => JSON.stringify([from.extent, from.rotation, from.widthMm]);
              // The element may have been given another size just before: the view only measures it at a later image.
              const isMeasured = () =>
                root.clientWidth === 0 ||
                (view.width === root.clientWidth && view.height === root.clientHeight);
              await reactiveUtils.whenOnce(isMeasured, signal);
              const stays = changes(state) === changes(applied) && sizeOf(view) === live.size;
              const place = stays ? null : await placeOf(state, sheet, view);
              signal.throwIfAborted();
              apply();
              applied = state;
              if (place) {
                shown = place;
                live.size = sizeOf(view);
                go(view, sheet, place, state);
              }
              await drawn(view, signal);
            },
          ),
      );
    }
    sayBackground();
  }

  const begin = (event: Event) => {
    if (!(event instanceof KeyboardEvent && (event.ctrlKey || event.metaKey))) isOver = false;
  };
  for (const type of ['pointerdown', 'wheel', 'keydown'])
    container.addEventListener(type, begin, { capture: true, passive: true, signal: closed.signal });
  const stopReturns = onReturn(() => {
    stale = true;
    // The next `update` tries again.
    update(applied, closed.signal).catch((error) => closed.signal.aborted || tell(mapError(error)));
  });
  const map: OpenMap = {
    update,
    extent: () => shown,
    home: () => live.home,
    movable(listener) {
      if (onMove) report();
      onMove = listener;
      isOver = false;
      listen();
      if (listener) live.view.focus();
    },
    settle() {
      if (!onMove) return;
      report();
      isOver = true;
      // The same place again: the view stops there.
      live.view.viewpoint = live.view.viewpoint.clone() as never;
    },
    layers: () => live.sheet.facts(),
    background: () => live.sheet.backgroundFacts(),
    hasBackground: () => live.sheet.backgroundProblem() === null,
    isLost: () => !!live.view.fatalError,
    original: (key) => live.sheet.original(key),
    symbols: () => live.sheet.symbols(),
    written: () => live.sheet.written,
    printFacts: () => live.sheet.printFacts(),
    backdrop: () => live.sheet.backdrop(),
    // Words only: some services write them in HTML.
    attributions: () =>
      live.view.attributionItems.map(
        ({ text }) => new DOMParser().parseFromString(text, 'text/html').body.textContent,
      ),
    async picture() {
      const { view, sheet } = live;
      return within(
        closed.signal,
        () => busy(view, sheet),
        async (signal) => {
          await drawn(view, signal);
          const density = Math.min(devicePixelRatio, 2);
          const [width, height] = [view.width, view.height].map((side) => Math.round(side * density));
          const { data } = await view.takeScreenshot({ width: width as number, height: height as number });
          const canvas = new OffscreenCanvas(data.width, data.height);
          // Without the graphics card, which would have to give the image back at once.
          canvas.getContext('2d', { willReadFrequently: true })?.putImageData(data, 0, 0);
          return canvas.convertToBlob();
        },
      );
    },
    close() {
      if (closed.signal.aborted) return;
      closed.abort();
      stopReturns();
      clearTimeout(timer);
      watching?.remove();
      onMove = null;
      live.view.destroy();
      live.sheet.destroy();
      live.root.remove();
    },
  };
  views.set(map, () => ({
    ...{ view: live.view, labels: live.sheet.labels() },
    state: closed.signal.aborted ? null : applied,
  }));
  sayBackground();
  return map;
}
