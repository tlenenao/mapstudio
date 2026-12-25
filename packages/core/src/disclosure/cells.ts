// Every number of a page as a cell, and what the cells have in common as equations.
import {
  bucketsOf,
  type DataResult,
  type DayRange,
  type Entity,
  type Indicator,
  layerId,
  previousRange,
  type SimpleMeasure,
} from '../schema/index.ts';

export type Shown = { result: DataResult; indicator: Indicator; entity: Entity | null };
/** A zoning, the one above it, and the code of each entity with that of the one that holds it. */
export type Zones = {
  id: string;
  parent: string | null;
  entities: readonly { code: string; parent: string | null }[];
};

// Where a cell is written. No `series`: in the points; no `point`: the total.
export type Place = {
  block: string;
  series: number | null;
  point: number | null;
  previous: boolean;
  masked: boolean;
  // What it says: one number, and for a rate per inhabitant, that it is more than 0.
  says: readonly Cell[];
  // The rows that it is about: for a rate, those that it is divided by.
  below: Cell;
  // What it says of numbers of rows: the fewest that there are.
  rows: readonly (readonly [Cell, number])[];
  // What it is compared with, which is masked with it.
  compared: Place | null;
};
export type Cell = {
  // Rows and values are counted, sums are added up. Nothing is computed from the others.
  kind: 'count' | 'distinct' | 'sum' | 'other';
  // The one that it counts the rows of.
  layer: string;
  // Undefined: not shown. NaN: shown, divided by a number that readers may find elsewhere.
  value: number | undefined;
  // Masked somewhere on the page.
  hidden: boolean;
  // The fewest rows that it has, for a list that names it.
  least: number;
  // Empty when this one is.
  inside: Cell[];
  // Where it is written, or something that would help to find it.
  places: Place[];
  // Those of a rate or of a mean. `rest`: the rows of the denominator that the numerator leaves out.
  parts: { top: Cell; below: Cell; rest: Cell | null } | null;
};
// The sum of `by` times each cell is 0.
export type Equation = {
  terms: readonly { cell: Cell; by: number }[];
  // The sum of the others.
  total: Cell | null;
  // The rate that it comes from.
  quotient: Cell | null;
};
export type Model = {
  cells: readonly Cell[];
  equations: readonly Equation[];
  // Groups that look like all of them may not be: see `everywhere`.
  isPartial: boolean;
};

export const OTHERS = '__others__';
// The group of the rows that have no code.
const NONE = '__none__';

// By field: its value, or all the values but these.
type Where = ReadonlyMap<string, string | readonly string[]>;
type Slot = { layer: string; from: string; range: DayRange | null; where: Where };
type Line = {
  slot: Slot;
  measure: SimpleMeasure;
  field: string;
  named: Map<string, Cell>;
  others: Map<Cell, readonly string[]>;
  // The names in each block that names every group: the others have nothing.
  lists: ReadonlySet<string>[];
};
// What one point of a grouping keeps of the rows. Null: a period that is not known.
type Part = { range: DayRange } | { field: string; value: string | readonly string[] } | null;

const EQUAL = /^([A-Za-z_][\w.]*)\s*=\s*(?:'((?:[^']|'')*)'|(-?\d+))$/;
// ponytail: more conditions than this are read as one, since each of them doubles the totals to look at.
const MAX_CONDITIONS = 3;
// ponytail: with more groups, those that a block does not name are not looked for in its period, to keep pages quick.
const MAX_ALIKE = 12;
/** Conditions are only compared as texts, but `field = 'value'` is also the group of this value. */
function conditionsOf(texts: readonly (string | undefined)[]): Where {
  const all = texts.flatMap((text) => {
    if (!text) return [];
    const parts = /\bor\b|\bbetween\b|\(/i.test(text) ? [text] : text.split(/\s+and\s+/i);
    // " AND " was in a value.
    return (parts.some((part) => part.split("'").length % 2 === 0) ? [text] : parts).map((part) =>
      part.trim(),
    );
  });
  const unique = [...new Set(all)].sort();
  const kept = unique.length > MAX_CONDITIONS ? [unique.join(' AND ')] : unique;
  const where = new Map<string, string>();
  for (const text of kept) {
    const [, field, word, number] = EQUAL.exec(text) ?? [];
    if (field && !where.has(field)) where.set(field, word?.replaceAll("''", "'") ?? (number as string));
    else where.set(text, 'true');
  }
  return where;
}

/** Null: no row can be in both. */
function restrict(slot: Slot, part: Exclude<Part, null>): Slot | null {
  if ('range' in part) {
    if (!slot.range) return slot;
    const from = [slot.range.from, part.range.from].sort()[1] as string;
    const to = firstDay(slot.range.to, part.range.to);
    return from > to ? null : { ...slot, range: { from, to } };
  }
  const { field, value } = part;
  // "Others", without any group beside them, are everything.
  if (value.length === 0 && typeof value !== 'string') return slot;
  const known = slot.where.get(field);
  const excludes = (some: string | readonly string[], one: string | readonly string[]) =>
    typeof some !== 'string' && typeof one === 'string' && some.includes(one);
  if (known === undefined) return { ...slot, where: new Map(slot.where).set(field, value) };
  if (typeof known === 'string' && typeof value === 'string') return known === value ? slot : null;
  if (excludes(known, value) || excludes(value, known)) return null;
  return typeof known === 'string' ? slot : { ...slot, where: new Map(slot.where).set(field, value) };
}
const without = ({ where, ...slot }: Slot, field: string): Slot => {
  const rest = new Map(where);
  rest.delete(field);
  return { ...slot, where: rest };
};

const isAdditive = ({ kind }: SimpleMeasure) => kind === 'count' || kind === 'sum';
const measureId = (measure: SimpleMeasure) =>
  [
    measure.kind,
    'field' in measure ? measure.field : '',
    measure.kind === 'percentile' ? measure.percentile : '',
  ].join(' ');
const texts = new WeakMap<Where, string>();
function whereId({ from, where }: Slot): string {
  const text = texts.get(where) ?? JSON.stringify([...where].sort(([a], [b]) => (a < b ? -1 : 1)));
  texts.set(where, text);
  return `${from} ${text}`;
}
const rangeId = ({ range }: Slot) => (range ? `${range.from}/${range.to}` : '');

const firstDay = (a: string, b: string) => [a, b].sort()[0] as string;
const DAY = 86_400_000;
const dayAt = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);

