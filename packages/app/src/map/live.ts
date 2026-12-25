import type { LayerFacts, MapExtent } from '@mapstudio/core';
import { convert } from '@mapstudio/core';
import type { MapState, OpenMap, openMap } from '@mapstudio/map';
import { type MapProblem, mapTexts } from '../texts/map.ts';
import type { Calm } from './calm.ts';

/** What a map shows, and the height of its frame on paper: with another one, it is another picture. */
export type Place = MapState & { heightMm: number };
/** Where a block draws its map: at the size of the screen, and at the size of the paper for a picture. Sized here. */
export type Places = { live: HTMLElement; picture: HTMLElement };
export type Lack = { title: string; problem: NonNullable<LayerFacts['problem']> };
/** What the frame of a block shows. Another object at each change. */
export type Shown = {
  /** An address, in the memory of the page only: it shows data. */
  picture: string | null;
  isLive: boolean;
  /** Why there is no map, or why it is not up to date. */
  problem: MapProblem | null;
  /** The layers that are not there, or not whole. */
  lacks: readonly Lack[];
  lacksBackground: boolean;
};
type Entry = {
  id: string;
  places: Places;
  wanted: Place;
  /** Of the page on the screen. */
  zoom: number;
  shown: Shown;
  /** Of what is in the picture, then in the live map, then of what failed. */
  pictured: string | null;
  drawn: string | null;
  failed: string | null;
  map: OpenMap | null;
};
type Job = () => Promise<void>;

/** ADR-71: with more of them, a gesture is no longer smooth. */
const MOST = 2;
const NOTHING: Shown = { picture: null, isLive: false, problem: null, lacks: [], lacksBackground: false };
const keyOf = ({ wanted }: Entry) => JSON.stringify(wanted);
// A picture is the same at any zoom of the page.
const liveKeyOf = (entry: Entry) => `${entry.zoom} ${keyOf(entry)}`;
const codeOf = (error: unknown): MapProblem => {
  const { code } = (error ?? {}) as { code?: string };
  return code && Object.hasOwn(mapTexts.problems, code) ? (code as MapProblem) : 'unreachable';
};

/** As many pixels as on the screen: a map is not a drawing, which stays sharp once scaled. */
function fit({ style }: HTMLElement, { widthMm, heightMm }: Place, zoom: number): void {
  const [width, height] = [widthMm, heightMm].map((side) => `${convert(side, 'mm', 'px') * zoom}px`);
  Object.assign(style, { width, height, transform: `scale(${1 / zoom})` });
}

export type Live = ReturnType<typeof createLive>;
/**
 * The maps of a page: at most two are live, those that the person chose last, and the others are pictures. One thing is
 * done at a time, and only when the person has finished what they are doing.
 */
