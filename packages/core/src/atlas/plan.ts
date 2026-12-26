import { formatNumber } from '../charts/numbers.ts';
import { requestsIn } from '../create/requests.ts';
import { type LayerThreshold, ofFewRows, withPageThreshold } from '../disclosure/threshold.ts';
import { type Definition, type Indicator, ownIn } from '../schema/index.ts';

// Null: the data have nothing about it. Its page is there, and the synthesis says so.
export type AtlasEntity = { code: string; name: string; value: number | null };
export type AtlasOrder = { by: 'name' | 'code' } | { by: 'value'; direction: 'asc' | 'desc' };
export type AtlasOptions = {
  order: AtlasOrder;
  summary: boolean;
  index: boolean;
  synthesis: boolean;
  // The one of the values, `id@version`: needed by a synthesis, and by an order by value.
  indicator: string | null;
};
export type AtlasBase = {
  definition: Definition;
  // With the versions that the definition names.
  catalogue: {
    indicators: readonly Pick<
      Indicator,
      'id' | 'version' | 'decimals' | 'disclosureThreshold' | 'source' | 'references' | 'measure'
    >[];
    // Of the whole catalogue: an indicator without a threshold may read a layer that another one protects.
    thresholds: readonly LayerThreshold[];
  };
};
// Lines on one page.
export type AtlasCapacity = { summary: number; index: number; synthesis: number };
export type AtlasPage =
  | { kind: 'cover'; volume: number; volumes: number }
  | { kind: 'summary' | 'index'; rows: readonly { name: string; page: number }[] }
  | {
      kind: 'synthesis';
      rows: readonly { rank: number | null; name: string; value: number | null }[];
      // Those of the indicator. The ranks follow what a reader sees.
      decimals: number;
    }
  | { kind: 'entity'; entity: AtlasEntity };

/** The data have a threshold: no atlas at all, whatever its entities. */
export class AtlasProtected extends RangeError {
  override name = 'AtlasProtected';
}

/**
 * Refuses an atlas that would read data with a threshold, or data that nobody can judge. What hides a small count holds
 * for one page alone (ADR-53): beside the other pages and their total, a subtraction gives it back. Nothing proves the
 * contrary for a whole atlas. Gives the decimals of the values.
 */
function checkIndicators({ definition, catalogue }: AtlasBase, options: AtlasOptions): number {
  const { order, synthesis, indicator } = options;
  if (indicator === null && (synthesis || order.by === 'value'))
    throw new RangeError('the values need their indicator');
  // Its indicator always has a threshold.
  if (ownIn(definition)) throw new AtlasProtected('an atlas cannot show a statistic of its author');
  const read = requestsIn(definition).flatMap(({ indicator, with: others, filter }) =>
    [indicator, ...others].map((ref) => ({ ref, filter })),
  );
  const found = [...(indicator === null ? [] : [{ ref: indicator, filter: null }]), ...read].map(
    ({ ref, filter }) => {
      const one = catalogue.indicators.find(({ id, version }) => `${id}@${version}` === ref);
      if (!one) throw new RangeError(`the catalogue does not have the indicator ${ref}`);
      if (ofFewRows(one, filter, catalogue.thresholds))
        throw new AtlasProtected('an atlas cannot show a few rows beside data that have a threshold');
      return { indicator: one, spread: false };
    },
  );
  if (withPageThreshold(found, catalogue.thresholds).some((one) => one.disclosureThreshold !== null))
    throw new AtlasProtected('an atlas cannot show data that have a threshold');
  return indicator === null ? 0 : (found[0]?.indicator.decimals ?? 0);
}

export const MAX_VOLUME_PAGES = 300;

const alphabet = new Intl.Collator('fr', { numeric: true });
// "9" and "09" are the same number.
const byCode = (a: AtlasEntity, b: AtlasEntity) =>
  alphabet.compare(a.code, b.code) || Number(a.code > b.code) - Number(a.code < b.code);
const byName = (a: AtlasEntity, b: AtlasEntity) => alphabet.compare(a.name, b.name) || byCode(a, b);