/** The days compared with those of a result. Those of a period under way are only known from the result. */
function comparedRange({ period, compare, previousPeriod }: DataResult): DayRange | null {
  if (!period || compare === 'none') return null;
  return previousPeriod ?? previousRange(period, compare);
}

/** What is left of 0.142857…: 1 and 7. Null: not a fraction of two counts. */
export function fractionOf(value: number): [number, number] | null {
  let [low, high] = [
    [0, 1],
    [1, 0],
  ] as [[number, number], [number, number]];
  // What the last digits of the value leave in doubt.
  const doubt = 1e-14 * Math.max(1, value);
  let rest = value;
  for (let i = 0; i < 40; i++) {
    const whole = Math.floor(rest + 1e-9);
    const next: [number, number] = [whole * high[0] + low[0], whole * high[1] + low[1]];
    if (next[1] > 1e6) return null;
    [low, high] = [high, next];
    // Two fractions with such denominators may be as near: neither is sure.
    if (2 * next[1] ** 2 * doubt >= 1) return null;
    if (Math.abs(next[0] / next[1] - value) <= doubt) return next;
    rest = 1 / (rest - whole);
  }
  return null;
}

/** Zeros are shown, except in a table of two groupings. */
const rowsHidden = ({ series, below }: Pick<Place, 'series' | 'below'>): Place['rows'] =>
  series === null ? [[below, 1]] : [];

/** The model once these are masked. The lists of groups stay, even with their total masked: this is safe. */
export function hide({ cells, equations, isPartial }: Model, places: Iterable<Place>): Model {
  const all = [...places].flatMap((place) => (place.compared ? [place, place.compared] : [place]));
  for (const place of all) {
    place.masked = true;
    place.rows = rowsHidden(place);
  }
  const isSaid = (cell: Cell) => cell.places.some(({ masked, says }) => !masked && says.includes(cell));
  for (const { says } of all)
    for (const cell of says) {
      cell.hidden = true;
      if (!isSaid(cell)) cell.value = undefined;
    }
  return { cells, equations: equations.filter(({ quotient }) => !quotient || isSaid(quotient)), isPartial };
}

/**
 * `blocks` in the order of their identifiers, so that the result does not depend on that of the page. `everywhere`:
 * each row is in one of the entities of each zoning, and in one of the columns of a table that shows no cell; those
 * that are in no zone are in no region.
 */