export function createLive({ maps, calm }: { maps: { openMap: typeof openMap }; calm: Calm }) {
  const closed = new AbortController();
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const borrowers: Job[] = [];
  // The last one chosen is the last one.
  let active: string[] = [];
  let mover: { id: string } | null = null;
  // Of the last one that asked to be moved.
  let turn = 0;
  let photographing: AbortController | null = null;
  let running: Promise<void> | null = null;

  let all: ReadonlyMap<string, Shown> = new Map();
  const notify = () => {
    all = new Map([...entries].map(([id, { shown }]) => [id, shown]));
    for (const listener of listeners) listener();
  };
  const say = (entry: Entry, changes: Partial<Shown>) => {
    entry.shown = { ...entry.shown, ...changes };
    notify();
  };
  const isThere = (entry: Entry) => entries.get(entry.id) === entry;
  const forget = ({ shown }: Entry) => shown.picture && URL.revokeObjectURL(shown.picture);
  const lacksOf = (map: OpenMap) => ({
    lacks: map.layers().flatMap(({ title, problem }) => (problem ? [{ title, problem }] : [])),
    lacksBackground: !map.hasBackground(),
  });
  const fail = (entry: Entry, error: unknown, key: string) => {
    entry.failed = key;
    say(entry, { problem: codeOf(error) });
  };
  function stopMoving(): void {
    turn++;
    if (!mover) return;
    entries.get(mover.id)?.map?.movable(null);
    mover = null;
    notify();
  }
  function shut(entry: Entry): void {
    if (mover?.id === entry.id) stopMoving();
    entry.map?.close();
    entry.map = null;
    entry.drawn = null;
  }

  async function photograph(entry: Entry, map: OpenMap, key: string): Promise<void> {
    const picture = URL.createObjectURL(await map.picture());
    if (!isThere(entry)) return URL.revokeObjectURL(picture);
    forget(entry);
    entry.pictured = key;
    entry.failed = null;
    say(entry, { ...lacksOf(map), picture, problem: null });
  }
  /** Opens a map for this work only. */
  async function borrow<T>(entry: Entry, signal: AbortSignal, use: (map: OpenMap) => Promise<T>): Promise<T> {
    fit(entry.places.picture, entry.wanted, 1);
    const map = await maps.openMap(entry.places.picture, entry.wanted, signal);
    try {
      signal.throwIfAborted();
      return await use(map);
    } finally {
      map.close();
    }
  }

  const takePicture = (entry: Entry) => async () => {
    const key = keyOf(entry);
    const stop = new AbortController();
    photographing = stop;
    const signal = AbortSignal.any([stop.signal, closed.signal]);
    try {
      await borrow(entry, signal, (map) => photograph(entry, map, key));
    } catch (error) {
      if (!signal.aborted) fail(entry, error, key);
    } finally {
      photographing = null;
    }
  };
  const retire = (entry: Entry) => async () => {
    const key = keyOf(entry);
    // Without a picture of its own, it is opened again for one.
    if (entry.map && entry.pictured !== key && entry.drawn === liveKeyOf(entry))
      await photograph(entry, entry.map, key).catch(() => {});
    shut(entry);
    say(entry, { isLive: false });
  };
  const draw = (entry: Entry) => async () => {
    const key = keyOf(entry);
    const drawn = liveKeyOf(entry);
    const before = entry.map;
    fit(entry.places.live, entry.wanted, entry.zoom);
    try {
      if (before) await before.update(entry.wanted, closed.signal);
      else {
        const map = await maps.openMap(entry.places.live, entry.wanted, closed.signal);
        if (closed.signal.aborted || !isThere(entry)) return map.close();
        entry.map = map;
      }
      // Shut meanwhile, to be opened again.
      if (!entry.map) return;
      Object.assign(entry, { drawn, failed: null });
      say(entry, { ...lacksOf(entry.map), isLive: true, problem: null });
    } catch (error) {
      if (!closed.signal.aborted && isThere(entry) && entry.map === before) fail(entry, error, key);
    }
  };
  function nextJob(): Job | null {
    const known = [...entries.values()];
    const old = known.find(({ id, map }) => map && !active.includes(id));
    if (old) return retire(old);
    const chosen = known
      .filter(({ id }) => active.includes(id))
      .find((entry) => entry.failed !== keyOf(entry) && entry.drawn !== liveKeyOf(entry));
    if (chosen) return draw(chosen);
    const [borrower] = borrowers;
    if (borrower)
      return () => {
        borrowers.shift();
        return borrower();
      };
    const next = known.find(
      (entry) => !active.includes(entry.id) && ![entry.failed, entry.pictured].includes(keyOf(entry)),
    );
    return next ? takePicture(next) : null;
  }
  async function work(): Promise<void> {
    // Never over before `running` is set.
    await null;
    try {
      while (nextJob()) {
        await calm.whenCalm(closed.signal);
        // What is wanted may have changed meanwhile.
        await nextJob()?.();
      }
    } catch (error) {
      if (!closed.signal.aborted) throw error;
    } finally {
      running = null;
    }
  }
  /** Resolves once nothing is left to do. */
  const run = (): Promise<void> => {
    if (closed.signal.aborted) return Promise.resolve();
    running ??= work();
    return running;
  };

  function show(id: string, places: Places, wanted: Place, zoom: number): void;
  function show(id: string, places: null): void;
  function show(id: string, places: Places | null, wanted?: Place, zoom = 1): void {
    const entry = entries.get(id);
    if (!places || !wanted) {
      if (!entry) return;
      entries.delete(id);
      active = active.filter((other) => other !== id);
      shut(entry);
      forget(entry);
      notify();
      return;
    }
    if (entry) Object.assign(entry, { places, wanted, zoom });
    else
      entries.set(id, {
        ...{ id, places, wanted, zoom, shown: NOTHING },
        ...{ pictured: null, drawn: null, failed: null, map: null },
      });
    void run();
  }
  async function activate(id: string): Promise<void> {
    if (mover?.id !== id) stopMoving();
    active = [...active.filter((other) => other !== id), id].slice(-MOST);
    // It begins again later: a server that does not answer must not hold the map that the person wants.
    photographing?.abort();
    await run();
  }

  return {
    /** Of a block, at each change of it. `places` null: it is gone. */
    show,
    /** Makes a map live, or keeps it so. */
    activate,
    shownOf: (id: string): Shown => entries.get(id)?.shown ?? NOTHING,
    /** By block. The same one until something changes. */
    all: () => all,
    pictureOf: (id: string): string | null => entries.get(id)?.shown.picture ?? null,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The map that the person moves. */
    moving: () => mover?.id ?? null,
    /**
     * Lets the person move a map, until another one is chosen. False: it could not be opened. `onMove`: once for each
     * gesture. False: refused, the map goes back.
     */
    async move(id: string | null, onMove: (extent: MapExtent) => boolean = () => false): Promise<boolean> {
      stopMoving();
      if (id === null) return false;
      const drawn = activate(id);
      const mine = turn;
      await drawn;
      const map = entries.get(id)?.map;
      if (!map || turn !== mine) return false;
      mover = { id };
      notify();
      map.movable(({ x, y, wkid, scale }) => {
        const entry = entries.get(id);
        if (!entry) return;
        const { wanted } = entry;
        const extent = { x, y, wkid, scale };
        // Before the page asks for it: the map is there already.
        entry.wanted = { ...wanted, extent };
        entry.drawn = liveKeyOf(entry);
        if (onMove(extent)) return;
        entry.wanted = wanted;
        void run();
      });
      return true;
    },
    /** Opens again from nothing: an update does not ask again for what failed. The picture stays until then. */
    async reopen(id: string): Promise<void> {
      const entry = entries.get(id);
      if (!entry) return;
      shut(entry);
      Object.assign(entry, { failed: null, pictured: null });
      say(entry, { isLive: false, problem: null, lacks: [], lacksBackground: false });
      await run();
    },
    /** All that failed, or lack something: the session is back. */
    async reopenFailed(): Promise<void> {
      for (const { id, shown } of [...entries.values()])
        if (shown.problem || shown.lacks.length > 0 || shown.lacksBackground) void this.reopen(id);
      await run();
    },
    /** Something failed since a map was drawn. */
    refresh(): void {
      for (const entry of entries.values()) if (entry.map) say(entry, lacksOf(entry.map));
    },
    /** The live map of a block, or one opened for this work only, at its turn. */
    withMap<T>(id: string, use: (map: OpenMap) => Promise<T>): Promise<T> {
      const { promise, resolve, reject } = Promise.withResolvers<T>();
      const work = async () => {
        const entry = entries.get(id);
        if (!entry) return reject(new Error('No such map'));
        await (entry.map ? use(entry.map) : borrow(entry, closed.signal, use)).then(resolve, reject);
      };
      borrowers.push(work);
      void run();
      return promise;
    },
    close(): void {
      stopMoving();
      closed.abort();
      for (const entry of entries.values()) {
        shut(entry);
        forget(entry);
      }
      entries.clear();
      listeners.clear();
    },
  };
}
