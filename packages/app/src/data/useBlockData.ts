import type { Auth } from '@mapstudio/auth';
import {
  catalogueContentSchemas,
  type DataRequest,
  type DataResult,
  type Definition,
  type Indicator,
  MAX_SHAPES,
  neutralRequest,
  pageOf,
  type ZoneShapes,
  type Zoning,
} from '@mapstudio/core';
import {
  type DataClient,
  DataError,
  type DataScope,
  type Dated,
  queryKey,
  referenceKey,
} from '@mapstudio/data';
import { hashKey, type UseQueryOptions, useQueries } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { shallow } from 'zustand/shallow';
import { note } from '../measures.ts';
import { ApiFailure, createRequest } from '../persistence/api.ts';
import { texts } from '../texts.ts';
import { type Ask, asksOf, type BlockData, isData, type Loaded, shownIn } from './bindings.ts';
import type { DataSession } from './open.ts';

export type { BlockData } from './bindings.ts';

type Results = ReadonlyMap<string, BlockData>;

const FINGERPRINT_MS = 60_000;

/** Never the message of the server: only what the code says. */
export function messageOf(error: unknown): string {
  const { errors, refusals, unread } = texts.data;
  if (error instanceof ApiFailure) return error.code === 'unauthenticated' ? errors.token : unread;
  if (!(error instanceof DataError)) return errors.unexpected;
  return error.reason ? refusals[error.reason] : errors[error.code];
}

// On demand: few blocks have several indicators, and no result of theirs is shown without it.
const TOGETHER: Query<Pick<typeof import('./together.ts'), 'togetherOf'>> = {
  queryKey: ['together'],
  queryFn: () =>
    import('./together.ts').then(
      ({ togetherOf }) => ({ togetherOf }),
      () => {
        throw new DataError('unreachable');
      },
    ),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
};

// The same for the tables typed on the page, which few pages have.
const TYPED: Query<Pick<typeof import('./typed.ts'), 'typedOf'>> = {
  ...{ queryKey: ['typed'], staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY },
  queryFn: () =>
    import('./typed.ts').then(
      ({ typedOf }) => ({ typedOf }),
      () => {
        throw new DataError('unreachable');
      },
    ),
};

/** What is asked cannot be computed: the same question has the same answer. */
const isLasting = (error: unknown) => error instanceof DataError && error.code === 'refused';

const sameList = (a: readonly unknown[] = [], b: readonly unknown[] = []) =>
  a.length === b.length && a.every((one, i) => one === b[i]);
function sameLoaded(a: Loaded | undefined, b: Loaded | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.result === b.result &&
    a.reference === b.reference &&
    a.shapes === b.shapes &&
    sameList(a.others, b.others)
  );
}
function same(a: BlockData | undefined, b: BlockData): boolean {
  if (a?.status === 'ready' && b.status === 'ready')
    return sameLoaded(a.loaded, b.loaded) && sameList(a.failed, b.failed) && a.isLasting === b.isLasting;
  if (a?.status === 'error' && b.status === 'error')
    return a.message === b.message && a.isLasting === b.isLasting;
  return a?.status === 'loading' && b.status === 'loading' && sameLoaded(a.previous, b.previous);
}
/**
 * `before` itself when nothing changed: the editor composes the page again at each new Map.
 * `now`: the block, its data, and the reference of its indicator, whose last value alone can wait there. Nor
 * from a map to another form, or back: what the first one did not read would be said to be missing.
 */
export function follow(
  before: Results,
  now: readonly (readonly [string, BlockData, DataRequest['indicator'], isMap?: boolean])[],
): Results {
  const after = new Map(
    now.map(([id, data, indicator, isMap]) => {
      const old = before.get(id);
      const previous = data.status === 'loading' ? shownIn(old) : undefined;
      const next: BlockData =
        previous?.result.indicator === indicator && !isMap === !previous.shapes
          ? { status: 'loading', previous }
          : data;
      return [id, old && same(old, next) ? old : next] as const;
    }),
  );
  const unchanged = after.size === before.size && [...after].every(([id, data]) => before.get(id) === data);
  return unchanged ? before : after;
}

