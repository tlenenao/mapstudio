import {
  type AppSettings,
  type BlockOf,
  type ComputedDocument,
  type ExportOutput,
  followed,
  type PrintTemplate,
  type Rect,
  withMapFiles,
} from '@mapstudio/core';
import type { OpenMap, printMap } from '@mapstudio/map';
import { nameOf } from '../editor/announce.ts';
import { fileOf } from '../export/preflight.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { mapsIn, overlaps } from '../page/map-files.ts';
import { type MapProblem, mapTexts } from '../texts/map.ts';
import { printTexts } from '../texts/print.ts';
import { type CheckSettings, mapProblems, pageProblems } from './checks.ts';
import { placeOf } from './LiveMap.tsx';
import { codeOf, type Live, toldBy } from './live.ts';

// A preview is only seen on a screen.
const DPI = { pdf: 300, svg: 300, png: 96 };
// Of the file of one map. An A3 on a background of images weighs 3 to 6 MB.
const HEAVIEST = 8 * 1024 * 1024;
// Of all of them. They take a third more once sent, and leave 2 MB of `MAX_EXPORT_BYTES` for the rest.
const HEAVIEST_TOGETHER = 28 * 1024 * 1024;
// Of the templates of its maps, for free.
const TOLD = 1024 * 1024;
// Of one map, for one export: a page that changes without end would be printed without end.
const TRIES = 2;
// Where the same request may be answered another time. The other ones ask for a change first.
const PASSING: readonly MapProblem[] = [
  ...(['session-lost', 'unreachable', 'context-lost', 'print-failed', 'print-size'] as const),
];
// One lock is one print, for all the tabs of the person.
const PLACES = ['mapstudio-print-1', 'mapstudio-print-2'];

/** `template`: what it was printed from, for the service that judges it. */
type Sheet = { bytes: Uint8Array; template: string };
/** `mayRetry`: the same page may be printed at another try. */
type Failed = Pick<BlockProblem, 'block' | 'detail'> & { mayRetry: boolean };
/** What one export printed, by block, for its next turn. `key` null: not what was asked for. */
export type KeptPrints = Map<string, Sheet & { key: string | null; tries: number }>;
/** `late`: the page has changed, or a map is not there yet. To compose again, then to ask again. */
export type Printed =
  { document: ComputedDocument; prints: PrintTemplate[] } | { failed: Failed } | { late: true };