export function modelOf(
  blocks: readonly (readonly [id: string, Shown])[],
  zonings: readonly Zones[] = [],
  everywhere = false,
): Model {
  const above = aboveOf(everywhere ? zonings.map(withNone) : zonings);
  const codesOf = new Map(zonings.map(({ id, entities }) => [id, entities.map(({ code }) => code)]));
  let isPartial = false;
  // The same, and the zones that a block lists inside its entity, when the tables do not tell.
  const holders = aboveOf(everywhere ? zonings.map(withNone) : zonings);
  // By layer, then by field: the zoning whose codes it holds.
  const levels = new Map<string, Map<string, string>>();
  const count: SimpleMeasure = { kind: 'count' };
  const cells = new Map<string, Cell>();
  const equations: Equation[] = [];
  const lines = new Map<string, Line>();
  // The periods of each population.
  const spans = new Map<string, { slot: Slot; measure: SimpleMeasure; ranges: Map<string, DayRange> }>();

  // The conditions of each count, and the groups of rows that are counted.
  const populations = new Map<string, Slot>();
  const counted: Slot[] = [];
  const added: { measure: SimpleMeasure; slot: Slot }[] = [];

  function newCell(id: string, { layer }: Slot, kind: Cell['kind'], parts: Cell['parts'] = null): Cell {
    const cell: Cell = {
      kind,
      layer,
      value: undefined,
      hidden: false,
      least: 0,
      inside: [],
      places: [],
      parts,
    };
    cells.set(id, cell);
    return cell;
  }
  const cellId = (measure: SimpleMeasure, slot: Slot) =>
    `${measureId(measure)} ${rangeId(slot)} ${whereId(slot)}`;
  const kindOf = ({ kind }: SimpleMeasure): Cell['kind'] =>
    kind === 'count' || kind === 'distinct' || kind === 'sum' ? kind : 'other';
  const levelIn = ({ from }: Slot, field: string) => levels.get(from)?.get(field) ?? '';
  const isHeld = (slot: Slot, field: string, code: string, wider: string, holder?: string) => {
    const found = holders.get(levelIn(slot, field))?.get(levelIn(slot, wider))?.get(code);
    return found !== undefined && (holder === undefined || found === holder);
  };
  /** A zone inside a larger one is the same zone alone: the field of the larger one, and that of the zone. */
  function widerIn(slot: Slot): { field: string; code: string; wider: string } | null {
    for (const [field, code] of slot.where)
      for (const [wider, holder] of slot.where)
        if (
          typeof code === 'string' &&
          typeof holder === 'string' &&
          isHeld(slot, field, code, wider, holder)
        )
          return { field, code, wider };
    return null;
  }
  /** Every cell and every line has a single name: that of the zone alone. */
  function alone(slot: Slot): Slot {
    const found = slot.where.size > 1 ? widerIn(slot) : null;
    return found ? alone(without(slot, found.wider)) : slot;
  }
  function cellAt(measure: SimpleMeasure, slot: Slot): Cell {
    const found = slot.where.size > 1 ? widerIn(slot) : null;
    if (found) {
      const cell = cellAt(measure, without(slot, found.wider));
      // The zone is also one of those of the larger one.
      if (isAdditive(measure)) join(measure, without(slot, found.field), found.field, found.code, cell);
      return cell;
    }
    const id = cellId(measure, slot);
    const known = cells.get(id);
    if (known) return known;
    const cell = newCell(id, slot, kindOf(measure));
    if (!isAdditive(measure)) return cell;
    if (measure.kind === 'count') counted.push(slot);
    added.push({ measure, slot });
    if (slot.range) {
      const name = `${measureId(measure)} ${whereId(slot)}`;
      const span = spans.get(name) ?? { slot, measure, ranges: new Map() };
      spans.set(name, span);
      span.ranges.set(rangeId(slot), slot.range);
    }
    for (const [field, value] of slot.where) join(measure, without(slot, field), field, value, cell);
    return cell;
  }
  const lineId = (measure: SimpleMeasure, slot: Slot, field: string) =>
    JSON.stringify([field, cellId(measure, slot)]);
  /** The groups of one field, among the rows of `slot`. */
  function lineOf(measure: SimpleMeasure, within: Slot, field: string): Line {
    const slot = alone(within);
    const id = lineId(measure, slot, field);
    const known = lines.get(id);
    if (known) return known;
    const line: Line = { slot, measure, field, named: new Map(), others: new Map(), lists: [] };
    lines.set(id, line);
    cellAt(measure, slot);
    return line;
  }
  function join(
    measure: SimpleMeasure,
    slot: Slot,
    field: string,
    value: string | readonly string[],
    cell: Cell,
  ) {
    const line = lineOf(measure, slot, field);
    if (typeof value === 'string') line.named.set(value, cell);
    else line.others.set(cell, value);
  }
  /** These groups are all of them. */
  function complete(measure: SimpleMeasure, slot: Slot, field: string, lists: Line['lists']) {
    // Not what holds a zone: it has a single one, which says nothing more.
    if ([...slot.where].some(([one, code]) => typeof code === 'string' && isHeld(slot, one, code, field)))
      return;
    const line = lineOf(measure, slot, field);
    line.lists.push(...lists);
    for (const list of lists)
      for (const key of list) {
        const part = restrict(line.slot, { field, value: key });
        if (part && !line.named.has(key)) cellAt(measure, part);
      }
  }

  for (const [, { indicator, entity }] of blocks) {
    const from = fromOf(indicator);
    const levelOf = levels.get(from) ?? new Map<string, string>();
    levels.set(from, levelOf);
    for (const [id, field] of Object.entries(indicator.entityFields)) levelOf.set(field, id);
    for (const { field, zoning } of indicator.dimensions) if (zoning) levelOf.set(field, zoning);
    if (entity) levelOf.set(entityFieldOf(indicator, entity), entity.level);
  }
  for (const [, { result, indicator, entity }] of blocks)
    for (const [by, keys] of [
      [result.grouping, result.points.map(({ key }) => key)],
      [result.split, (result.series ?? []).map(({ key }) => key)],
    ] as const) {
      const zoning =
        by?.kind === 'dimension' && indicator.dimensions.find(({ id }) => id === by.dimension)?.zoning;
      if (!zoning || !entity || zoning === entity.level) continue;
      // Without their tables, the zones of a list are supposed to be inside the entity of the block.
      if (above.has(zoning) && above.has(entity.level)) continue;
      const wider = holders.get(zoning) ?? new Map<string, Map<string, string>>();
      holders.set(zoning, wider);
      const codes = wider.get(entity.level) ?? new Map<string, string>();
      wider.set(entity.level, codes);
      for (const key of keys) if (key !== OTHERS) codes.set(key, entity.code);
    }

  for (const [block, { result, indicator, entity }] of blocks) {
    const { measure } = indicator;
    const layer = layerId(indicator.source.layerUrl);
    const from = fromOf(indicator);
    const compared = comparedRange(result);
    // Divided by a number of the zoning.
    const isNormalised = result.additivity === 'ratio' && isAdditive(measure as SimpleMeasure);
    const isHiddenWhole =
      result.totalMasked === true &&
      [result.points, ...(result.series ?? []).map(({ points }) => points)].every((points) =>
        points.every(({ masked }) => masked),
      );

    // With too many small columns, only some of them are named, and no cell is shown. Those that only the year before
    // has are left out when all of its cells are hidden. A reader may suppose the reverse.
    const isCut = (previous: boolean) =>
      result.series?.every(({ points }) =>
        points.every(({ masked, previousMasked }) => masked || (previous && previousMasked)),
      ) === true;

    // Every point of a grouping, then of the same in the period compared.
    type Axis = { parts: readonly (readonly [Part, Part])[]; field: string | null };
    function axisOf(by: DataResult['grouping'], keys: readonly string[]): Axis {
      if (by.kind === 'time') {
        const [now, before] = [result.period, compared].map((range) =>
          range ? bucketsOf(range, by.unit) : [],
        );
        const parts = keys.map((key): [Part, Part] => {
          const rank = now?.findIndex((bucket) => bucket.key === key) ?? -1;
          // Periods are compared by rank.
          const [range, other] = [now?.[rank], before?.[rank]];
          return [range ? { range } : null, other ? { range: other } : null];
        });
        return { parts, field: null };
      }
      if (by.kind === 'none') return { parts: [], field: null };
      const dimension = indicator.dimensions.find(({ id }) => id === by.dimension);
      const field = dimension?.field ?? by.dimension;
      const names = keys.filter((key) => key !== OTHERS).sort();
      const parts = keys.map((key): [Part, Part] => {
        const part = { field, value: key === OTHERS ? names : key };
        return [part, part];
      });
      return { parts, field };
    }
    for (const simple of measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure]) {
      const all = { layer, from, range: null, where: conditionsOf([indicator.where, simple.where]) };
      populations.set(whereId(all), all);
    }
    const rows = axisOf(
      result.grouping,
      result.points.map(({ key }) => key),
    );
    const columns =
      result.split &&
      axisOf(
        result.split,
        (result.series ?? []).map(({ key }) => key),
      );

    const entityField = entity && entityFieldOf(indicator, entity);
    function slotOf(simple: SimpleMeasure, previous: boolean, parts: readonly Part[]): Slot | null {
      const range = previous ? compared : result.period;
      if (previous && !range) return null;
      let slot: Slot | null = { layer, from, range, where: conditionsOf([indicator.where, simple.where]) };
      const all = entity && entityField ? [{ field: entityField, value: entity.code }, ...parts] : parts;
      for (const part of all) slot = slot && part && restrict(slot, part);
      return slot;
    }
    const isNamed = rows.field !== null && result.points.length > 0;
    type At = Omit<Place, 'says' | 'below' | 'rows' | 'compared'>;
    function put(at: At, value: number | null, parts: readonly Part[]): Place | null {
      const simples = measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure];
      const slots = simples.map((simple) => {
        const slot = slotOf(simple, at.previous, parts);
        return slot && alone(slot);
      });
      const [slot, slotBelow = slot] = slots;
      if (!slot || !slotBelow) return null;
      const [first, below = count] = simples as [SimpleMeasure, SimpleMeasure?];
      const main = cellAt(first, slot);
      // Nothing else is shown of rows whose number is hidden.
      const needs = new Set([main, cellAt(count, slot)]);
      let own = main;
      if (measure.kind === 'rate' || measure.kind === 'mean') {
        const over = cellAt(below, slotBelow);
        needs.add(over).add(cellAt(count, slotBelow));
        const top = measure.kind === 'mean' ? cellAt({ kind: 'sum', field: measure.field }, slot) : main;
        needs.add(top);
        const id = `${measure.kind === 'rate' ? `rate ${measure.per}` : 'mean'} ${cellId(first, slot)} / ${cellId(below, slotBelow)}`;
        own =
          cells.get(id) ??
          newCell(id, slot, 'other', { top, below: over, rest: restOf(top, over, slot, slotBelow) });
        if (own.parts?.rest) needs.add(own.parts.rest);
        if (!at.masked) addRate(own, value);
      } else if (isNormalised) {
        const id = `${result.unit} ${cellId(first, slot)}`;
        own = cells.get(id) ?? newCell(id, slot, 'other');
        if (value !== null) main.value ??= value === 0 ? 0 : Number.NaN;
      }
      needs.add(own);
      const under = cellAt(count, slotBelow);
      const rows = at.masked
        ? rowsHidden({ series: at.series, below: under })
        : rowsShown(value, at.series !== null, cellAt(count, slot), under, own.parts?.rest);
      const place: Place = {
        ...{ ...at, says: isNormalised ? [own, main] : [own] },
        ...{ below: under, rows, compared: null },
      };
      for (const cell of needs) cell.places.push(place);
      if (at.masked) {
        for (const cell of place.says) cell.hidden = true;
        return place;
      }
      // No sum, which is not a sum of 0: there is nothing to add up. A list only names what has rows, even without values.
      const isSum = measure.kind === 'sum' || measure.kind === 'percentile';
      if (value === null && isSum && !isNormalised && !rated.has(own) && !(isNamed && !compared)) {
        rated.add(own);
        equations.push({ terms: [{ cell: under, by: 1 }], total: null, quotient: own });
      }
      const shown = value ?? (own.kind === 'sum' ? 0 : undefined);
      if (own.value === undefined || Number.isNaN(own.value)) own.value = shown;
      return place;
    }
    /**
     * What a number says of its rows, of those that it is divided by, and of the rest of them. With fewer rows than the
     * threshold, it would be hidden.
     */
    function rowsShown(
      value: number | null,
      isCrossed: boolean,
      all: Cell,
      below: Cell,
      rest?: Cell | null,
    ): Place['rows'] {
      // Counts are cells, and say it themselves.
      if (value === null || (measure.kind === 'count' && !isNormalised)) return [];
      const least = indicator.disclosureThreshold ?? 1;
      if (value !== 0)
        return [
          [all, measure.kind === 'distinct' ? Math.max(value, least) : least],
          ...(all === below ? [] : [[below, least] as const]),
          ...(rest && value !== (measure.kind === 'rate' && measure.per) ? [[rest, least] as const] : []),
        ];
      // A table of two groupings writes 0 for no sum at all.
      const isNone =
        measure.kind === 'sum' ? isCrossed : measure.kind === 'count' || measure.kind === 'distinct';
      return isNone ? [] : [[below, least]];
    }
    /** Null, unless both terms count rows and the numerator only adds conditions. */
    function restOf(top: Cell, below: Cell, slot: Slot, slotBelow: Slot): Cell | null {
      const isShare =
        measure.kind === 'rate' &&
        top !== below &&
        [top, below].every(({ kind }) => kind === 'count') &&
        [...slotBelow.where].every(([field, one]) => isSame(slot.where.get(field), one));
      if (!isShare) return null;
      const id = `rest ${cellId(measure.numerator, slot)} / ${cellId(measure.denominator, slotBelow)}`;
      const known = cells.get(id);
      if (known) return known;
      const rest = newCell(id, slot, 'count');
      const terms = [
        { cell: below, by: -1 },
        { cell: top, by: 1 },
        { cell: rest, by: 1 },
      ];
      equations.push({ terms, total: below, quotient: null });
      return rest;
    }
    const rated = new Set<Cell>();
    function addRate(quotient: Cell, value: number | null): void {
      if (!quotient.parts) return;
      const { top, below } = quotient.parts;
      const counts = top.kind === 'count' && below.kind === 'count';
      if (rated.has(quotient) || top === below) return;
      rated.add(quotient);
      if (value === null) {
        // Divided by zero.
        if (below.kind === 'count')
          equations.push({ terms: [{ cell: below, by: 1 }], total: null, quotient });
        return;
      }
      const ratio = measure.kind === 'rate' ? value / measure.per : value;
      // The mean of three whole numbers is a number of thirds.
      const isFraction = counts || measure.kind === 'mean';
      const [size, all] = (isFraction && fractionOf(Math.abs(ratio))) || [Math.abs(ratio), 1];
      const some = ratio < 0 ? -size : size;
      equations.push({
        // A rate of 0 says nothing of its denominator.
        terms: [{ cell: top, by: all }, ...(some === 0 ? [] : [{ cell: below, by: -some }])],
        total: null,
        quotient,
      });
    }

    function putPoints(
      points: DataResult['points'],
      series: number | null,
      by: readonly [Part, Part] | null,
    ) {
      points.forEach((one, point) => {
        const part = rows.parts[point] as readonly [Part, Part];
        const at = { block, series, point };
        const partsOf = (rank: 0 | 1) => (by ? [part[rank], by[rank]] : [part[rank]]);
        const masked = one.masked === true;
        const now = put({ ...at, previous: false, masked }, one.value, partsOf(0));
        // Without any row, there is no mean. A masked point lost its comparison, that may be small: all are protected.
        if (masked ? result.compare !== 'none' : one.previous !== undefined || one.previousMasked) {
          const before = put(
            { ...at, previous: true, masked: masked || one.previousMasked === true },
            one.previous ?? null,
            partsOf(1),
          );
          if (now) now.compared = before;
        }
      });
    }
    const at = { block, series: null, point: null };
    const now = put({ ...at, previous: false, masked: result.totalMasked === true }, result.total, []);
    if (result.previousTotalMasked || result.previousTotal !== undefined) {
      const before = put(
        { ...at, previous: true, masked: result.previousTotalMasked === true },
        result.previousTotal ?? null,
        [],
      );
      if (now) now.compared = before;
    }
    putPoints(result.points, null, null);
    result.series?.forEach(({ points }, series) => {
      putPoints(points, series, columns?.parts[series] as readonly [Part, Part]);
    });

    // A list only names what has rows, in one of the two periods. « Others » are two groups or more.
    const rowsOf = (part: Part, previous: boolean) => {
      const slot = slotOf(measure.kind === 'rate' ? measure.denominator : measure, previous, [part]);
      return slot && cellAt(count, alone(slot));
    };
    const leastOf = (part: Part) => (part && 'value' in part && typeof part.value !== 'string' ? 2 : 1);
    if (!compared)
      for (const { field, parts } of columns ? [rows, columns] : [rows])
        for (const [part] of field === null ? [] : parts) {
          const cell = rowsOf(part, false);
          if (cell) cell.least = Math.max(cell.least, leastOf(part));
        }
    else if (columns && columns.field !== null)
      result.series?.forEach(({ points }, series) => {
        // The points of a list tell it themselves.
        if (points.some(({ value, previous }) => value || previous)) return;
        const [part] = columns.parts[series] as readonly [Part, Part];
        const both = [rowsOf(part, false), rowsOf(part, true)].flatMap((cell) => cell ?? []);
        const slot = { layer, from, range: null, where: new Map() };
        const [one, more] = ['one', 'more'].map((name) =>
          newCell(`${name} ${JSON.stringify([block, series])}`, slot, 'other'),
        ) as [Cell, Cell];
        one.value = leastOf(part);
        const terms = [
          ...both.map((cell) => ({ cell, by: 1 })),
          { cell: more, by: -1 },
          { cell: one, by: -1 },
        ];
        equations.push({ terms, total: null, quotient: null });
      });

    // With neither "others" nor everything hidden, every group is named.
    if (isHiddenWhole) continue;
    // A group without rows is in no list, whatever the list says of the others.
    const terms = (measure.kind === 'rate' ? [measure.numerator, measure.denominator] : [measure]).flatMap(
      (simple): SimpleMeasure[] => {
        const { kind, where } = simple;
        const rows: SimpleMeasure = where === undefined ? count : { kind: 'count', where };
        if (kind === 'sum') return [simple, rows];
        return kind === 'mean' ? [{ ...simple, kind: 'sum' }, rows] : [rows];
      },
    );
    const completeIn = (axis: Axis, inside: readonly Part[], previous: boolean) => {
      // Something may be left out of the list, and then of the total too.
      if (previous ? result.previousTotalMasked : result.totalMasked) return;
      const { field, parts } = axis;
      if (field === null || parts.some(([part]) => part && 'value' in part && typeof part.value !== 'string'))
        return;
      for (const simple of terms) {
        const slot = slotOf(simple, previous, inside);
        if (!slot || slot.where.has(field)) continue;
        const names = parts.flatMap(([part]) => (part && 'value' in part ? [part.value as string] : []));
        // A masked point no longer has the one that it was compared with: this names it too.
        complete(simple, slot, field, [new Set(names)]);
      }
    };
    for (const [rank, previous] of [false, true].entries()) {
      if (previous && !compared) continue;
      completeIn(rows, [], previous);
      if (!columns) continue;
      for (const part of columns.parts) completeIn(rows, [part[rank] as Part], previous);
      // No column is named at all.
      if (result.seriesMasked) continue;
      if (isCut(previous) && !everywhere) {
        isPartial = true;
        continue;
      }
      completeIn(columns, [], previous);
      for (const part of rows.parts) completeIn(columns, [part[rank] as Part], previous);
    }
  }

  // Where there are no repairs there are no failures, and a list of all the repairs has all the failures: they are
  // cells too, even when no block shows them.
  const has = (where: Where, part: Where) =>
    [...part].every(([field, value]) => isSame(where.get(field), value));
  const parts = [...populations.values()].flatMap((wide) =>
    [...populations.values()]
      .filter(
        ({ from, where }) => from === wide.from && where.size > wide.where.size && has(where, wide.where),
      )
      .map(({ where }) => ({ wide, more: [...where].filter(([field]) => !wide.where.has(field)) })),
  );
  const within = (slot: Slot): Slot[] =>
    parts
      .filter(
        ({ wide, more }) =>
          wide.from === slot.from &&
          has(slot.where, wide.where) &&
          !more.some(([field]) => slot.where.has(field)),
      )
      .map(({ more }) => ({ ...slot, where: new Map([...slot.where, ...more]) }));
  for (const slot of [...counted]) for (const part of within(slot)) cellAt(count, part);
  for (const { slot, measure, field, lists } of [...lines.values()])
    if (lists.length > 0 && measure.kind === 'count')
      for (const part of within(slot)) if (!part.where.has(field)) complete(count, part, field, lists);

  // A larger zone is the sum of those that it holds.
  const childrenOf = new Map<string, Set<string>>();
  const siblings = (measure: SimpleMeasure, slot: Slot, field: string) =>
    `${measureId(measure)} ${field} ${whereId(without(slot, field))}`;
  for (const { measure, slot } of above.size > 0 ? added : [])
    for (const [field, code] of slot.where) {
      if (typeof code !== 'string' || !above.has(levels.get(slot.from)?.get(field) ?? '')) continue;
      const id = siblings(measure, slot, field);
      childrenOf.set(id, (childrenOf.get(id) ?? new Set()).add(code));
    }
  // Those that this adds are looked at in turn.
  let looked = 0;
  function addZones(): void {
    const isCrossed = added.some(({ slot }) => slot.where.size > 1);
    for (; childrenOf.size > 0 && looked < added.length; looked++) {
      const { measure, slot } = added[looked] as (typeof added)[number];
      for (const [field, code] of slot.where)
        for (const [narrow, level] of levels.get(slot.from) ?? []) {
          // When a larger zone is shown, maybe for other days, what holds this one is apart from it, or is it.
          const outer = typeof code === 'string' && above.get(levelIn(slot, field))?.get(level)?.get(code);
          const beside = without(slot, field);
          if (outer && !slot.where.has(narrow) && childrenOf.has(siblings(measure, beside, narrow)))
            cellAt(measure, { ...beside, where: new Map(beside.where).set(narrow, outer) });
          const holders = above.get(level)?.get(levelIn(slot, field));
          if (!holders || typeof code !== 'string' || slot.where.has(narrow)) continue;
          const shown = childrenOf.get(siblings(measure, beside, narrow)) ?? new Set();
          const all = [...holders].flatMap(([one, holder]) => (holder === code ? [one] : []));
          let inside = new Set(all.filter((one) => shown.has(one)));
          if (inside.size === 0) continue;
          // Those that no block names limit the others, by what they have of each type.
          if (isCrossed && all.length <= MAX_ALIKE) inside = new Set(all);
          for (const child of inside) {
            const where = new Map(beside.where).set(narrow, child);
            join(measure, slot, narrow, child, cellAt(measure, { ...beside, where }));
          }
          const isListed = lines.get(lineId(measure, beside, narrow))?.lists.length;
          if (isListed || inside.size === all.length) lineOf(measure, slot, narrow).lists.push(inside);
        }
    }
  }
  addZones();

  // What a period leaves to one group limits this group in the others: the same few are named in each.
  const alike = Map.groupBy(
    lines.values(),
    ({ slot, measure, field }) => `${measureId(measure)} ${field} ${whereId(slot)}`,
  );
  for (const some of alike.values()) {
    const names = new Set(some.flatMap(({ named }) => [...named.keys()]));
    if (some.length === 1 || names.size > MAX_ALIKE) continue;
    for (const { slot, measure, field, named } of some)
      for (const key of names)
        if (!named.has(key)) cellAt(measure, { ...slot, where: new Map(slot.where).set(field, key) });
  }

  // A period is the sum of the shortest ones that the page cuts it into. The most detailed populations first:
  // each period that they add is one for the totals too.
  for (let size = Math.max(0, ...[...spans.values()].map(({ slot }) => slot.where.size)); size >= 0; size--)
    for (const { slot, measure, ranges } of [...spans.values()]) {
      if (slot.where.size !== size || ranges.size === 1) continue;
      const all = [...ranges.values()];
      const starts = [...new Set(all.flatMap(({ from, to }) => [from, dayAt(to, 1)]))].sort();
      for (const range of all) {
        const inside = starts.filter((day) => day > range.from && day <= range.to);
        if (inside.length === 0) continue;
        const total = cellAt(measure, { ...slot, range });
        const parts = [range.from, ...inside].map((from, i) => {
          const to = inside[i] === undefined ? range.to : dayAt(inside[i], -1);
          return { cell: cellAt(measure, { ...slot, range: { from, to } }), by: 1 };
        });
        equations.push({ terms: [{ cell: total, by: -1 }, ...parts], total, quotient: null });
      }
    }

  // The larger zones have new periods.
  addZones();

  for (const { slot, measure, field, named, others } of [...lines.values()])
    for (const key of [...others.values()].flat())
      if (!named.has(key))
        named.set(key, cellAt(measure, { ...slot, where: new Map(slot.where).set(field, key) }));
  // A group without rows is named in the sums too: what they leave out does not have it.
  for (const { slot, measure, field, named } of [...lines.values()])
    if (measure.kind === 'sum')
      for (const [key, { value }] of lines.get(lineId(count, slot, field))?.named ?? [])
        if (value === 0 && !named.has(key))
          named.set(key, cellAt(measure, { ...slot, where: new Map(slot.where).set(field, key) }));
  if (
    !everywhere &&
    [...lines.values()].some(({ slot, field, named }) => named.has(NONE) && above.has(levelIn(slot, field)))
  )
    isPartial = true;
  // The counts first, and the widest: what they have no rows for is empty everywhere.
  const rests = new Map<Line, Cell>();
  const sorted = [...lines.values()].sort(
    (a, b) =>
      a.slot.where.size - b.slot.where.size ||
      Number(b.measure.kind === 'count') - Number(a.measure.kind === 'count'),
  );
  for (const line of sorted) {
    const { slot, measure, field, named, others, lists } = line;
    const wider = [slot, ...[...slot.where.keys()].map((one) => without(slot, one))].flatMap((one) => {
      const found = lines.get(lineId(count, one, field));
      return found && found !== line && [...found.named.keys()].every((key) => named.has(key)) ? [found] : [];
    });
    if (lists.length === 0 && wider.some((one) => one.lists.length > 0)) lists.push(new Set(named.keys()));
    const rest = { ...slot, where: new Map(slot.where).set(field, [...named.keys()].sort()) };
    const restId = cellId(measure, rest);
    const codes = lists.length > 0 ? undefined : codesOf.get(levelIn(slot, field));
    const isEvery = codes !== undefined && codes.length > 0 && codes.every((code) => named.has(code));
    if (isEvery && !everywhere) isPartial = true;
    const isWhole = lists.length > 0 || (isEvery && everywhere);
    const outside = isWhole ? null : (cells.get(restId) ?? newCell(restId, slot, kindOf(measure)));
    if (outside) {
      rests.set(line, outside);
      for (const one of wider) rests.get(one)?.inside.push(outside);
    }
    const add = (total: Cell, excluded: readonly string[]) => {
      const parts = [...named].filter(([key]) => !excluded.includes(key)).map(([, cell]) => cell);
      if (outside) parts.push(outside);
      if (parts.includes(total)) return;
      const terms = [{ cell: total, by: -1 }, ...parts.map((cell) => ({ cell, by: 1 }))];
      equations.push({ terms, total, quotient: null });
    };
    for (const [key, cell] of named)
      if (lists.some((list) => !list.has(key)))
        equations.push({ terms: [{ cell, by: 1 }], total: null, quotient: null });
    add(cellAt(measure, slot), []);
    for (const [cell, excluded] of others) add(cell, excluded);
  }
  // What a wider list leaves out has the groups that only a narrower one names, and what this one leaves out too.
  for (const line of sorted) {
    const { slot, measure, field, named } = line;
    if (measure.kind !== 'count' || cellAt(measure, slot).value === 0) continue;
    const wider = [...slot.where].flatMap(([one, code]) => {
      const beside = without(slot, one);
      const holders = [...(levels.get(slot.from) ?? [])].flatMap(([wide, level]) => {
        const holder = typeof code === 'string' && above.get(levelIn(slot, one))?.get(level)?.get(code);
        return holder ? [{ ...beside, where: new Map(beside.where).set(wide, holder) }] : [];
      });
      return [beside, ...holders];
    });
    const isOfZones =
      levelIn(slot, field) !== '' && [...slot.where.keys()].every((one) => levelIn(slot, one) === '');
    for (const one of wider) {
      const found = lines.get(lineId(count, one, field));
      const all = found && rests.get(found);
      if (!all) continue;
      const parts = [...named].flatMap(([key, cell]) => (found.named.has(key) ? [] : [cell]));
      const outside = rests.get(line);
      // Groups that no block shows would only link others: a page has many of them.
      if (parts.length === 0 && !isOfZones) continue;
      if (outside && [...found.named.keys()].every((key) => named.has(key))) parts.push(outside);
      if (parts.length === 0 || parts.includes(all)) continue;
      parts.push(newCell(`more ${lineId(count, slot, field)} ${cellId(count, one)}`, slot, 'count'));
      const terms = [{ cell: all, by: -1 }, ...parts.map((cell) => ({ cell, by: 1 }))];
      equations.push({ terms, total: all, quotient: null });
    }
  }
  // Without rows, the sum of their values is 0.
  for (const { measure, slot } of added)
    if (measure.kind === 'sum')
      cells.get(cellId(count, slot))?.inside.push(cells.get(cellId(measure, slot)) as Cell);
  return { cells: [...cells.values()], equations, isPartial };
}

