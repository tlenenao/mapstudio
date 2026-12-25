import {
  type BlockOf,
  type ComputedDocument,
  type ExportOutput,
  MAX_EXPORT_BYTES,
  pageOf,
  type Rect,
} from '@mapstudio/core';
import type { OpenMap, printMap } from '@mapstudio/map';
import { nameOf } from '../editor/announce.ts';
import { fileOf } from '../export/preflight.ts';
import { type BlockProblem, type Composition, decorIdOf, followed } from '../page/compose.ts';
import { layersOf } from '../page/layers.ts';
import { mapTexts } from '../texts/map.ts';
import { printTexts } from '../texts/print.ts';
import { type CheckSettings, mapProblems, pageProblems } from './checks.ts';
import { placeOf } from './LiveMap.tsx';
import { codeOf, type Live, toldBy } from './live.ts';

// A preview is only seen on a screen.
const DPI = { pdf: 300, svg: 300, png: 96 };
// Of the cache. ponytail: ten minutes for all, even for a layer that says when its data changed.
const MOST = 8;
const HEAVIEST = 60 * 1024 * 1024;
const LASTS = 10 * 60_000;
// One lock is one print, for all the tabs of the person.
const PLACES = ['mapstudio-print-1', 'mapstudio-print-2'];

type Failed = Pick<BlockProblem, 'block' | 'detail'>;
/** `late`: the page has changed, or a map is not there yet. To compose again, then to ask again. */
export type Printed = { document: ComputedDocument } | { failed: Failed } | { late: true };
type Outcome = { bytes: Uint8Array } | Exclude<Printed, { document: unknown }>;
const LATE = { late: true } as const;

type Files = ReadonlyMap<string, ComputedDocument['files'][number]>;
const mapsOf = ({ definition }: Composition) =>
  pageOf(definition).blocks.filter(({ type }) => type === 'map');
/** The document with these files, by block, in place of the frames of the maps. */
function withFiles({ document }: Composition, files: Files): ComputedDocument {
  const { background } = document.theme.colors;
  const pages = document.pages.map((page) => ({
    ...page,
    blocks: page.blocks.map((block) => {
      const file = files.get(block.id);
      if (!file) return block;
      const use = file.type === 'application/pdf' ? 'pdf' : 'svg';
      const names = { pdf: null, svg: null, [use]: file.id };
      return { ...block, content: { kind: 'map' as const, files: names, background } };
    }),
  }));
  return { ...document, pages, files: [...files.values()] };
}
/** What lies over a map and under a later one: the file could not show it. */
function overlaps(composition: Composition): BlockProblem[] {
  const maps = mapsOf(composition);
  // As they will be.
  const type = 'application/pdf' as const;
  const files = new Map(maps.map(({ id }) => [id, { id, type, base64: '' }]));
  const [page] = withFiles(composition, files).pages;
  // What is around a map is laid over all of them, beside an inset: nothing is lost.
  const around = maps.map(({ id }) => decorIdOf(id));
  const found = page ? layersOf(page).conflicts.filter((id) => !around.includes(id)) : [];
  return found.map((block) => ({ block, kind: 'map-overlap', detail: '' }));
}

/** Runs this in the first of the places that is free. */
function inTurn<T>(locks: Pick<LockManager, 'request'>, signal: AbortSignal, work: () => Promise<T>) {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const others = new AbortController();
  let begun = false;
  for (const place of PLACES)
    locks
      .request(place, { signal: AbortSignal.any([signal, others.signal]) }, async () => {
        if (begun) return;
        begun = true;
        others.abort();
        await work().then(resolve, reject);
      })
      .catch((error) => begun || reject(error));
  return promise;
}