type Outcome = Sheet | Exclude<Printed, { document: unknown }>;
const LATE = { late: true } as const;
const PAUSE = 100;
/** How long a page waits for its maps: a server that is silent, then the turn of each map. */
const waitOf = (maps: number) => 60_000 + maps * 20_000;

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
/** The files of the maps of the pages, for their export. */
export function createPrints({
  live,
  settings,
  service,
  printMap: print,
  locks,
}: {
  live: Pick<Live, 'withCopy' | 'dataOf' | 'wantedOf' | 'seen' | 'shownOf' | 'settle' | 'reopen'>;
  settings: CheckSettings & Pick<AppSettings, 'projection'>;
  /** The address of a print service that may receive a token. Null: there is none. */
  service: (signal: AbortSignal) => Promise<string | null>;
  printMap: typeof printMap;
  locks: Pick<LockManager, 'request'>;
}) {
  // By block, the preview being printed: composing the page again does not ask for the same one twice.
  const underWay = new Map<
    string,
    { key: string; signal: AbortSignal; stop: AbortController; outcome: Promise<Outcome> }
  >();

  /** The state that the page shows for a map. Undefined: the map is still to be drawn, or the page to be composed. */
  function stateOf({ definition, extents, wheres, maps }: Composition, id: string, rect: Rect) {
    const blocks = definition.pages.flatMap(({ blocks }) => blocks);
    const block = blocks.find((one): one is BlockOf<'map'> => one.id === id && one.type === 'map');
    const seen = maps?.get(id);
    if (!block || !seen || live.seen().get(id) !== seen) return;
    const own = followed(block, blocks);
    const extent = extents.get(id);
    if (own.extent === 'auto' && extent === undefined) return;
    const place = placeOf(own, extent ?? null, rect, wheres.get(id) ?? {}, settings.projection);
    const isWanted = () => JSON.stringify(live.wantedOf(id)) === JSON.stringify(place);
    return isWanted() ? { block, seen, place, isWanted } : undefined;
  }

  async function printOne(
    composition: Composition,
    { id, rect, format }: { id: string; rect: Rect; format: keyof typeof DPI },
    asker: AbortSignal,
    kept: KeptPrints,
  ): Promise<Outcome> {
    const failed = (detail: string, mayRetry = false): Outcome => ({
      failed: { block: id, detail, mayRetry },
    });
    const { problem, lacksBackground } = live.shownOf(id);
    if (problem) return failed(mapTexts.problems[problem]);
    if (lacksBackground) return failed(mapTexts.background);
    // A move that still slides ends now: the page then asks for that place.
    live.settle();
    const state = stateOf(composition, id, rect);
    const { version, isStale = true } = live.dataOf(id) ?? {};
    if (!state || isStale) return LATE;
    const { block, seen, place } = state;
    // The version changes with the web map, its filters, and each time that the map is opened again.
    const isCurrent = () => state.isWanted() && live.dataOf(id)?.version === version;
    const key = JSON.stringify([version, format, place]);
    const refusalOf = (map: Parameters<typeof mapProblems>[1]) =>
      mapProblems(block, map, settings).find(({ kind }) => kind === 'map-print');
    // Before a print that is kept or under way: a layer may have become protected since.
    const known = refusalOf(seen);
    if (known) return failed(known.detail);
    const old = kept.get(id);
    if (old?.key === key) return { bytes: old.bytes, template: old.template };
    if (old && old.tries >= TRIES) return failed(printTexts.moving, true);
    const use = async (url: string, map: OpenMap, signal: AbortSignal): Promise<Outcome> => {
      // The page shows them.
      await map.symbols();
      signal.throwIfAborted();
      const told = toldBy(map);
      const refusal = refusalOf(told);
      if (refusal) return failed(refusal.detail);
      if (!map.hasBackground()) return failed(mapTexts.background, true);
      const shows = ({ layers, background, home, written }: typeof told) =>
        JSON.stringify([layers, background, home, written]);
      if (shows(told) !== shows(seen)) {
        // The page still shows the one before.
        void live.reopen(id);
        return failed(printTexts.changed, true);
      }
      const { widthMm, heightMm } = place;
      // Its turn once it is drawn: a hidden tab draws nothing, and would keep the place from the others.
      const printed = await inTurn(locks, signal, async () =>
        isCurrent() ? print(map, { widthMm, heightMm, dpi: DPI[format], format, url }, signal) : null,
      );
      if (!printed) return LATE;
      const { bytes, state, template } = printed;
      // A preview does not leave the browser.
      if (format !== 'png' && bytes.length > HEAVIEST)
        return failed(printTexts.tooHeavy(bytes.length, HEAVIEST));
      // Known by what it shows, never by what was asked for.
      const isAsked = JSON.stringify(state) === JSON.stringify(place);
      kept.set(id, { key: isAsked ? key : null, bytes, template, tries: (old?.tries ?? 0) + 1 });
      return isAsked && isCurrent() ? { bytes, template } : LATE;
    };
    const run = async (signal: AbortSignal): Promise<Outcome> => {
      try {
        const url = await service(signal);
        if (url === null) return failed(printTexts.noService);
        return isCurrent() ? await live.withCopy(id, place, signal, (map) => use(url, map, signal)) : LATE;
      } catch (error) {
        signal.throwIfAborted();
        // Its block has just gone.
        if (!live.dataOf(id)) return LATE;
        const { layer = null } = (error ?? {}) as { layer?: string | null };
        const title = seen.layers.find(({ facts }) => facts.key === layer)?.facts.title ?? null;
        const code = codeOf(error);
        return failed(printTexts.failed(mapTexts.problems[code], title), PASSING.includes(code));
      }
    };
    // An export has one signal for all its turns, and ends each print before the next one.
    if (format !== 'png') return run(asker);
    const before = underWay.get(id);
    if (before?.key === key && !before.signal.aborted) return before.outcome;
    // Of a page that is no longer that one.
    before?.stop.abort();
    const stop = new AbortController();
    const signal = AbortSignal.any([asker, stop.signal]);
    const outcome = run(signal).finally(() => {
      if (underWay.get(id)?.stop === stop) underWay.delete(id);
    });
    underWay.set(id, { key, signal, stop, outcome });
    return outcome;
  }

  return {
    /** What stops the print of the maps, and what to know of it. */
    problemsOf: (composition: Composition) => [
      ...pageProblems(composition, settings),
      ...overlaps(composition),
    ],
    /** Before a page that is `late` is asked for again. Never without end: what failed, once it has waited too long. */
    patience(composition: Composition): () => Promise<Failed | null> {
      const ids = mapsIn(composition).map(({ id }) => id);
      let left = waitOf(ids.length);
      return async () => {
        const start = performance.now();
        await new Promise((resolve) => setTimeout(resolve, PAUSE));
        left -= performance.now() - start;
        if (left > 0) return null;
        const late = ids.filter((id) => live.dataOf(id)?.isStale);
        // Whatever holds them up, the next try begins from nothing.
        for (const id of late) void live.reopen(id);
        return { block: late[0] ?? ids[0] ?? '', detail: printTexts.late, mayRetry: true };
      };
    },
    /** One map as the print service draws it, for the screen. Rejects only once cancelled. `signal` and `kept`:
     * of the whole opening. The same map asked for again joins the print under way, another one ends it. */
    async preview(
      composition: Composition,
      id: string,
      signal: AbortSignal,
      kept: KeptPrints,
    ): Promise<Outcome> {
      const block = composition.document.pages.flatMap(({ blocks }) => blocks).find((one) => one.id === id);
      return block ? printOne(composition, { id, rect: block.rect, format: 'png' }, signal, kept) : LATE;
    },
    /** The same document, with the file of each map. Rejects only once cancelled. `onStep`: from the first map, 1.
     * `kept`: of the other turns of the same export. */
    async print(
      composition: Composition,
      output: ExportOutput,
      onStep: (at: number, of: number) => void,
      signal: AbortSignal,
      kept: KeptPrints = new Map(),
    ): Promise<Printed> {
      const format = fileOf(output);
      const type = format === 'pdf' ? 'application/pdf' : 'image/svg+xml';
      const ids = new Set(mapsIn(composition).map(({ id }) => id));
      const maps = composition.document.pages.flatMap(({ blocks }) => blocks.filter(({ id }) => ids.has(id)));
      const files = new Map<string, ComputedDocument['files'][number]>();
      const weights = new Map<string, number>();
      const prints: PrintTemplate[] = [];
      for (const [i, { id, rect }] of maps.entries()) {
        onStep(i + 1, maps.length);
        const outcome = await printOne(composition, { id, rect, format }, signal, kept);
        signal.throwIfAborted();
        if (!('bytes' in outcome)) return outcome;
        const { bytes, template } = outcome;
        weights.set(id, bytes.length);
        prints.push({ block: id, template });
        // Not the name of the block: it may already be as long as a name can be.
        files.set(id, { id: `map-${i + 1}`, type, base64: bytes.toBase64() });
      }
      const heaviest = [...weights].toSorted(([, a], [, b]) => b - a);
      // Templates of several hundred thousand letters are rare: the others are among the rest of the request.
      const told = Math.max(0, (JSON.stringify(prints).length * 3) / 4 - TOLD);
      const total = heaviest.reduce((sum, [, weight]) => sum + weight, told);
      if (total <= HEAVIEST_TOGETHER) return { document: withMapFiles(composition.document, files), prints };
      const names = heaviest.slice(0, 2).map(([id, weight]) => {
        const block = mapsIn(composition).find((one) => one.id === id);
        return printTexts.weight(block ? nameOf(block) : '', weight);
      });
      const detail = printTexts.tooHeavyTogether(total, HEAVIEST_TOGETHER, names.join(', '));
      return { failed: { block: heaviest[0]?.[0] ?? '', detail, mayRetry: false } };
    },
  };
}
