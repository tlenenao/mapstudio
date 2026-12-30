import type { LayerFacts, MapExtent } from '@mapstudio/core';
import { convert, fittingScale } from '@mapstudio/core';
import type { MapState, OpenMap, openMap } from '@mapstudio/map';
import type { SeenMap } from '../page/maps.ts';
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
  /** What it says of itself, since it was first open. The same one until something changes. */
  seen: SeenMap | null;
  /** To be said again: the map is opened again, or the pictures of its legend are still to come. */
  isStale: boolean;
  /** Where it said it. */
  spot: string;
  /** With which layers, on which background. */
  look: string;
  /** Of what is in the picture, then in the live map, then of what failed. */
  pictured: string | null;
  drawn: string | null;
  failed: string | null;
  map: OpenMap | null;
  /** Another number at each change of the web map, of the filters, or of the data: never one that was used before. */
  version: number;
  /** That of the live map. */
  drawnVersion: number;
};
type Job = () => Promise<void>;

/** ADR-71: with more of them, a gesture is no longer smooth. */
const MOST = 2;
/** For the page to be composed with what a map says. Later than that, the map is only photographed twice. */
const composing = () => new Promise<void>((resolve) => setTimeout(resolve, 100));
const NOTHING: Shown = { picture: null, isLive: false, problem: null, lacks: [], lacksBackground: false };
/** What a map says of itself now. */
export const toldBy = (map: OpenMap): SeenMap => ({
  layers: map.layers().map((facts) => ({ facts, original: map.original(facts.key) })),
  ...{ background: map.background(), print: map.printFacts() },
  attributions: [...new Set(map.attributions())],
  ...{ home: map.home(), written: map.written() },
});
const keyOf = ({ wanted }: Entry) => JSON.stringify(wanted);
/** Where, and of which data. With only another style, or another background, the picture stays until the next one. */
const spotOf = ({ layers, basemap, ...place }: Place) => JSON.stringify(place);
// A picture is the same at any zoom of the page.
// A filter put back is drawn again: the live map then always gets the last version.
const liveKeyOf = (entry: Entry) => `${entry.zoom} ${entry.version} ${keyOf(entry)}`;
export const codeOf = (error: unknown): MapProblem => {
  const { code } = (error ?? {}) as { code?: string };
  return code && Object.hasOwn(mapTexts.problems, code) ? (code as MapProblem) : 'unreachable';
};

const lookOf = ({ layers, basemap }: Place) => JSON.stringify([layers, basemap]);
/** What is `seen` is not of what is wanted now. */
const isLate = ({ isStale, look, wanted }: Entry) => isStale || look !== lookOf(wanted);

/** As many pixels as on the screen: a map is not a drawing, which stays sharp once scaled. */
function fit({ style }: HTMLElement, { widthMm, heightMm }: Place, zoom: number): void {
  const [width, height] = [widthMm, heightMm].map((side) => `${convert(side, 'mm', 'px') * zoom}px`);
  Object.assign(style, { width, height, transform: `scale(${1 / zoom})` });
}

export type Live = ReturnType<typeof createLive>;
/**
 * The maps of a page: at most two are live, those that the person chose last, and the others are pictures. One that is
 * opened for its picture counts too: it takes the place of the older of the two. One thing is done at a time, and only
 * when the person has finished what they are doing.
 */
