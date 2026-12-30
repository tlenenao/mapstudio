import {
  type AppSettings,
  type Ask,
  asksOf,
  type ComposeRequest,
  type DataResult,
  type Definition,
  type Indicator,
  type Zoning,
} from '@mapstudio/core';
import {
  compute,
  createDataClient,
  createTrust,
  DataError,
  type DataScope,
  judgePage,
  queryKey,
  referenceKey,
} from '@mapstudio/data';
import { JobFailed, type Lease } from './store.ts';

// Of one request. Their computation holds the whole service: 50 ms at most.
export const MAX_JOB_ROWS = 20_000;

/** A block without its data: no page is made. */
export class BlockFailed extends JobFailed {
  override name = 'BlockFailed';
  readonly block: string;
  /** For the log: a word of the code, never one of the server that answered. */
  readonly code: string;
  constructor(block: string, code: string) {
    super(code === 'too-many-rows' ? 'too-many-rows' : 'source');
    this.block = block;
    this.code = code;
  }
}

export type ReadDeps = {
  lease: Lease;
  /** The only servers that a job asks. */
  trustedUrls: readonly string[];
  settings: Pick<AppSettings, 'zonings' | 'projection' | 'thresholds' | 'timeZone' | 'indicators'>;
  /** By reference, those that the blocks name. */
  indicators: ReadonlyMap<string, Indicator>;
  now: Date;
  signal: AbortSignal;
};
type Figures = Pick<ComposeRequest, 'results'> & { entityName: string | null };

/** The indicators that the blocks name, each at its exact version. */
export const refsOf = (definition: Definition): Set<string> =>
  new Set(
    asksIn(definition, new Map()).flatMap(({ asks }) => asks.flatMap(({ ref, own }) => (own ? [] : [ref]))),
  );
const asksIn = (definition: Definition, indicators: ReadonlyMap<string, Indicator>) =>
  definition.pages
    .flatMap(({ blocks }) => blocks)
    .map((block) => ({ block, asks: asksOf(block, definition, indicators) }))
    // Nothing to ask for a table typed on the page: the renderer reads it in the definition.
    .filter(({ asks }) => asks.length > 0);

/**
 * The figures of a page as the editor reads them, by the same code: same requests, same rule of protection. A block
 * that fails stops everything, even for what the editor would only say to be missing.
 */
export async function readFigures(definition: Definition, deps: ReadDeps): Promise<Figures> {
  const { lease, trustedUrls, settings, indicators, now, signal } = deps;
  const { timeZone, thresholds, projection } = settings;
  const isTrusted = createTrust(trustedUrls);
  // One on another server is as if it did not exist: nothing is asked there.
  const zonings = settings.zonings.filter(({ source }) => isTrusted(source.layerUrl));
  const client = createDataClient({
    ...{ tokens: lease, trustedUrls, zonings, thresholds: () => thresholds, maxRows: MAX_JOB_ROWS },
    now: () => now.getTime(),
    compute: async (input) => compute(input),
  });
  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
  const page: DataScope = { ...definition.parameters, today, timeZone };

  const blocks = asksIn(definition, indicators);
  const verdicts = judgePage(
    blocks.map(({ block, asks }) =>
      asks.map(({ role, indicator, request, period, entity, own: isOwn }) => {
        if (!indicator) throw new BlockFailed(block.id, 'unknown-indicator');
        const own = role === 'reference' && indicator.references.find(({ id }) => id === request.reference);
        const { layerUrl } = (own || indicator).source ?? indicator.source;
        if (!isTrusted(layerUrl)) throw new BlockFailed(block.id, 'untrusted-server');
        return { role, indicator, own: isOwn, request: { ...request, period, entity } };
      }),
    ),
    page,
    thresholds,
    settings.indicators,
  );

  const answers = new Map<string, Promise<DataResult | null>>();
  /** Once for all the blocks that ask the same. Nothing is kept after the page, so no fingerprint. */
  const once = (key: readonly unknown[], ask: () => Promise<DataResult | null>) => {
    const name = JSON.stringify(key);
    const answer = answers.get(name) ?? ask();
    answers.set(name, answer);
    return answer;
  };
  const shapesFor = (main: Pick<Ask, 'request'> & { indicator: Indicator }, isAround: boolean) => {
    const { groupBy, entity = page.entity } = main.request;
    const by = groupBy.kind === 'dimension' ? groupBy.dimension : null;
    const level = main.indicator.dimensions.find(({ id }) => id === by)?.zoning;
    const zoning: Zoning | undefined = zonings.find(({ id }) => id === level);
    if (!zoning?.hasShapes) throw new DataError('refused', 'unknown-field');
    return client.shapes(zoning, entity, projection, signal, isAround);
  };

  const results: ComposeRequest['results'] = [];
  // One after the other: the rows of a single request are in memory at a time.
  // ponytail: slow for a page of many requests; two at once if a series takes too long.
  for (const [rank, { block }] of blocks.entries()) {
    try {
      const verdict = verdicts[rank];
      if (!verdict || 'reason' in verdict) throw new DataError('refused', verdict?.reason);
      const [main] = verdict.asked;
      if (!main) throw new DataError('unexpected');
      let result: DataResult | null = null;
      let reference: DataResult | null = null;
      const others: DataResult[] = [];
      for (const { role, indicator, request, frame } of verdict.asked) {
        const { period = page.period, entity = page.entity, ...asked } = request;
        const scope: DataScope = { ...page, period, entity };
        if (role === 'reference') {
          reference = await once(referenceKey(indicator, asked, scope, ''), () =>
            client.reference(indicator, asked, scope, signal),
          );
          continue;
        }
        // The groups of the first one: a table, or a chart, has the same for all its indicators.
        const keys =
          role === 'with' && asked.groupBy.kind === 'dimension'
            ? result?.points.map(({ key }) => key)
            : undefined;
        const answer = await once(queryKey(indicator, asked, scope, '', keys, frame), () =>
          client.run(indicator, asked, scope, signal, keys, frame),
        );
        if (!answer) throw new DataError('unexpected');
        if (role === 'main') result = answer;
        else others.push(answer);
      }
      if (!result) throw new DataError('unexpected');
      const isAround = block.type === 'chart' && block.kind === 'locator-map';
      const isMap = isAround || (block.type === 'chart' && block.kind === 'schematic-map');
      const shapes = isMap ? await shapesFor(main, isAround) : null;
      results.push({ block: block.id, result, others, reference, shapes: shapes as Shapes });
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof DataError)) throw error;
      throw new BlockFailed(block.id, error.reason ?? error.code);
    }
  }

  const { entity } = definition.parameters;
  const zoning = zonings.find(({ id }) => id === entity?.level);
  if (!entity) return { results, entityName: null };
  const rows = zoning
    ? await client.entities(zoning, signal).catch((error) => {
        signal.throwIfAborted();
        throw new BlockFailed('', error instanceof DataError ? (error.reason ?? error.code) : 'unexpected');
      })
    : [];
  const name = rows.find(({ code }) => code === entity.code)?.name;
  if (name === undefined) throw new BlockFailed('', 'unknown-entity');
  return { results, entityName: name };
}
type Shapes = ComposeRequest['results'][number]['shapes'];
