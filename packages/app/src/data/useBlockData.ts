import { type DataRequest, type DataResult, type Definition, type Indicator, pageOf } from '@mapstudio/core';
import { DataError, type DataScope, queryKey } from '@mapstudio/data';
import { hashKey, type UseQueryOptions, useQueries } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { texts } from '../texts.ts';
import type { DataSession } from './open.ts';

export type BlockData =
  // `previous`: the last value of this block, to show dimmed.
  (
    | { status: 'loading'; previous?: DataResult }
    | { status: 'error'; message: string }
    | { status: 'ready'; result: DataResult }
  ) & {
    // Of its indicator on the page, which gives its colour: see `ranked`. The first one without it.
    rank?: number;
  };
type Results = ReadonlyMap<string, BlockData>;

const FINGERPRINT_MS = 60_000;

/** Never the message of the server: only what the code says. */
export function messageOf(error: unknown): string {
  const { errors, refusals } = texts.data;
  if (!(error instanceof DataError)) return errors.unexpected;
  return error.reason ? refusals[error.reason] : errors[error.code];
}

function same(a: BlockData | undefined, b: BlockData): boolean {
  if (a?.status === 'ready' && b.status === 'ready') return a.result === b.result;
  if (a?.status === 'error' && b.status === 'error') return a.message === b.message;
  return a?.status === 'loading' && b.status === 'loading' && a.previous === b.previous;
}
const lastValue = (data: BlockData | undefined) =>
  data?.status === 'ready' ? data.result : data?.status === 'loading' ? data.previous : undefined;

/**
 * `before` itself when nothing changed: the editor composes the page again at each new Map.
 * `now`: the block, its data, and the reference of its indicator, whose last value alone can wait there.
 */
export function follow(
  before: Results,
  now: readonly (readonly [string, BlockData, DataRequest['indicator']])[],
): Results {
  const after = new Map(
    now.map(([id, data, indicator]) => {
      const old = before.get(id);
      const previous = data.status === 'loading' ? lastValue(old) : undefined;
      const next: BlockData = previous?.indicator === indicator ? { status: 'loading', previous } : data;
      return [id, old && same(old, next) ? old : next] as const;
    }),
  );
  const unchanged = after.size === before.size && [...after].every(([id, data]) => before.get(id) === data);
  return unchanged ? before : after;
}

type Query<T> = Pick<UseQueryOptions<T>, 'staleTime'> & {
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

/** By identifier of block. The same session for the life of the component. */
export function useBlockData(session: DataSession, definition: Definition): Results {
  const { settings, data } = session;
  const { period, entity } = definition.parameters;
  const { timeZone } = settings;
  // Read at each render, and on return to the tab: midnight may have passed.
  const today = useSyncExternalStore(onVisibility, () => todayIn(timeZone).toString());
  const blocks = pageOf(definition).blocks.filter((block) => block.type === 'kpi' || block.type === 'chart');
  const asked = blocks.flatMap(
    ({ id, data }): { id: string; request: DataRequest; indicator: Indicator | undefined }[] => {
      if (data.from !== 'catalogue') return [];
      const { request } = data;
      const named = ({ id, version }: Indicator) => `${id}@${version}` === request.indicator;
      return [{ id, request, indicator: settings.indicators.find(named) }];
    },
  );

  const fingerprints = useShared(
    session,
    asked.map(({ indicator }) => {
      if (!indicator) return null;
      return {
        queryKey: ['fingerprint', indicator],
        queryFn: ({ signal }: { signal: AbortSignal }) => data.fingerprint(indicator, signal),
        staleTime: FINGERPRINT_MS,
      };
    }),
  );
  const results = useShared(
    session,
    asked.map(({ indicator, request }, i) => {
      const fingerprint = fingerprints[i]?.data;
      if (!indicator || fingerprint === undefined) return null;
      // Those of the block win: the key must not follow the page then.
      const scope: DataScope = {
        period: request.period ?? period,
        entity: request.entity === undefined ? entity : request.entity,
        today,
        timeZone,
      };
      return {
        queryKey: queryKey(indicator, request, scope, fingerprint),
        queryFn: ({ signal }: { signal: AbortSignal }) => data.run(indicator, request, scope, signal),
        // The fingerprint is a part of the key: it alone says that a result is out of date.
        staleTime: Number.POSITIVE_INFINITY,
      };
    }),
  );

  // A tab that stays visible: one screen must not show two states of a layer. What is asked is the key, not the
  // definition, which changes at each edit. One renewal on its way serves the next questions too.
  const question = hashKey([asked.map(({ request }) => request), period, entity]);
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

  const now = asked.map(({ id, request, indicator }, i): [string, BlockData, string] => {
    const entry = (data: BlockData): [string, BlockData, string] => [id, data, request.indicator];
    if (!indicator) return entry({ status: 'error', message: texts.data.unknownIndicator });
    // Without a result, the failure is that of the fingerprint. A known one still serves when its renewal fails.
    const state = results[i] ?? fingerprints[i];
    if (results[i]?.data) return entry({ status: 'ready', result: results[i].data });
    return entry(state?.error ? { status: 'error', message: messageOf(state.error) } : { status: 'loading' });
  });
  for (const { id, data } of blocks)
    if (data.from === 'table') now.push([id, { status: 'error', message: texts.data.typedTable }, '']);
  const [held, setHeld] = useState<Results>(new Map());
  const next = follow(held, now);
  if (next !== held) setHeld(next);
  return next;
}

/** Asks again for everything that failed: blocks that share a server fail together. */
export const retryFailed = ({ cache }: DataSession): Promise<void> =>
  cache.refetchQueries({ type: 'active', predicate: ({ state }) => state.status === 'error' });
