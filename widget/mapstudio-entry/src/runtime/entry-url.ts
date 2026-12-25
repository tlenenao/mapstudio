// Everything that this widget decides. Without any import: the tests of MapStudio run this file as it is, in
// packages/core/src/entry/widget.test.ts, and Experience Builder compiles it for ES2015.

export type EntryFilter = { field: string; op: 'in' | 'between'; values: (string | number)[] }[];
type Entity = { level: string; code: string };
type Entry = {
  layer: string | null;
  entity: Entity | null;
  filter: EntryFilter;
  /** `layer` or `filter`: the application has one that could not be written. MapStudio says so. */
  ignored?: readonly string[];
};

const VERSION = '1';
const MAX_LENGTH = 2000;

/** A copy of `entryUrl` of packages/core/src/entry/entry.ts, compared by the tests. */
export function entryUrl(base: string, { layer, entity, filter, ignored = [] }: Entry): string {
  const write = (left: readonly string[]) =>
    `${base.replace(/\/+$/, '')}/new?${new URLSearchParams({
      v: VERSION,
      ...(left.indexOf('layer') >= 0 ? { layer: '' } : layer === null ? {} : { layer }),
      ...entity,
      ...(left.indexOf('filter') >= 0
        ? { filter: '' }
        : filter.length > 0
          ? { filter: JSON.stringify(filter) }
          : {}),
    })}`;
  const cut = filter.length > 0 ? [...ignored, 'filter'] : ignored;
  let address = write(ignored);
  if (address.length > MAX_LENGTH) address = write(cut);
  if (address.length > MAX_LENGTH) address = write([...cut, 'layer']);
  return address;
}

/** Why the button cannot open this address, or null. */
export function addressProblem(address: string): 'empty' | 'malformed' | 'insecure' | null {
  if (address.trim() === '') return 'empty';
  // Whole: a browser would repair `https:host`. Neither user, query, fragment nor space.
  if (!/^https?:\/\/[^/?#@\\\s][^?#@\\\s]*$/i.test(address)) return 'malformed';
  try {
    const { protocol, hostname } = new URL(address);
    if (protocol === 'https:') return null;
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ? null : 'insecure';
  } catch {
    return 'malformed';
  }
}

export const isLevel = (level: string): boolean => /^[a-z0-9][a-z0-9-]{0,63}$/.test(level);

/** What applies to the data at this moment: a part of the `QueryParams` of Experience Builder. */
export type AppliedQuery = {
  where?: string;
  geometry?: unknown;
  time?: unknown;
  gdbVersion?: string;
  outStatistics?: unknown;
  objectIds?: unknown;
};

type Piece = { word?: string; value?: string | number; sign?: string };
function piecesOf(where: string): Piece[] | null {
  // A text, a number, a word, a sign. Anything else is not simple.
  const next = /\s*(?:N?'((?:[^']|'')*)'|(-?\d+(?:\.\d+)?)(?![\w.])|([A-Za-z_][\w.]*)|([(),=]))/y;
  const text = where.trim();
  const pieces: Piece[] = [];
  while (next.lastIndex < text.length) {
    const found = next.exec(text);
    if (!found) return null;
    const [, quoted, number, word, sign] = found;
    if (quoted !== undefined) pieces.push({ value: quoted.replace(/''/g, "'") });
    else if (number !== undefined) pieces.push({ value: Number(number) });
    else if (word !== undefined) pieces.push({ word });
    else pieces.push({ sign: sign as string });
  }
  return pieces;
}

/**
 * The conditions of a filter, or null as soon as one of them cannot be said: half a filter would give a wrong figure.
 * From `where`, not from `sqlExpression`, which does not hold the filter of the layer itself.
 * ponytail: only =, IN and BETWEEN on numbers, joined by AND; dates and OR need more words in the address first.
 */
export function filterOf(query: AppliedQuery | null | undefined): EntryFilter | null {
  if (!query) return [];
  const { where = '', geometry, time, gdbVersion, outStatistics, objectIds } = query;
  if (geometry || outStatistics || objectIds || (time !== undefined && time !== null)) return null;
  if (gdbVersion && !/(^|\.)default$/i.test(gdbVersion)) return null;
  const pieces = piecesOf(where);
  if (!pieces) return null;
  if (pieces.length === 0) return [];

  let at = 0;
  const sign = (wanted: string) => pieces[at]?.sign === wanted && ++at > 0;
  const word = (wanted: string) => pieces[at]?.word?.toUpperCase() === wanted && ++at > 0;
  const value = () => pieces[at++]?.value;
  // `1=1`, which filters nothing, is an empty list.
  const condition = (): EntryFilter | null => {
    const first = pieces[at++];
    if (first?.value === 1) return sign('=') && value() === 1 ? [] : null;
    const field = first?.word;
    if (field === undefined) return null;
    if (sign('=')) {
      const only = value();
      return only === undefined ? null : [{ field, op: 'in', values: [only] }];
    }
    if (word('IN') && sign('(')) {
      const values: (string | number)[] = [];
      do {
        const one = value();
        if (one === undefined) return null;
        values.push(one);
      } while (sign(','));
      return sign(')') ? [{ field, op: 'in', values }] : null;
    }
    if (word('BETWEEN')) {
      const from = value();
      const to = word('AND') ? value() : undefined;
      if (typeof from === 'number' && typeof to === 'number')
        return [{ field, op: 'between', values: [from, to] }];
    }
    return null;
  };

  const filter: EntryFilter = [];
  // With AND alone, the brackets change nothing: they only have to match.
  let open = 0;
  do {
    while (sign('(')) open++;
    const read = condition();
    if (!read) return null;
    filter.push(...read);
    while (sign(')')) if (--open < 0) return null;
  } while (word('AND'));
  return at === pieces.length && open === 0 ? filter : null;
}

/** `codes`: that of each selected record. */
export type EntrySource = {
  url: string | undefined;
  query: AppliedQuery | null | undefined;
  codes: readonly unknown[];
};

/** `source`: null when the widget has no data. Without `withFilter`, a filter is only said to exist. */
export function entryOf(
  { level, withFilter }: { level: string; withFilter: boolean },
  source: EntrySource | null,
): Entry {
  if (!source) return { layer: null, entity: null, filter: [], ignored: [] };
  const address = (source.url ?? '').replace(/\/+$/, '');
  // Nothing after the number of the layer, where something private could stand.
  const layer = /^https?:\/\/[^\s?#@;\\]+\/(FeatureServer|MapServer)\/\d+$/.test(address) ? address : null;
  const [only] = source.codes;
  const code = typeof only === 'string' || Number.isFinite(only) ? String(only) : '';
  const isKnown = source.codes.length === 1 && isLevel(level) && code !== '' && code.length <= 40;
  const applied = filterOf(source.query);
  const filter = withFilter || applied?.length === 0 ? applied : null;
  return {
    layer,
    entity: isKnown ? { level, code } : null,
    filter: filter ?? [],
    ignored: [...(layer ? [] : ['layer']), ...(filter ? [] : ['filter'])],
  };
}