type Query<T> = Pick<UseQueryOptions<T>, 'staleTime' | 'gcTime' | 'retry' | 'refetchOnWindowFocus'> & {
  queryKey: readonly unknown[];
  queryFn: (context: { signal: AbortSignal }) => Promise<T>;
};
/** The state of each query. Two that are the same are only observed once, and null stays null. */
function useShared<T>(session: DataSession, queries: readonly (Query<T> | null)[]) {
  const hashes = queries.map((query) => query && hashKey(query.queryKey));
  const unique = new Map(queries.flatMap((query, i) => (query ? [[hashes[i], query] as const] : [])));
  const states = useQueries({ queries: [...unique.values()] }, session.cache);
  const byHash = new Map([...unique.keys()].map((hash, i) => [hash, states[i]]));
  return hashes.map((hash) => (hash === null ? null : (byHash.get(hash) ?? null)));
}

const onVisibility = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
};

export const todayIn = (timeZone: string): Temporal.PlainDate =>
  Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO(timeZone).toPlainDate();

const dataBlocksOf = (definition: Definition) => pageOf(definition).blocks.filter(isData);

/** `retired`: the whole indicator is no longer offered. `isRaised`: a later version made it hide more. */
type Version = { indicator: Indicator; retired: boolean; isRaised: boolean };
const VERSION_TIMEOUT_MS = 10_000;
/** The one that `id@version` names, whatever was published since. Null: the service does not know it. */
async function readVersion(auth: Auth, ref: string, signal: AbortSignal): Promise<Version | null> {
  try {
    const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
    const response = await request('GET', `/api/catalogue/indicator/${ref.replace('@', '/')}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(VERSION_TIMEOUT_MS)]),
    });
    const { content, retired, raisedThreshold } = await response.json();
    const indicator = catalogueContentSchemas.indicator.parse(content);
    if (`${indicator.id}@${indicator.version}` !== ref) throw new ApiFailure('unavailable');
    return { indicator, retired: retired === true, isRaised: raisedThreshold === true };
  } catch (error) {
    // Cut midway, or of another shape: not an answer of the service.
    if (!(error instanceof ApiFailure)) throw new ApiFailure('unavailable');
    if (error.code === 'not-found') return null;
    throw error;
  }
}

export type VersionState =
  | { status: 'loading' }
  | { status: 'error'; message: string; isLasting?: true }
  | ({ status: 'ready' } & Version);
/** By reference, the indicators that the blocks name, each at its exact version. */
export function useVersions(session: DataSession, definition: Definition): ReadonlyMap<string, VersionState> {
  const refs = dataBlocksOf(definition).flatMap(({ data }) =>
    data.from === 'catalogue' ? [data.request.indicator, ...data.request.with] : [],
  );
  const offered = refs.map((ref) =>
    session.settings.indicators.find(({ id, version }) => `${id}@${version}` === ref),
  );
  const read = useShared(
    session,
    refs.map((ref, i) => {
      if (offered[i]) return null;
      return {
        queryKey: ['version', ref],
        queryFn: ({ signal }: { signal: AbortSignal }) => readVersion(session.auth, ref, signal),
        // Once for the session. Only a raised threshold changes it: the next loading of the page takes it.
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        // Whatever failed: once more alone, then on return to the tab or on demand.
        retry: 1,
        refetchOnWindowFocus: true,
      };
    }),
  );
  const now = new Map(
    refs.map((ref, i): [string, VersionState] => {
      const indicator = offered[i];
      if (indicator) return [ref, { status: 'ready', indicator, retired: false, isRaised: false }];
      const { data, error } = read[i] ?? {};
      if (data) return [ref, { status: 'ready', ...data }];
      if (data === null)
        return [ref, { status: 'error', message: texts.data.unknownIndicator, isLasting: true }];
      return [ref, error ? { status: 'error', message: messageOf(error) } : { status: 'loading' }];
    }),
  );
  // The same Map when nothing changed: the settings render again at each new one.
  const [held, setHeld] = useState(now);
  if (held.size === now.size && [...now].every(([ref, state]) => shallow(held.get(ref), state))) return held;
  setHeld(now);
  return now;
}

type Asked = Ask & { block: string };
/** The layer of a reference, when it has its own. */
function layerOf({ role, indicator, request }: Asked): Indicator | undefined {
  if (role !== 'reference') return undefined;
  const source = indicator?.references.find(({ id }) => id === request.reference)?.source;
  return indicator && source ? { ...indicator, source } : undefined;
}

const isMap = (block: ReturnType<typeof dataBlocksOf>[number]) =>
  block.type === 'chart' && (block.kind === 'schematic-map' || block.kind === 'locator-map');
type Contours = { zoning: Zoning; isAround: boolean } | { message: string; isLasting: true };
/** What a map needs beside its figures. Null: it is not a map, or its indicator is not read yet. */
function contoursOf(
  block: ReturnType<typeof dataBlocksOf>[number],
  main: Ask | undefined,
  zonings: readonly Zoning[],
): Contours | null {
  if (block.type !== 'chart' || !isMap(block) || !main?.indicator) return null;
  const { groupBy } = main.request;
  const by = groupBy.kind === 'dimension' ? groupBy.dimension : null;
  const level = main.indicator.dimensions.find(({ id }) => id === by)?.zoning;
  if (!level) return { message: texts.data.notZones, isLasting: true };
  const zoning = zonings.find(({ id }) => id === level);
  if (!zoning?.hasShapes) return { message: texts.data.askContours, isLasting: true };
  return { zoning, isAround: block.kind === 'locator-map' };
}

export const fingerprintQuery = (data: DataClient, indicator: Dated) => ({
  queryKey: ['fingerprint', indicator],
  queryFn: ({ signal }: { signal: AbortSignal }) => data.fingerprint(indicator, signal),
  staleTime: FINGERPRINT_MS,
});

/** By identifier of block. The same session for the life of the component. */
export function useBlockData(session: DataSession, definition: Definition): Results {
  const { settings, data } = session;
  const { timeZone } = settings;
  // Read at each render, and on return to the tab: midnight may have passed.
  const today = useSyncExternalStore(onVisibility, () => todayIn(timeZone).toString());
  const versions = useVersions(session, definition);
  const known = new Map(
    [...versions].flatMap(([ref, one]) => (one.status === 'ready' ? [[ref, one.indicator] as const] : [])),
  );
  const blocks = dataBlocksOf(definition);
  const asked = blocks.flatMap((block): Asked[] =>
    asksOf(block, definition, known).map((ask) => ({ ...ask, block: block.id })),
  );

  const printOf = (indicator: Dated | undefined) => (indicator ? fingerprintQuery(data, indicator) : null);
  const layers = asked.map(layerOf);
  // Of the block, then of its reference: what is masked there depends on both.
  const prints = useShared(session, [
    ...asked.map(({ indicator }) => printOf(indicator)),
    ...layers.map((layer) => printOf(layer)),
  ]);
  const printsOf = (i: number) => [prints[i], ...(layers[i] ? [prints[asked.length + i]] : [])];
  type Answer = DataResult | null;
  const queryOf = (
    i: number,
    keys?: readonly string[],
    request = (asked[i] as Asked).request,
  ): Query<Answer> | null => {
    const { role, indicator, period, entity } = asked[i] as Asked;
    const known = printsOf(i).map((state) => state?.data);
    if (!indicator || known.includes(undefined)) return null;
    const scope: DataScope = { period, entity, today, timeZone };
    const fingerprint = known.join(' ');
    const isReference = role === 'reference';
    return {
      queryKey: isReference
        ? referenceKey(indicator, request, scope, fingerprint)
        : queryKey(indicator, request, scope, fingerprint, keys),
      queryFn: async ({ signal }) => {
        const start = performance.now();
        const answer = isReference
          ? await data.reference(indicator, request, scope, signal)
          : await data.run(indicator, request, scope, signal, keys);
        note('query', performance.now() - start);
        return answer;
      },
      // The fingerprint is a part of the key: it alone says that a result is out of date.
      staleTime: Number.POSITIVE_INFINITY,
    };
  };
  const mainOf = (id: string) => asked.find(({ block, role }) => block === id && role === 'main');
  const contours = blocks.map((block) => contoursOf(block, mainOf(block.id), settings.zonings));
  const zoneLayers = useShared(
    session,
    contours.map((one) =>
      printOf(one && 'zoning' in one ? { source: one.zoning.source, date: null } : undefined),
    ),
  );
  const shapes = useShared(
    session,
    contours.map((one, i): Query<ZoneShapes> | null => {
      const fingerprint = zoneLayers[i]?.data;
      if (!one || !('zoning' in one) || fingerprint === undefined) return null;
      const { zoning, isAround } = one;
      const within = mainOf(blocks[i]?.id ?? '')?.entity ?? null;
      const { projection } = settings;
      return {
        queryKey: ['shapes', zoning, within, isAround, projection, fingerprint],
        queryFn: ({ signal }) => data.shapes(zoning, within, projection, signal, isAround),
        staleTime: Number.POSITIVE_INFINITY,
      };
    }),
  );
  const shapesOf = (i: number): Shapes => {
    const one = contours[i];
    if (!one || 'message' in one) return one;
    const found = shapes[i]?.data;
    if (found) return { found };
    const error = shapes[i] ? shapes[i].error : zoneLayers[i]?.error;
    if (!error) return 'waiting';
    return { message: texts.data.noShapes(messageOf(error)), ...(isLasting(error) && { isLasting: true }) };
  };

  // One small map for each series: whether there is room for them is known long before their figures.
  const zonesOf = (i: number) => new Set(shapes[i]?.data?.zones.map(({ code }) => code.trim())).size;
  const small = blocks.map(({ id, ...block }) => {
    const isSmall = block.type === 'chart' && block.kind === 'schematic-map' && block.options.multiples;
    const main = isSmall ? mainOf(id) : undefined;
    return main?.request.splitBy ? main : null;
  });
  // Twelve series at most, and two at least. In between, they are counted alone first.
  const counts = useShared(
    session,
    small.map((main, i) => {
      const zones = zonesOf(i);
      if (!main?.request.splitBy || 2 * zones > MAX_SHAPES || 12 * zones <= MAX_SHAPES) return null;
      const { splitBy, groupBy: _, ...request } = main.request;
      const alone = { ...request, ...neutralRequest(), groupBy: splitBy, compare: 'none' as const };
      return queryOf(asked.indexOf(main), undefined, alone);
    }),
  );
  const rooms = new Map(
    blocks.map(({ id }, i) => {
      if (!small[i]) return [id, null];
      const { data, error } = counts[i] ?? { data: null, error: null };
      if (shapesOf(i) === 'waiting' || (data === undefined && !error)) return [id, 'waiting'];
      return [id, zonesOf(i) * (data?.points.length ?? 2) > MAX_SHAPES ? 'none' : null];
    }),
  );
  const first = useShared(
    session,
    asked.map(({ role, block }, i) => (role === 'with' || rooms.get(block) ? null : queryOf(i))),
  );
  const mains = new Map(
    asked.flatMap(({ role, block }, i) => (role === 'main' ? [[block, first[i]?.data] as const] : [])),
  );
  // Once the main one is there: one table, or one chart, has the same groups for all its indicators.
  const second = useShared(
    session,
    asked.map(({ role, block, request }, i) => {
      const main = mains.get(block);
      if (role !== 'with' || !main) return null;
      return queryOf(i, request.groupBy.kind === 'dimension' ? main.points.map(({ key }) => key) : undefined);
    }),
  );

  const [masking = null] = useShared(session, [asked.some(({ role }) => role === 'with') ? TOGETHER : null]);
  const [typing] = useShared(session, [blocks.some(({ data }) => data.from === 'table') ? TYPED : null]);

  // A tab that stays visible: one screen must not show two states of a layer. What is asked is the key, not the
  // definition, which changes at each edit. One renewal on its way serves the next questions too.
  const question = hashKey(asked.map(({ request, period, entity }) => [request, period, entity]));
  useEffect(() => {
    void session.cache.refetchQueries(
      {
        queryKey: ['fingerprint'],
        type: 'active',
        stale: true,
        // A first request that failed is for « Réessayer ».
        predicate: ({ state }) => state.data !== undefined,
      },
      { cancelRefetch: false },
    );
  }, [session, question]);

  const stateOf = (i: number): State['state'] => {
    const { ref, role } = asked[i] as Asked;
    const version = versions.get(ref);
    if (version?.status === 'error') return version;
    if (role === 'with' && !masking?.data)
      return masking?.error ? { message: messageOf(masking.error) } : null;
    const state = first[i] ?? second[i];
    if (state?.data !== undefined) return { answer: state.data };
    // Without a result, the failure is that of the fingerprint. A known one still serves when its renewal fails.
    const error = state
      ? state.error
      : printsOf(i).find((print) => print?.data === undefined && print?.error)?.error;
    return error ? { message: messageOf(error), ...(isLasting(error) && { isLasting: true }) } : null;
  };
  const now = blocks.map((block, i): [string, BlockData, string, boolean?] => {
    const { id, data } = block;
    if (data.from === 'table') {
      const loaded = typing?.data?.typedOf(block, definition);
      if (loaded) return [id, { status: 'ready', loaded }, loaded.result.indicator];
      return [
        id,
        typing?.error ? { status: 'error', message: messageOf(typing.error) } : { status: 'loading' },
        '',
      ];
    }
    if (rooms.get(id) === 'none')
      return [id, { status: 'error', message: texts.data.tooManyMaps, isLasting: true }, ''];
    const states = asked.flatMap(({ block, role, indicator }, i) =>
      block === id ? [{ role, name: indicator?.name, state: stateOf(i) }] : [],
    );
    return [
      id,
      blockDataOf(states, shapesOf(i), masking?.data?.togetherOf),
      data.request.indicator,
      isMap(block),
    ];
  });
  const [held, setHeld] = useState<Results>(new Map());
  const next = follow(held, now);
  if (next !== held) setHeld(next);
  return next;
}
type State = {
  role: Ask['role'];
  // Of the indicator, once it is known.
  name: string | undefined;
  state: { answer: DataResult | null } | { message: string; isLasting?: true } | null;
};
/** Null: the block is not a map. */
type Shapes = 'waiting' | { found: ZoneShapes } | { message: string; isLasting?: true } | null | undefined;
/** The main ask decides. One of the others that failed leaves the block visible, and says so. */
function blockDataOf(
  [main, ...more]: readonly State[],
  shapes: Shapes,
  // There as soon as one of the others has its answer.
  togetherOf: (loaded: Loaded) => Loaded = (loaded) => loaded,
): BlockData {
  const own = main?.state;
  if (own && 'message' in own) return { status: 'error', ...own };
  // Together: a chart drawn without its reference, then with it, would be two charts.
  if (!own?.answer || more.some(({ state }) => !state) || shapes === 'waiting') return { status: 'loading' };
  const loaded = {
    result: own.answer,
    others: [] as DataResult[],
    reference: null as DataResult | null,
  };
  const failed: string[] = [];
  let isWhole = true;
  let mayCome = false;
  for (const { role, name, state } of more) {
    if (!state) continue;
    const isReference = role === 'reference';
    if ('message' in state) {
      const { noReference, noOther } = texts.data;
      failed.push(isReference ? noReference(state.message) : noOther(name, state.message));
      mayCome ||= !state.isLasting;
    }
    if (isReference) loaded.reference = 'answer' in state ? state.answer : null;
    else if ('answer' in state && state.answer && isWhole) loaded.others.push(state.answer);
    // The next one would be taken for it.
    else isWhole = false;
  }
  if (shapes && 'message' in shapes) {
    failed.push(shapes.message);
    mayCome ||= !shapes.isLasting;
  }
  return {
    status: 'ready',
    loaded: { ...togetherOf(loaded), ...(shapes && 'found' in shapes && { shapes: shapes.found }) },
    ...(failed.length > 0 && { failed, ...(!mayCome && { isLasting: true }) }),
  };
}

/** Asks again for everything that failed: blocks that share a server fail together. */
export const retryFailed = ({ cache }: DataSession): Promise<void> =>
  cache.refetchQueries({ type: 'active', predicate: ({ state }) => state.status === 'error' });
