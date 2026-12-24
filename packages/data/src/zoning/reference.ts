import type { DataResult, Entity, Zoning } from '@mapstudio/core/schema';

export type EntityRow = {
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

/**
 * The reference is shown beside the entity, and their difference is what the rest of the wider entity holds:
 * 100 minus 97 gives the 3 of the others. `rest`: the same request without the entity, judged like any other.
 * It cannot see other blocks: with 40 and 57 shown elsewhere on the page, 100 gives the same 3.
 */
export const maskedLike = (reference: DataResult, rest: DataResult): DataResult => ({
  ...reference,
  ...(rest.totalMasked ? { total: null, totalMasked: true } : {}),
  ...(rest.previousTotalMasked ? { previousTotal: null, previousTotalMasked: true } : {}),
});
