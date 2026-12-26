import {
  type LayerFacts,
  type LayerSetting,
  needsOf,
  neutralSpec,
  type PageTheme,
  type Renderer,
  resolve,
  type Statistics,
  type StyleSpec,
} from '@mapstudio/core';
import type { StatisticsSource, statisticsOf } from '@mapstudio/map';
import type { MapProblem } from '../texts/map.ts';
import type { Calm, Hold } from './calm.ts';
import type { Live } from './live.ts';

export type LayerStyle = NonNullable<LayerSetting['style']>;
type Change = (spec: StyleSpec) => void;
/** Where the styles are kept: `createStyles`, over the store of the editor. */
export type Styles = {
  /** What its map says of a layer, once it was open. */
  facts(block: string, key: string): LayerFacts | undefined;
  get(block: string, key: string): LayerStyle | null;
  /** `choice`: one step of undo, never merged with another. `refresh`: only the data have changed. */
  set(block: string, key: string, style: LayerStyle, why: 'choice' | 'refresh'): void;
  /** Tells each undo, whatever it takes back. Returns what stops it. */
  onUndo(listener: () => void): () => void;
};
/** A style that was chosen and is not drawn yet. `isLong`: to be told as such. */
export type Waiting = { spec: StyleSpec; isLong: boolean };
type Computing = Waiting & { stop: AbortController };

const LONG = 200;
/** Between two palettes that are tried one after the other: the map is drawn for the last one only. */
const NEXT = 300;
const LONGEST_REFRESH = 10_000;
const OPEN = Number.MAX_SAFE_INTEGER;
const failure = (code: MapProblem) => Object.assign(new Error(code), { code });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the statistics of the first one are enough for the second one. Limits by hand need the values only. */
function sameNeeds(before: StyleSpec, after: StyleSpec): boolean {
  const { method, classes } = before;
  return same(needsOf(before), needsOf(after.method === 'manual' ? { ...after, method, classes } : after));
}
/**
 * What a drawing says of the values that it was made from, so that another palette never moves its limits.
 * Null: not enough.
 */
function readBack(before: LayerStyle, spec: StyleSpec): [StyleSpec, Statistics] | null {
  const { renderer } = before;
  if (renderer.type === 'dotDensity') return [spec, { kind: 'dots', perDot: renderer.dotValue }];
  if (renderer.type === 'heatmap')
    return [spec, { kind: 'heat', radius: renderer.radius, maxDensity: renderer.maxDensity }];
  if (renderer.type !== 'classBreaks') return null;
  if (spec.type === 'classes') {
    const limits = renderer.classBreakInfos.slice(0, -1).map(({ classMaxValue }) => classMaxValue);
    // By hand, for they are rounded already.
    const kept = spec.method === 'manual' ? spec : { ...spec, method: 'manual' as const, limits };
    return [kept, { kind: 'classes', limits: [], min: -OPEN, max: OPEN }];
  }
  const rangeIn = (type: 'colorInfo' | 'sizeInfo') => {
    const stops = renderer.visualVariables?.find((one) => one.type === type)?.stops;
    return stops && { min: stops[0]?.value ?? 0, max: stops.at(-1)?.value ?? 0 };
  };
  // Around a centre, the colours go farther than the values.
  const color = before.spec?.palette.kind === 'diverging' ? undefined : rangeIn('colorInfo');
  const size = rangeIn('sizeInfo');
  if (spec.type === 'color-size') return color && size ? [spec, { kind: 'two-ranges', size, color }] : null;
  const range = spec.type === 'size' ? size : color;
  return range ? [spec, { kind: 'range', ...range }] : null;
}

/**
 * Changes the style of a layer, and never gets in the way: what needs no statistics is one step at once, the rest is
 * asked once the person is calm. A style always goes with its own drawing.
 */
