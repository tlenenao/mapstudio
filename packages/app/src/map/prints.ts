import type { AppSettings, BlockOf, ComputedDocument, ExportOutput, Rect } from '@mapstudio/core';
import type { OpenMap, printMap } from '@mapstudio/map';
import { nameOf } from '../editor/announce.ts';
import { fileOf } from '../export/preflight.ts';
import { type BlockProblem, type Composition, decorIdOf, followed } from '../page/compose.ts';
import { covers, layersOf, partOf, shapeOf } from '../page/layers.ts';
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
// Of one map, for one export: a page that changes without end would be printed without end.
const TRIES = 2;
// Where the same request may be answered another time. The other ones ask for a change first.
const PASSING: readonly MapProblem[] = [
  ...(['session-lost', 'unreachable', 'context-lost', 'print-failed', 'print-size'] as const),
];
// One lock is one print, for all the tabs of the person.
const PLACES = ['mapstudio-print-1', 'mapstudio-print-2'];

/** `mayRetry`: the same page may be printed at another try. */
type Failed = Pick<BlockProblem, 'block' | 'detail'> & { mayRetry: boolean };
/** What one export printed, by block, for its next turn. `key` null: not what was asked for. */
export type KeptPrints = Map<string, { key: string | null; bytes: Uint8Array; tries: number }>;
/** `late`: the page has changed, or a map is not there yet. To compose again, then to ask again. */
export type Printed = { document: ComputedDocument } | { failed: Failed } | { late: true };
type Outcome = { bytes: Uint8Array } | Exclude<Printed, { document: unknown }>;
const LATE = { late: true } as const;

type Files = ReadonlyMap<string, ComputedDocument['files'][number]>;
const mapsOf = ({ definition }: Composition) =>
  definition.pages.flatMap(({ blocks }) => blocks.filter(({ type }) => type === 'map'));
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
  return { ...document, pages, files: [...document.files, ...files.values()] };
}
/** What lies over a map and under a later one: the file could not show it. */
function overlaps(composition: Composition): BlockProblem[] {
  const maps = mapsOf(composition);
  // As they will be.
  const type = 'application/pdf' as const;
  const files = new Map(maps.map(({ id }) => [id, { id, type, base64: '' }]));
  const isMap = new Set(maps.map(({ id }) => id));
  const mapOf = new Map(maps.map(({ id }) => [decorIdOf(id), id]));
  return withFiles(composition, files).pages.flatMap((page) => {
    const found: BlockProblem[] = [];
    for (const id of layersOf(page).conflicts)
      if (!mapOf.has(id)) found.push({ block: id, kind: 'map-overlap', detail: '' });
    // What is around a map is over all of them in the file. It draws in a few places of its block only.
    for (const [i, block] of page.blocks.entries()) {
      const map = mapOf.get(block.id);
      if (map === undefined) continue;
      const boxes = composition.decors?.get(map) ?? [{ ...block.rect, x: 0, y: 0 }];
      const later = page.blocks.slice(i + 1).filter(({ id }) => isMap.has(id));
      if (boxes.some((box) => later.some((other) => covers(partOf(block, box), shapeOf(other)))))
        found.push({ block: map, kind: 'map-overlap', detail: printTexts.around });
    }
    return found;
  });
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
    signal: AbortSignal,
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
    const old = kept.get(id);
    if (old?.key === key) return { bytes: old.bytes };
    if (old && old.tries >= TRIES) return failed(printTexts.moving, true);
    const use = async (url: string, map: OpenMap): Promise<Outcome> => {
      // The page shows them.
      await map.symbols();
      signal.throwIfAborted();
      const told = toldBy(map);
      const [refusal] = mapProblems(block, told, settings).filter(({ kind }) => kind === 'map-print');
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
      const { bytes, state } = printed;
      // A preview does not leave the browser.
      if (format !== 'png' && bytes.length > HEAVIEST)
        return failed(printTexts.tooHeavy(bytes.length, HEAVIEST));
      // Known by what it shows, never by what was asked for.
      const isAsked = JSON.stringify(state) === JSON.stringify(place);
      kept.set(id, { key: isAsked ? key : null, bytes, tries: (old?.tries ?? 0) + 1 });
      return isAsked && isCurrent() ? { bytes } : LATE;
    };
    try {
      const url = await service(signal);
      if (url === null) return failed(printTexts.noService);
      return isCurrent() ? await live.withCopy(id, place, signal, (map) => use(url, map)) : LATE;
    } catch (error) {
      signal.throwIfAborted();
      // Its block has just gone.
      if (!live.dataOf(id)) return LATE;
      const { layer = null } = (error ?? {}) as { layer?: string | null };
      const title = seen.layers.find(({ facts }) => facts.key === layer)?.facts.title ?? null;
      const code = codeOf(error);
      return failed(printTexts.failed(mapTexts.problems[code], title), PASSING.includes(code));
    }
  }

  return {
    /** What stops the print of the maps, and what to know of it. */
    problemsOf: (composition: Composition) => [
      ...pageProblems(composition, settings),
      ...overlaps(composition),
    ],
    /** One map as the print service draws it, for the screen. Rejects only once cancelled. `kept`: while it is open. */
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
      const ids = new Set(mapsOf(composition).map(({ id }) => id));
      const maps = composition.document.pages.flatMap(({ blocks }) => blocks.filter(({ id }) => ids.has(id)));
      const files = new Map<string, ComputedDocument['files'][number]>();
      const weights = new Map<string, number>();
      for (const [i, { id, rect }] of maps.entries()) {
        onStep(i + 1, maps.length);
        const outcome = await printOne(composition, { id, rect, format }, signal, kept);
        signal.throwIfAborted();
        if (!('bytes' in outcome)) return outcome;
        weights.set(id, outcome.bytes.length);
        // Not the name of the block: it may already be as long as a name can be.
        files.set(id, { id: `map-${i + 1}`, type, base64: outcome.bytes.toBase64() });
      }
      const heaviest = [...weights].toSorted(([, a], [, b]) => b - a);
      const total = heaviest.reduce((sum, [, weight]) => sum + weight, 0);
      if (total <= HEAVIEST_TOGETHER) return { document: withFiles(composition, files) };
      const names = heaviest.slice(0, 2).map(([id, weight]) => {
        const block = mapsOf(composition).find((one) => one.id === id);
        return printTexts.weight(block ? nameOf(block) : '', weight);
      });
      const detail = printTexts.tooHeavyTogether(total, HEAVIEST_TOGETHER, names.join(', '));
      return { failed: { block: heaviest[0]?.[0] ?? '', detail, mayRetry: false } };
    },
  };
}