type Ranked = { entity: AtlasEntity; rank: number | null };
/** By value, those without one last. One printed figure is one rank, and there the names decide. */
function ranked(entities: readonly AtlasEntity[], direction: 'asc' | 'desc', decimals: number): Ranked[] {
  const sign = direction === 'asc' ? 1 : -1;
  const known = entities.flatMap((entity) =>
    entity.value === null ? [] : [{ entity, value: entity.value }],
  );
  let [rank, before] = [0, ''];
  const list: Ranked[] = known
    .sort((a, b) => sign * (a.value - b.value))
    .map(({ entity, value }, i) => {
      const printed = formatNumber(value, { decimals, unit: '' });
      if (printed !== before) [rank, before] = [i + 1, printed];
      return { entity, rank };
    });
  for (const entity of entities) if (entity.value === null) list.push({ entity, rank: null });
  const last = entities.length + 1;
  return list.sort((a, b) => (a.rank ?? last) - (b.rank ?? last) || byName(a.entity, b.entity));
}

const cut = <T>(rows: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

/**
 * One list for each volume: cover, summary, synthesis, entities, index. Pages are numbered from 1 in each volume.
 * The synthesis, in the first one only, holds every entity: a RangeError if it leaves no room for the rest, if two
 * entities have one code, or if an indicator of the base or of the values is unknown or has a threshold.
 */
export function planAtlas(
  base: AtlasBase,
  entities: readonly AtlasEntity[],
  options: AtlasOptions,
  capacity: AtlasCapacity,
): readonly (readonly AtlasPage[])[] {
  const { order, summary, index, synthesis } = options;
  const decimals = checkIndicators(base, options);
  const count = entities.length;
  if (count === 0) return [];
  // Read twice, by a service that gives its rows in pages.
  if (new Set(entities.map(({ code }) => code)).size < count)
    throw new RangeError('an entity is there twice');
  const ranking = ranked(entities, order.by === 'value' ? order.direction : 'desc', decimals);
  const lines = ranking.map(({ entity: { name, value }, rank }) => ({ rank, name, value }));
  const table: AtlasPage[] = synthesis
    ? cut(lines, capacity.synthesis).map((rows) => ({ kind: 'synthesis', rows, decimals }))
    : [];
  const summaryPages = (size: number) => (summary ? Math.ceil(size / capacity.summary) : 0);
  const indexPages = (size: number) => (index ? Math.ceil(size / capacity.index) : 0);
  // The first volume is the longest: it has the synthesis, and one entity more when the shares are not equal.
  const fits = (size: number) =>
    1 + summaryPages(size) + table.length + size + indexPages(size) <= MAX_VOLUME_PAGES;
  let volumes = 1;
  while (!fits(Math.ceil(count / volumes))) {
    if (volumes >= count) throw new RangeError('the synthesis is longer than a volume');
    volumes++;
  }

  const sorted =
    order.by === 'value'
      ? ranking.map(({ entity }) => entity)
      : entities.toSorted(order.by === 'name' ? byName : byCode);
  let start = 0;
  return Array.from({ length: volumes }, (_, v): AtlasPage[] => {
    const size = Math.floor(count / volumes) + (v < count % volumes ? 1 : 0);
    const own = sorted.slice(start, start + size);
    start += size;
    const middle = v === 0 ? table : [];
    const first = 1 + summaryPages(size) + middle.length + 1;
    const placed = own.map((entity, i) => ({ entity, page: first + i }));
    const pagesOf = (kind: 'summary' | 'index', lines: typeof placed): AtlasPage[] =>
      cut(
        lines.map(({ entity: { name }, page }) => ({ name, page })),
        capacity[kind],
      ).map((rows) => ({ kind, rows }));
    return [
      { kind: 'cover', volume: v + 1, volumes },
      ...(summary ? pagesOf('summary', placed) : []),
      ...middle,
      ...own.map((entity): AtlasPage => ({ kind: 'entity', entity })),
      ...(index
        ? pagesOf(
            'index',
            placed.toSorted((a, b) => byName(a.entity, b.entity)),
          )
        : []),
    ];
  });
}

/** What the service cannot repeat: an atlas has one page for each entity. Null: the page can be repeated. */
export const undrawnIn = ({ pages }: Definition): 'pages' | null => (pages.length > 1 ? 'pages' : null);
export const hasMap = ({ pages }: Definition): boolean =>
  pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map'));