const isSame = (a: string | readonly string[] | undefined, b: string | readonly string[]) =>
  a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

const fromOf = ({ source, date }: Indicator) =>
  JSON.stringify([layerId(source.layerUrl), date?.field ?? null]);
const entityFieldOf = ({ entityFields }: Indicator, { level }: Entity): string =>
  Object.hasOwn(entityFields, level) ? (entityFields[level] as string) : level;

const withNone = (zones: Zones): Zones =>
  zones.parent ? { ...zones, entities: [...zones.entities, { code: NONE, parent: NONE }] } : zones;
/** By zoning, then by each one above it: the code of the entity that holds each of its own. */
function aboveOf(zonings: readonly Zones[]): Map<string, Map<string, Map<string, string>>> {
  const above = new Map<string, Map<string, Map<string, string>>>();
  for (const { id, entities } of zonings) {
    const wider = new Map<string, Map<string, string>>();
    above.set(id, wider);
    let holders = new Map(entities.map(({ code }) => [code, code]));
    let zoning = zonings.find((one) => one.id === id);
    // The configuration refuses a circle, but this one may come from elsewhere.
    while (zoning?.parent && zoning.parent !== id && !wider.has(zoning.parent)) {
      const { parent, entities } = zoning;
      const next = new Map(entities.map((one) => [one.code, one.parent]));
      holders = new Map(
        [...holders].flatMap(([code, holder]) => {
          const one = next.get(holder);
          return one == null ? [] : [[code, one] as const];
        }),
      );
      wider.set(parent, holders);
      zoning = zonings.find((one) => one.id === parent);
    }
  }
  return above;
}