export function createRestyle({
  live,
  calm,
  statisticsOf: ask,
  forgetStatistics,
  mayRead,
  theme,
  styles,
}: {
  live: Pick<Live, 'activate' | 'dataOf' | 'shownOf' | 'withMap'>;
  calm: Pick<Calm, 'whenCalm'> & Hold;
  statisticsOf: typeof statisticsOf;
  forgetStatistics: () => void;
  /** What the policies say: `policyProblems` has nothing against this layer. */
  mayRead: StatisticsSource['mayRead'];
  theme: () => PageTheme;
  styles: Styles;
}) {
  // By style: an undo then finds those of the drawing that it brings back.
  const known = new Map<string, Statistics>();
  const nameOf = ({ spec, renderer }: LayerStyle) => JSON.stringify([spec && needsOf(spec), renderer]);
  const computing = new Map<string, Computing>();
  const listeners = new Set<() => void>();
  const idOf = (block: string, key: string) => JSON.stringify([block, key]);
  const wait = (id: string, next: Computing | null) => {
    if (next) computing.set(id, next);
    else computing.delete(id);
    for (const listener of listeners) listener();
  };

  function factsOf(block: string, key: string): LayerFacts {
    const facts = styles.facts(block, key);
    if (!facts) throw failure('not-found');
    if (!mayRead(facts)) throw failure('forbidden');
    return facts;
  }
  function needLive(block: string): void {
    const { isLive, problem } = live.shownOf(block);
    if (!isLive) throw failure(problem ?? 'context-lost');
  }
  /**
   * Asks, then waits for the person to be calm. The data of the page may have changed since the map was drawn: asked
   * again then. Null: the block is gone, or has another web map. `note`: called with the version of the map.
   */
  async function askOfPage(
    block: string,
    signal: AbortSignal,
    question: (note: (version: number) => void) => Promise<Statistics>,
  ): Promise<Statistics | null> {
    const webmap = live.dataOf(block)?.webmap;
    const isThere = () => webmap !== undefined && live.dataOf(block)?.webmap === webmap;
    try {
      for (;;) {
        let asked: number | undefined;
        const statistics = await question((version) => {
          asked = version;
        });
        await calm.whenCalm(signal);
        signal.throwIfAborted();
        if (!isThere()) return null;
        if (live.dataOf(block)?.version === asked) return statistics;
        // The map could not follow: the same question would never end.
        const { problem } = live.shownOf(block);
        if (problem) throw failure(problem);
      }
    } catch (error) {
      // It then fails for a reason that is not its own.
      if (!signal.aborted && !isThere()) return null;
      throw error;
    }
  }
  function specOf(block: string, key: string, change: Change): StyleSpec {
    const chosen = computing.get(idOf(block, key)) ?? styles.get(block, key);
    const spec = structuredClone(chosen?.spec ?? neutralSpec('single'));
    change(spec);
    return spec;
  }
  /** Null: statistics are needed. */
  function drawnNow(before: LayerStyle | null, spec: StyleSpec, facts: LayerFacts) {
    const draw = (from: StyleSpec, read: Statistics) => resolve(from, read, facts, theme());
    if (spec.type === 'single') return { renderer: draw(spec, { kind: 'none' }), statistics: undefined };
    if (!before?.spec || !sameNeeds(before.spec, spec)) return null;
    const statistics = known.get(nameOf(before));
    if (statistics) return { renderer: draw(spec, statistics), statistics };
    // Not all that the statistics said: not kept as such.
    const back = readBack(before, spec);
    return back && { renderer: draw(...back), statistics };
  }
  function choose(
    block: string,
    key: string,
    spec: StyleSpec,
    renderer: Renderer,
    from: Statistics | undefined,
  ): void {
    const style = { from: null, spec, renderer, edited: false };
    if (from) known.set(nameOf(style), from);
    styles.set(block, key, style, 'choice');
  }

  async function compute(block: string, key: string, spec: StyleSpec, signal: AbortSignal): Promise<boolean> {
    const id = idOf(block, key);
    const before = styles.get(block, key);
    const stop = new AbortController();
    const all = AbortSignal.any([signal, stop.signal]);
    const isMine = () => computing.get(id)?.stop === stop;
    const forget = () => isMine() && wait(id, null);
    wait(id, { spec, isLong: false, stop });
    const long = setTimeout(() => isMine() && wait(id, { spec, isLong: true, stop }), LONG);
    const stopListening = styles.onUndo(() => stop.abort());
    all.addEventListener('abort', forget, { once: true });
    try {
      const statistics = await askOfPage(block, all, async (note) => {
        await live.activate(block);
        all.throwIfAborted();
        needLive(block);
        // Only taken in its turn: a server that does not answer must not hold the other maps.
        const map = await live.withMap(block, async (map, version) => {
          note(version);
          return map;
        });
        return ask(map, { key, mayRead }, needsOf(spec), all);
      });
      if (!statistics || !same(styles.get(block, key), before)) return false;
      const renderer = resolve(spec, statistics, factsOf(block, key), theme());
      choose(block, key, spec, renderer, statistics);
      return true;
    } catch (error) {
      if (all.aborted) return false;
      // Closed or lost meanwhile: the question then fails for a reason that is not its own.
      needLive(block);
      throw error;
    } finally {
      clearTimeout(long);
      stopListening();
      forget();
    }
  }

  return {
    /**
     * `change`: of what the person sees chosen, even if it is not drawn yet. False: given up, by `signal`, an undo or
     * another choice. Fails with a code of `MapProblem` or a `StyleRefusal`, and the style stays: `whyNotStyled`.
     */
    async restyle(block: string, key: string, change: Change, signal: AbortSignal): Promise<boolean> {
      if (signal.aborted) return false;
      const facts = factsOf(block, key);
      const spec = specOf(block, key, change);
      const before = styles.get(block, key);
      const isSame = same(spec, before?.spec);
      const drawn = isSame ? null : drawnNow(before, spec, facts);
      computing.get(idOf(block, key))?.stop.abort();
      if (isSame) return true;
      if (!drawn) return compute(block, key, spec, signal);
      calm.hold(NEXT);
      choose(block, key, spec, drawn.renderer, drawn.statistics);
      return true;
    },
    /** The drawing of a change that is still held, and changes nothing. Null: it needs statistics. */
    preview: (block: string, key: string, change: Change): Renderer | null =>
      drawnNow(styles.get(block, key), specOf(block, key, change), factsOf(block, key))?.renderer ?? null,
    /**
     * Asks again for the statistics of a style that follows the data, at the opening and at each refresh. False:
     * nothing had to change. The person never waits for it, and what they choose meanwhile is kept.
     * `erase`: the person was told that it draws again the symbols changed by hand. Without it, they are left alone.
     */
    async refresh(block: string, key: string, signal: AbortSignal, erase = false): Promise<boolean> {
      const first = styles.get(block, key);
      const asked = first?.spec;
      if (asked?.breaks !== 'recompute' || asked.type === 'single') return false;
      if (first?.edited && !erase) return false;
      factsOf(block, key);
      // At once: several layers refreshed together are then forgotten before the first of them is asked.
      forgetStatistics();
      try {
        // ponytail: it holds the other maps meanwhile. To lend a map without its turn if that is felt.
        const statistics = await askOfPage(block, signal, (note) =>
          live.withMap(block, (map, version) => {
            note(version);
            const all = AbortSignal.any([signal, AbortSignal.timeout(LONGEST_REFRESH)]);
            return ask(map, { key, mayRead }, needsOf(asked), all);
          }),
        );
        if (!statistics) return false;
        const now = styles.get(block, key);
        // A choice that waits brings its own.
        if (computing.has(idOf(block, key)) || now?.spec?.breaks !== 'recompute') return false;
        if (!same(needsOf(now.spec), needsOf(asked))) return false;
        // Changed by hand meanwhile: nobody was told that it would be lost.
        if (now.edited && !erase) return false;
        const style = {
          ...now,
          edited: false,
          renderer: resolve(now.spec, statistics, factsOf(block, key), theme()),
        };
        known.set(nameOf(style), statistics);
        if (same(style.renderer, now.renderer)) return false;
        styles.set(block, key, style, 'refresh');
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        throw (error as Partial<Error> | null)?.name === 'TimeoutError' ? failure('too-heavy') : error;
      }
    },
    /** The same object until it changes. */
    waitingOf: (block: string, key: string): Waiting | null => computing.get(idOf(block, key)) ?? null,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Restyle = ReturnType<typeof createRestyle>;
