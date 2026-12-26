import {
  type Block,
  type DataRequest,
  type Definition,
  type Entity,
  type Indicator,
  indicatorOfOwn,
  MAX_ZONES,
  type Period,
} from '../schema/index.ts';

export type Ask = {
  role: 'main' | 'with' | 'reference';
  /** `id@version`. */
  ref: string;
  /** Undefined: this version is not read yet. */
  indicator: Indicator | undefined;
  /** Without its period nor its entity: they are below, whoever says them. Two blocks that ask the same share it. */
  request: DataRequest;
  period: Period;
  entity: Entity | null;
  /** The author wrote its indicator in the definition: the catalogue never judged it. */
  own: boolean;
};

/** Everything that a block asks for: itself, its other indicators, its reference. */
export function asksOf(
  block: Block,
  { parameters }: Definition,
  indicators: ReadonlyMap<string, Indicator>,
): Ask[] {
  if (block.type !== 'kpi' && block.type !== 'chart' && block.type !== 'table') return [];
  const { data } = block;
  if (data.from === 'table') return [];
  const {
    period = parameters.period,
    entity = parameters.entity,
    with: refs,
    reference,
    ...asked
  } = data.request;
  // A zone left out of a map would look like one without data: they are all asked for, and the rows without a zone.
  if (block.type === 'chart' && block.kind === 'schematic-map' && asked.groupBy.kind === 'dimension')
    asked.groupBy = { ...asked.groupBy, limit: MAX_ZONES + 1 };
  // The one of a single map draws nothing: crossed with every zone, it would take long, and protect more of them.
  if (
    block.type === 'chart' &&
    (block.kind === 'locator-map' || (block.kind === 'schematic-map' && !block.options.multiples))
  )
    asked.splitBy = null;
  const ask = (role: Ask['role'], ref: string, changes: Partial<DataRequest> = {}): Ask => ({
    ...{ role, ref, period, entity },
    ...(data.from === 'own' && ref === data.request.indicator
      ? { indicator: indicatorOfOwn(ref, data.indicator), own: true }
      : { indicator: indicators.get(ref), own: false }),
    request: { ...asked, indicator: ref, with: [], reference: null, ...changes },
  });
  const others = refs.map((ref) => {
    const { measure, date } = indicators.get(ref) ?? {};
    return ask('with', ref, {
      ...{ splitBy: null, spread: false },
      ...(date === null ? { compare: 'none' } : {}),
      // As the choice of a denominator: only what adds up.
      ...(measure?.kind === 'count' || measure?.kind === 'sum' ? {} : { normaliseBy: null }),
    });
  });
  const main = asked.indicator;
  return [
    ask('main', main),
    ...others,
    // Compared with something wider than an entity: without one there is nothing to compare.
    ...(reference !== null && entity ? [ask('reference', main, { reference })] : []),
  ];
}