export type Prints = ReturnType<typeof createPrints>;
/** The files of the maps of a page, for its export. Kept in memory, until the page is closed. */
export function createPrints({
  live,
  settings,
  service,
  printMap: print,
  now,
  locks,
}: {
  live: Pick<Live, 'withMap' | 'dataOf' | 'wantedOf' | 'seen' | 'shownOf' | 'settle' | 'reopen'>;
  settings: CheckSettings;
  /** The address of a print service that may receive a token. Null: there is none. */
  service: (signal: AbortSignal) => Promise<string | null>;
  printMap: typeof printMap;
  now: () => number;
  locks: Pick<LockManager, 'request'>;
}) {
  // The last one used is the last one.
  const kept = new Map<string, { bytes: Uint8Array; at: number }>();
  const recall = (key: string): Uint8Array | null => {
    const found = kept.get(key);
    kept.delete(key);
    if (!found || now() - found.at > LASTS) return null;
    kept.set(key, found);
    return found.bytes;
  };
  const keep = (key: string, bytes: Uint8Array) => {
    kept.set(key, { bytes, at: now() });
    const weight = () => [...kept.values()].reduce((sum, one) => sum + one.bytes.length, 0);
    for (const old of kept.keys()) if (kept.size > MOST || weight() > HEAVIEST) kept.delete(old);
  };

  /** The state that the page shows for a map. Undefined: the map is still to be drawn, or the page to be composed. */
  function stateOf({ definition, extents, wheres, maps }: Composition, id: string, rect: Rect) {
    const { blocks } = pageOf(definition);
    const block = blocks.find((one): one is BlockOf<'map'> => one.id === id && one.type === 'map');
    const seen = maps?.get(id);
    if (!block || !seen || live.seen().get(id) !== seen) return;
    const own = followed(block, blocks);
    const extent = extents.get(id);
    if (own.extent === 'auto' && extent === undefined) return;
    const place = placeOf(own, extent ?? null, rect, wheres.get(id) ?? {});
    const isWanted = () => JSON.stringify(live.wantedOf(id)) === JSON.stringify(place);
    return isWanted() ? { block, seen, place, isWanted } : undefined;
  }

  async function printOne(
    composition: Composition,
    { id, rect, format }: { id: string; rect: Rect; format: keyof typeof DPI },
    signal: AbortSignal,
  ): Promise<Outcome> {
    const failed = (detail: string): Outcome => ({ failed: { block: id, detail } });
    const { problem, lacksBackground } = live.shownOf(id);
    if (problem) return failed(mapTexts.problems[problem]);
    if (lacksBackground) return failed(mapTexts.background);
    const state = stateOf(composition, id, rect);
    const version = live.dataOf(id)?.version;
    if (!state || version === undefined) return LATE;
    const { block, seen, place, isWanted } = state;
    // The version changes with the web map, its filters, and each time that the map is opened again.
    const key = JSON.stringify([id, version, format, place]);
    const old = recall(key);
    if (old) return { bytes: old };
    const use = async (url: string, map: OpenMap, drawn: number): Promise<Outcome> => {
      signal.throwIfAborted();
      live.settle();
      if (drawn !== version || !isWanted()) return LATE;
      const told = toldBy(map);
      const [refusal] = mapProblems(block, told, settings).filter(({ kind }) => kind === 'map-print');
      if (refusal) return failed(refusal.detail);
      if (!map.hasBackground()) return failed(mapTexts.background);
      const same = ({ layers, background }: typeof told) => JSON.stringify([layers, background]);
      if (same(told) !== same(seen)) {
        // The page still shows the one before.
        void live.reopen(id);
        return failed(printTexts.changed);
      }
      const { widthMm, heightMm } = place;
      const bytes = await print(map, { widthMm, heightMm, dpi: DPI[format], format, url }, signal);
      keep(key, bytes);
      return { bytes };
    };
    try {
      const url = await service(signal);
      if (url === null) return failed(printTexts.noService);
      return await live.withMap(id, (map, drawn) => inTurn(locks, signal, () => use(url, map, drawn)));
    } catch (error) {
      signal.throwIfAborted();
      // Its block has just gone.
      if (!live.dataOf(id)) return LATE;
      const { layer = null } = (error ?? {}) as { layer?: string | null };
      const title = seen.layers.find(({ facts }) => facts.key === layer)?.facts.title ?? null;
      return failed(printTexts.failed(mapTexts.problems[codeOf(error)], title));
    }
  }

  return {
    /** What stops the print of the maps, and what to know of it. */
    problemsOf: (composition: Composition) => [
      ...pageProblems(composition, settings),
      ...overlaps(composition),
    ],
    /** One map as the print service draws it, for the screen. Rejects only once cancelled. `kept`: while it is open. */
    async preview(composition: Composition, id: string, signal: AbortSignal, kept: KeptPrints): Promise<Outcome> {
      const block = composition.document.pages[0]?.blocks.find((one) => one.id === id);
      return block ? printOne(composition, { id, rect: block.rect, format: 'png' }, signal, kept) : LATE;
    },
    /** The same document, with the file of each map. Rejects only once cancelled. `onStep`: from the first map, 1. */
    async print(
      composition: Composition,
      output: ExportOutput,
      onStep: (at: number, of: number) => void,
      signal: AbortSignal,
    ): Promise<Printed> {
      const { definition, document } = composition;
      const format = fileOf(output);
      const type = format === 'pdf' ? 'application/pdf' : 'image/svg+xml';
      const ids = new Set(mapsOf(composition).map(({ id }) => id));
      const maps = document.pages.flatMap(({ blocks }) => blocks.filter(({ id }) => ids.has(id)));
      const files = new Map<string, ComputedDocument['files'][number]>();
      for (const [i, { id, rect }] of maps.entries()) {
        onStep(i + 1, maps.length);
        const outcome = await printOne(composition, { id, rect, format }, signal);
        signal.throwIfAborted();
        if (!('bytes' in outcome)) return outcome;
        // Not the name of the block: it may already be as long as a name can be.
        files.set(id, { id: `map-${i + 1}`, type, base64: outcome.bytes.toBase64() });
      }
      const whole = withFiles(composition, files);
      const total = JSON.stringify(whole).length;
      if (total <= MAX_EXPORT_BYTES) return { document: whole };
      const heaviest = [...files].toSorted(([, a], [, b]) => b.base64.length - a.base64.length);
      const names = heaviest.slice(0, 2).map(([id, { base64 }]) => {
        const block = pageOf(definition).blocks.find((one) => one.id === id);
        return printTexts.weight(block ? nameOf(block) : '', base64.length);
      });
      const detail = printTexts.tooHeavy(total, names.join(', '));
      return { failed: { block: heaviest[0]?.[0] ?? '', detail } };
    },
  };
}
