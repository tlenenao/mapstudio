// The part of SQL that the map SDK and the application write, compiled to functions. Anything else is refused: a
// filter is never silently ignored.

export type Value = string | number | boolean | null;
export type Row = Record<string, string | number | null>;
type Read = ((row: Row) => Value) & { date?: true };

/** What no real answer is known for. It fails the test. */
export class UnknownRequest extends Error {
  override name = 'UnknownRequest';
}
/** An error that the real service answers too, in a body of status 200. */
export class ServiceError extends Error {
  readonly code: number;
  readonly details: string[];
  constructor(code: number, message: string, details: string[] = []) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const TOKEN = /\s*(?:'((?:[^']|'')*)'|(\d+(?:\.\d+)?(?:e[-+]?\d+)?)|([a-z_]\w*)|(<>|<=|>=|[-+*/(),=<>]))/iy;
const COMPARISONS: Record<string, (a: number | string, b: number | string) => boolean> = {
  '=': (a, b) => a === b,
  '<>': (a, b) => a !== b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
};
const ARITHMETIC: Record<string, (a: number, b: number) => number | null> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => (b === 0 ? null : a / b),
};
const both =
  (a: Read, b: Read, apply: (a: never, b: never) => Value): Read =>
  (row) => {
    const [x, y] = [a(row), b(row)];
    return x === null || y === null ? null : apply(x as never, y as never);
  };
const not =
  (read: Read): Read =>
  (row) => {
    const value = read(row);
    return value === null ? null : !value;
  };
// With the unknown of SQL: false wins in AND, true wins in OR.
const joined =
  (a: Read, b: Read, winner: boolean): Read =>
  (row) => {
    const values = [a(row), b(row)];
    return values.includes(winner) ? winner : values.includes(null) ? null : !winner;
  };

const DAY = 86_400_000;
const dated = (read: Read): Read => Object.assign(read, { date: true as const });

/** `fields`: the real service answers an error for any other name. */
export function compile(text: string, fields: readonly { name: string; type: string }[]): Read {
  const words: { kind: 'text' | 'number' | 'name' | 'sign'; value: string }[] = [];
  TOKEN.lastIndex = 0;
  for (let end = 0; text.slice(end).trim() !== ''; end = TOKEN.lastIndex) {
    const [, quoted, number, name, sign] = TOKEN.exec(text) ?? [];
    if (quoted !== undefined) words.push({ kind: 'text', value: quoted.replaceAll("''", "'") });
    else if (number !== undefined) words.push({ kind: 'number', value: number });
    else if (name !== undefined) words.push({ kind: 'name', value: name });
    else if (sign !== undefined) words.push({ kind: 'sign', value: sign });
    else throw new UnknownRequest(`SQL not understood: ${text}`);
  }
  let at = 0;
  const take = (...expected: string[]) => {
    const word = words[at];
    if (!word || word.kind === 'text' || !expected.includes(word.value.toUpperCase())) return null;
    at++;
    return word.value.toUpperCase();
  };
  const need = (expected: string) => {
    if (!take(expected)) throw new UnknownRequest(`SQL not understood, ${expected} expected: ${text}`);
  };

  const primary = (): Read => {
    if (take('(')) {
      const inside = or();
      need(')');
      return inside;
    }
    if (take('-')) {
      const value = primary();
      return both(
        () => 0,
        value,
        (a: number, b: number) => a - b,
      );
    }
    if (take('NULL')) return () => null;
    if (take('CASE')) {
      const cases: [Read, Read][] = [];
      while (take('WHEN')) {
        const when = or();
        need('THEN');
        cases.push([when, or()]);
      }
      const otherwise = take('ELSE') ? or() : () => null;
      need('END');
      return (row) => (cases.find(([when]) => when(row) === true)?.[1] ?? otherwise)(row);
    }
    const word = words[at++];
    const next = words[at];
    if (word?.kind === 'text') return () => word.value;
    if (word?.kind === 'number') return () => Number(word.value);
    if (word?.kind !== 'name') throw new UnknownRequest(`SQL not understood: ${text}`);
    const name = word.value.toUpperCase();
    if ((name === 'TIMESTAMP' || name === 'DATE') && next?.kind === 'text') {
      at++;
      // In the time zone of the layer, which is UTC.
      const moment = Date.parse(`${next.value.replace(' ', 'T')}${next.value.includes(':') ? 'Z' : ''}`);
      if (Number.isNaN(moment)) throw new UnknownRequest(`Not a date: ${next.value}`);
      return dated(() => moment);
    }
    if (take('(')) {
      const value = or();
      if (name === 'CAST') {
        need('AS');
        need('FLOAT');
        need(')');
        return value;
      }
      if (name === 'LOG') {
        need(')');
        return (row) => {
          const read = value(row);
          return typeof read === 'number' && read > 0 ? Math.log(read) : null;
        };
      }
      if (name === 'POWER') {
        need(',');
        const exponent = or();
        need(')');
        return both(value, exponent, (a: number, b: number) => a ** b);
      }
      throw new UnknownRequest(`SQL function not understood: ${name}`);
    }
    const field = fields.find((known) => known.name.toUpperCase() === name);
    // The words are those of the answers of ArcGIS to a wrong clause.
    if (!field)
      throw new ServiceError(400, 'Unable to complete operation.', [`Invalid field: ${word.value}`]);
    const own: Read = (row) => row[field.name] ?? null;
    return field.type === 'esriFieldTypeDate' ? dated(own) : own;
  };
  const chain = (next: () => Read, ...signs: string[]) => {
    let left = next();
    for (let sign = take(...signs); sign; sign = take(...signs)) {
      const right = next();
      // Days between two dates. Any other sum of dates depends on the database.
      const dates = [left, right].filter(({ date }) => date).length;
      if (dates === 2 && sign === '-') left = both(left, right, (a: number, b: number) => (a - b) / DAY);
      else if (dates > 0) throw new UnknownRequest(`Dates not computed: ${text}`);
      else left = both(left, right, ARITHMETIC[sign] as never);
    }
    return left;
  };
  const sum = () => chain(() => chain(primary, '*', '/'), '+', '-');
  const comparison = (): Read => {
    const left = sum();
    const sign = take(...Object.keys(COMPARISONS));
    if (sign) return both(left, sum(), COMPARISONS[sign] as never);
    if (take('IS')) {
      const negated = take('NOT');
      need('NULL');
      return (row) => (left(row) === null) !== !!negated;
    }
    const negated = take('NOT');
    let result: Read | null = null;
    if (take('IN')) {
      need('(');
      const values = [sum()];
      while (take(',')) values.push(sum());
      need(')');
      const equal = COMPARISONS['='] as never;
      result = values.map((value) => both(left, value, equal)).reduce((a, b) => joined(a, b, true));
    } else if (take('BETWEEN')) {
      const from = sum();
      need('AND');
      result = joined(
        both(left, from, COMPARISONS['>='] as never),
        both(left, sum(), COMPARISONS['<='] as never),
        false,
      );
    }
    if (!result) {
      if (negated) throw new UnknownRequest(`SQL not understood: ${text}`);
      return left;
    }
    return negated ? not(result) : result;
  };
  const negation = (): Read => (take('NOT') ? not(negation()) : comparison());
  const and = (): Read => {
    let left = negation();
    while (take('AND')) left = joined(left, negation(), false);
    return left;
  };
  function or(): Read {
    let left = and();
    while (take('OR')) left = joined(left, and(), true);
    return left;
  }
  const result = or();
  if (at < words.length) throw new UnknownRequest(`SQL not understood: ${text}`);
  return result;
}
