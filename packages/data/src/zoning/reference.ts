import type { DataResult, Entity, Indicator, Zoning } from '@mapstudio/core/schema';

export type EntityRow = {
  // Empty: it has none. It cannot be chosen, and no data are its own, but it counts in the whole.
  code: string;
  name: string;
  // Code of its entity in the zoning above.
  parent: string | null;
  // By the identifier of each denominator of the zoning.
  denominators: Readonly<Record<string, number | null>>;
};
/** The rows of each zoning, by its identifier. */
export type ZoningRows = ReadonlyMap<string, readonly EntityRow[]>;

/** The zonings to climb from `level` to `above`, which is not in the list. Null: it is not above. */
export function pathTo(level: string, above: string, zonings: readonly Zoning[]): readonly Zoning[] | null {
  const path: Zoning[] = [];
  for (let id: string | undefined = level; id !== above; ) {
    const zoning = zonings.find((one) => one.id === id);
    // The configuration refuses a circle, but this one may come from elsewhere.
    if (!zoning?.parent || path.includes(zoning)) return null;
    path.push(zoning);
    id = zoning.parent.zoning;
  }
  return path;
}

/** The entity that holds this one, at a wider level. Null: there is none, or `level` is null, which is no entity. */
export function broader(
  entity: Entity,
  level: string | null,
  zonings: readonly Zoning[],
  rows: ZoningRows,
): Entity | null {
  const path = level === null ? null : pathTo(entity.level, level, zonings);
  if (level === null || !path?.length) return null;
  let code: string | null = entity.code;
  for (const { id } of path) code = rows.get(id)?.find((row) => row.code === code)?.parent ?? null;
  return code === null ? null : { level, code };
}

/** The rows of the first zoning of `path` that are in this entity of the level that the path leads to. */
export function inside(code: string, path: readonly Zoning[], rows: ZoningRows): readonly EntityRow[] {
  let codes = new Set([code]);
  let found: EntityRow[] = [];
  for (const { id } of path.toReversed()) {
    found = (rows.get(id) ?? []).filter(({ parent }) => parent !== null && codes.has(parent));
    codes = new Set(found.map((row) => row.code));
  }
  return found;
}

/** `own`: the entity, as its block shows it. `rest`: the wider entity without it. */
export type Beside = {
  own: DataResult;
  rest: DataResult;
  // The reference again, judged with the threshold of `closeTo`.
  near: DataResult;
  // Of a rate of counts: the rows of its denominator, in the wider entity and in the rest. Null: another measure.
  all: Rows | null;
  others: Rows | null;
};
type Name = 'total' | 'previousTotal';
export type Rows = Record<Name, number>;

/**
 * Under this, a reference leaves too few cases for what the block masks. With one group of 1 to 4 and at least 5
 * elsewhere, all the cases are possible from 9. A total masked with its groups can be greater: they may all be 4.
 * `groups`: how many the data have, since a block may not show them all.
 */
export function closeTo(threshold: number, own: DataResult, groups: number): number {
  const masked = own.points.filter((point) => point.masked || point.previousMasked).length;
  const most = Math.max(1, groups > own.points.length ? groups : masked);
  return most * (threshold - 1) + threshold;
}

/**
 * Masks the reference when it tells, beside the entity:
 * - what the others hold: 100 minus 97 is 3;
 * - what the block masks, because nobody else is there;
 * - or because few cases are left: 6 is only 1 and 5, since a rest under the threshold would be masked.
 * It cannot see other blocks: with 40 and 57 shown elsewhere on the page, 100 gives the same 3.
 */
export function maskedLike(
  reference: DataResult,
  { own, rest, near, all, others }: Beside,
  { measure, disclosureThreshold }: Pick<Indicator, 'measure' | 'disclosureThreshold'>,
): DataResult {
  /** The reference is then that of the entity. */
  const isAlone = (left: number | null | undefined) =>
    left == null || left === 0 || (measure.kind === 'rate' && left === measure.per);
  /** The rest is too small for the numerator, and for what is left of it: only one case fits. */
  const isTight = (name: Name) => {
    const rate = reference[name];
    if (measure.kind !== 'rate' || !all || !others || rate == null) return false;
    const some = Math.round((rate / measure.per) * all[name]);
    const most = others[name] - (disclosureThreshold ?? 0) + 1;
    return some > most && all[name] - some > most;
  };
  const hides = (name: Name) => {
    const masked = `${name}Masked` as const;
    if (rest[masked] || !own[masked]) return rest[masked];
    // A sum of 0 would say that each part is 0, and so would hiding only that one: they are all hidden.
    if (measure.kind === 'sum' || measure.kind === 'mean') return true;
    return near[masked] || isAlone(rest[name]) || isTight(name);
  };
  return {
    ...reference,
    ...(hides('total') ? { total: null, totalMasked: true } : {}),
    ...(hides('previousTotal') ? { previousTotal: null, previousTotalMasked: true } : {}),
  };
}