export function createLive({
  maps,
  calm,
  composed = composing,
}: {
  maps: { openMap: typeof openMap };
  calm: Calm;
  composed?: () => Promise<void>;
}) {
  const closed = new AbortController();
  const entries = new Map<string, Entry>();
  // What was said by the maps of the page that was left: it is composed without them, and they come back.
  const left = new Map<string, Pick<Entry, 'seen' | 'spot'> & { webmap: string | null }>();
  const listeners = new Set<() => void>();
  const borrowers: { id: string; work: Job }[] = [];
  // The last one chosen is the last one.
  let active: string[] = [];
  let mover: { id: string } | null = null;
  // Of the last one that asked to be moved.
  let turn = 0;
  let versions = 0;
  // What is being done, and what gives it up.
  let doing: { entry: Entry; isDrawing: boolean; stop: AbortController } | null = null;
  // Resolved after each thing done.
  let step = Promise.withResolvers<void>();
  let running: Promise<void> | null = null;

  let all: ReadonlyMap<string, Shown> = new Map();
  let seen: ReadonlyMap<string, SeenMap> = new Map();
  const notify = () => {
    all = new Map([...entries].map(([id, { shown }]) => [id, shown]));
    const now = new Map(
      [...left, ...entries].flatMap(([id, { seen }]) => (seen ? [[id, seen] as const] : [])),
    );
    if (now.size !== seen.size || [...now].some(([id, one]) => seen.get(id) !== one)) seen = now;
    for (const listener of listeners) listener();
  };
  const say = (entry: Entry, changes: Partial<Shown>) => {
    entry.shown = { ...entry.shown, ...changes };
    notify();
  };
  /** Nothing is left to do for it, or it is no longer chosen. */
  const isSettled = (id: string) => {
    const entry = entries.get(id);
    if (!entry || !active.includes(id)) return true;
    return entry.failed === keyOf(entry) || (!!entry.map && entry.drawn === liveKeyOf(entry));
  };
  const isThere = (entry: Entry) => entries.get(entry.id) === entry;
  const forget = ({ shown }: Entry) => shown.picture && URL.revokeObjectURL(shown.picture);
  const lacksOf = (map: OpenMap) => ({
    lacks: map.layers().flatMap(({ title, problem }) => (problem ? [{ title, problem }] : [])),
    lacksBackground: !map.hasBackground(),
  });
  /** True: it says something new. Told with the next change of what is shown. */
  function look(entry: Entry, map: OpenMap, asked: string): boolean {
    Object.assign(entry, { isStale: false, look: asked });
    const { extent } = entry.wanted;
    const spot = JSON.stringify([extent?.x, extent?.y]);
    // A credit takes room from the map, whose scale then changes, and with it perhaps the layers to credit. Around the
    // same place, one that was needed stays, or the two would change each other without end.
    const before = entry.spot === spot ? (entry.seen?.attributions ?? []) : [];
    entry.spot = spot;
    const told = toldBy(map);
    const now = { ...told, attributions: [...new Set([...before, ...told.attributions])] };
    if (JSON.stringify(now) === JSON.stringify(entry.seen)) return false;
    entry.seen = now;
    return true;
  }
  /** The page is already drawn for another place, or for other data: under it, this picture would lie. */
  function drop(entry: Entry): void {
    if (!entry.shown.picture) return;
    forget(entry);
    entry.pictured = null;
    say(entry, { picture: null });
  }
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
    if (!isThere(entry) || keyOf(entry) !== key) return URL.revokeObjectURL(picture);
    forget(entry);
    entry.pictured = key;
    entry.failed = null;
    say(entry, { ...lacksOf(map), picture, problem: null });
  }
  /** Does this for a map, until something more urgent gives it up: it begins again later. */
  async function during(
    entry: Entry,
    isDrawing: boolean,
    work: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    const stop = new AbortController();
    doing = { entry, isDrawing, stop };
    try {
      await work(AbortSignal.any([stop.signal, closed.signal]));
    } finally {
      doing = null;
    }
  }
  /** Opens a map for this work only. */
  async function borrow<T>(
    place: HTMLElement,
    wanted: Place,
    signal: AbortSignal,
    use: (map: OpenMap) => Promise<T>,
  ): Promise<T> {
    fit(place, wanted, 1);
    const map = await maps.openMap(place, wanted, signal);
    // What waits for it then ends.
    signal.addEventListener('abort', map.close, { once: true });
    try {
      signal.throwIfAborted();
      return await use(map);
    } finally {
      signal.removeEventListener('abort', map.close);
      map.close();
    }
  }

  const takePicture = (entry: Entry) => () =>
    during(entry, false, async (signal) => {
      let [key, asked] = [keyOf(entry), lookOf(entry.wanted)];
      try {
        await borrow(entry.places.picture, entry.wanted, signal, async (map) => {
          for (;;) {
            await map.symbols();
            signal.throwIfAborted();
            if (look(entry, map, asked)) {
              // The page makes room for the legend: the map is drawn at that size before its picture is taken.
              notify();
              await composed();
              signal.throwIfAborted();
            }
            if (keyOf(entry) === key) break;
            [key, asked] = [keyOf(entry), lookOf(entry.wanted)];
            fit(entry.places.picture, entry.wanted, 1);
            await map.update(entry.wanted, signal);
          }
          await photograph(entry, map, key);
        });
      } catch (error) {
        if (!signal.aborted) fail(entry, error, key);
      }
    });
  const retire = (entry: Entry) => () =>
    during(entry, false, async (signal) => {
      const key = keyOf(entry);
      signal.addEventListener('abort', () => shut(entry), { once: true });
      // Without a picture of its own, it is opened again for one.
      if (entry.map && entry.pictured !== key && entry.drawn === liveKeyOf(entry)) {
        await photograph(entry, entry.map, key).catch(() => {});
        // Smaller than on paper: only until a whole one is taken.
        if (entry.zoom < 1) entry.pictured = null;
      }
      shut(entry);
      say(entry, { isLive: false });
    });
  const draw = (entry: Entry) => () =>
    during(entry, true, async (signal) => {
      const key = keyOf(entry);
      const [drawn, asked] = [liveKeyOf(entry), lookOf(entry.wanted)];
      const drawnVersion = entry.version;
      const before = entry.map;
      fit(entry.places.live, entry.wanted, entry.zoom);
      try {
        if (before) await before.update(entry.wanted, signal);
        else {
          const map = await maps.openMap(entry.places.live, entry.wanted, signal);
          if (signal.aborted || !isThere(entry)) return map.close();
          entry.map = map;
        }
        // Shut meanwhile, to be opened again.
        if (!entry.map) return;
        Object.assign(entry, { drawn, drawnVersion, failed: null });
        const { map } = entry;
        look(entry, map, asked);
        entry.isStale = true;
        void map.symbols().then(() => {
          if (entry.map === map && entry.drawn === drawn && look(entry, map, asked)) notify();
        });
        say(entry, { ...lacksOf(entry.map), isLive: true, problem: null });
      } catch (error) {
        if (signal.aborted || !isThere(entry) || entry.map !== before) return;
        // Perhaps still at the place before.
        shut(entry);
        say(entry, { isLive: false });
        fail(entry, error, key);
      }
    });
  function nextJob(): Job | null {
    const known = [...entries.values()];
    const old = known.find(({ id, map }) => map && !active.includes(id));
    if (old) return retire(old);
    // The last one chosen comes first.
    const chosen = entries.get(active.findLast((id) => !isSettled(id)) ?? '');
    if (chosen) return draw(chosen);
    // Before another one is opened, the older of the two live maps becomes a picture. Never the one that moves.
    const [oldest] = active.length === MOST ? active : [];
    const older = oldest !== undefined && entries.get(oldest);
    const isFull = known.filter(({ map }) => map).length === MOST;
    const withRoom = (job: Job): Job =>
      older && isFull
        ? () => {
            active = active.filter((id) => id !== older.id);
            return retire(older)();
          }
        : job;
    const [borrower] = borrowers;
    if (borrower) {
      const job = () => {
        borrowers.shift();
        return borrower.work();
      };
      return entries.get(borrower.id)?.map ? job : withRoom(job);
    }
    const next = known.find(
      (entry) =>
        !active.includes(entry.id) &&
        entry.failed !== keyOf(entry) &&
        // The picture of before may be there already, when a change is undone.
        (entry.pictured !== keyOf(entry) || isLate(entry)),
    );
    return next ? withRoom(takePicture(next)) : null;
  }
  async function work(): Promise<void> {
    // Never over before `running` is set.
    await null;
    try {
      while (nextJob()) {
        await calm.whenCalm(closed.signal);
        // What is wanted may have changed meanwhile.
        await nextJob()?.();
        step.resolve();
        step = Promise.withResolvers();
      }
    } catch (error) {
      if (!closed.signal.aborted) throw error;
    } finally {
      running = null;
      step.resolve();
      step = Promise.withResolvers();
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
      left.set(id, { seen: entry.seen, spot: entry.spot, webmap: entry.wanted.webmap });
      active = active.filter((other) => other !== id);
      if (doing?.entry === entry) doing.stop.abort();
      shut(entry);
      forget(entry);
      notify();
      return;
    }
    if (entry) {
      // Nobody waits for the web map before.
      const isOther = entry.wanted.webmap !== wanted.webmap;
      if (doing?.entry === entry && isOther) doing.stop.abort();
      const dataOf = ({ webmap, where }: Place) => JSON.stringify([webmap, where]);
      if (dataOf(entry.wanted) !== dataOf(wanted)) entry.version = ++versions;
      const before = spotOf(entry.wanted);
      Object.assign(entry, { places, wanted, zoom });
      if (spotOf(wanted) !== before) drop(entry);
      if (isOther && entry.seen) {
        // What the one before said would lie.
        entry.seen = null;
        notify();
      }
    } else {
      const before = left.get(id);
      const isSame = before?.webmap === wanted.webmap;
      left.delete(id);
      entries.set(id, {
        ...{ id, places, wanted, zoom, shown: NOTHING },
        // Of before it is opened again.
        ...{ seen: isSame ? before.seen : null, spot: isSame ? before.spot : '', isStale: isSame, look: '' },
        ...{ pictured: null, drawn: null, failed: null, map: null },
        ...{ version: ++versions, drawnVersion: 0 },
      });
      // Another web map: what was said would lie.
      if (before?.seen && !isSame) notify();
    }
    void run();
  }
  async function activate(id: string): Promise<void> {
    if (mover?.id !== id) stopMoving();
    active = [...active.filter((other) => other !== id), id].slice(-MOST);
    // A server that does not answer must not hold the map that the person wants.
    if (doing && (doing.entry.id !== id || !doing.isDrawing)) doing.stop.abort();
    void run();
    while (!closed.signal.aborted && !isSettled(id)) await step.promise;
  }

  return {
    /** Of a block, at each change of it. `places` null: it is gone. */
    show,
    /** Makes a map live, or keeps it so. Resolves once it is, or has failed: the other maps may not be ready. */
    activate,
    shownOf: (id: string): Shown => entries.get(id)?.shown ?? NOTHING,
    /**
     * What the page asks for, drawn or not yet. `version` changes with the data. `isStale`: what is `seen` is of before
     * the map was opened again, or was given other layers or another background. Undefined: the block is gone.
     */
    dataOf(
      id: string,
    ): (Pick<Place, 'webmap' | 'widthMm' | 'heightMm'> & { version: number; isStale: boolean }) | undefined {
      const entry = entries.get(id);
      if (!entry) return;
      const { webmap, widthMm, heightMm } = entry.wanted;
      return {
        webmap,
        widthMm,
        heightMm,
        version: entry.version,
        isStale: isLate(entry),
      };
    },
    /** Where a map is by itself, on paper. Null: not known, or its page says where. */
    homeOf(id: string): MapExtent | null {
      const { seen, wanted } = entries.get(id) ?? {};
      // At the origin: it has no layer yet to be framed on.
      if (!seen?.home || !wanted || wanted.extent !== null || (!seen.home.x && !seen.home.y)) return null;
      const { x, y, wkid, scale, ...size } = seen.home;
      const frame = { width: wanted.widthMm, height: wanted.heightMm };
      return { x, y, wkid, scale: scale ?? fittingScale(size, frame, wanted.rotation) };
    },
    /** What the page asks a map to show, drawn or not yet. */
    wantedOf: (id: string): Place | undefined => entries.get(id)?.wanted,
    /** By block. The same one until something changes. */
    all: () => all,
    /** By block, what each map says of itself, once it was open. The same one until something changes. */
    seen: () => seen,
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
        // Before the page asks for it: the map is there already. It may still lack another change of the page.
        const hasAll = entry.drawn === liveKeyOf(entry);
        entry.wanted = { ...wanted, extent };
        if (hasAll) entry.drawn = liveKeyOf(entry);
        if (onMove(extent)) return drop(entry);
        entry.wanted = wanted;
        void run();
      });
      return true;
    },
    /** Opens again from nothing: an update does not ask again for what failed. The picture stays until then. */
    async reopen(id: string): Promise<void> {
      const entry = entries.get(id);
      if (!entry) return;
      // What was under way would hold up the new opening, then give it its own failure.
      if (doing?.entry === entry) doing.stop.abort();
      shut(entry);
      Object.assign(entry, { failed: null, pictured: null, isStale: true, version: ++versions });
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
      for (const entry of entries.values()) {
        if (!entry.map) continue;
        if (entry.map.isLost()) {
          shut(entry);
          say(entry, { isLive: false });
          fail(entry, { code: 'context-lost' }, keyOf(entry));
        } else {
          look(entry, entry.map, entry.look);
          say(entry, lacksOf(entry.map));
        }
      }
    },
    /** A move that still slides ends now, before what comes next. */
    settle(): void {
      if (mover) entries.get(mover.id)?.map?.settle();
    },
    /** The live map of a block, or one opened for this work only, at its turn. `version`: that of its data. */
    withMap<T>(id: string, use: (map: OpenMap, version: number) => Promise<T>): Promise<T> {
      const { promise, resolve, reject } = Promise.withResolvers<T>();
      const work = async () => {
        const entry = entries.get(id);
        if (!entry) return reject(new Error('No such map'));
        const { map, version, drawnVersion } = entry;
        await (map
          ? use(map, drawnVersion)
          : borrow(entry.places.picture, entry.wanted, closed.signal, (opened) => use(opened, version))
        ).then(resolve, reject);
      };
      borrowers.push({ id, work });
      void run();
      return promise;
    },
    /**
     * Another map of a block, in this state, for this work only. It holds up no other map, whatever its time, and nobody
     * can move it.
     */
    async withCopy<T>(
      id: string,
      wanted: Place,
      signal: AbortSignal,
      use: (map: OpenMap) => Promise<T>,
    ): Promise<T> {
      const all = AbortSignal.any([signal, closed.signal]);
      await calm.whenCalm(all);
      const entry = entries.get(id);
      if (!entry) throw new Error('No such map');
      const place = entry.places.picture.cloneNode() as HTMLElement;
      entry.places.picture.after(place);
      try {
        return await borrow(place, wanted, all, use);
      } finally {
        place.remove();
      }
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
