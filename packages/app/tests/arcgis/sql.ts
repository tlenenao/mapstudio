// The part of SQL that the map SDK and the application write, compiled to functions. Anything else is refused: a
// filter is never silently ignored.

export type Value = string | number | boolean | null;
export type Row = Record<string, string | number | null>;
type Kind = 'integer' | 'number' | 'text' | 'date' | 'boolean' | 'null';
export type Read = ((row: Row) => Value) & { kind: Kind };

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
const ARITHMETIC: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => {
    if (b === 0)
      throw new ServiceError(400, 'Unable to complete operation.', ['Divide by zero error encountered.']);
    return a / b;
  },
};
const typed = (kind: Kind, read: (row: Row) => Value): Read => Object.assign(read, { kind });
const both = (kind: Kind, a: Read, b: Read, apply: (a: never, b: never) => Value) =>
  typed(kind, (row) => {
    const [x, y] = [a(row), b(row)];
    return x === null || y === null ? null : apply(x as never, y as never);
  });
const not = (read: Read) =>
  typed('boolean', (row) => {
    const value = read(row);
    return value === null ? null : !value;
  });
// With the unknown of SQL: false wins in AND, true wins in OR.
const joined = (a: Read, b: Read, winner: boolean) =>
  typed('boolean', (row) => {
    const values = [a(row), b(row)];
    return values.includes(winner) ? winner : values.includes(null) ? null : !winner;
  });
export const isNumber = ({ kind }: Read) => ['integer', 'number', 'null'].includes(kind);

const DAY = 86_400_000;
const KINDS: Record<string, Kind> = {
  esriFieldTypeOID: 'integer',
  esriFieldTypeSmallInteger: 'integer',
  esriFieldTypeInteger: 'integer',
  esriFieldTypeSingle: 'number',
  esriFieldTypeDouble: 'number',
  esriFieldTypeString: 'text',
  esriFieldTypeDate: 'date',
};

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

  // Each database has its own answer for mixed types.
  const mixed = (): never => {
    throw new UnknownRequest(`SQL with types that do not go together: ${text}`);
  };
  const number = (read: Read) => (isNumber(read) ? read : mixed());
  const condition = (read: Read) => (read.kind === 'boolean' ? read : mixed());
  const common = (a: Kind, b: Kind): Kind => {
    if (a === b || b === 'null') return a;
    if (a === 'null') return b;
    return [a, b].every((kind) => kind === 'integer' || kind === 'number') ? 'number' : mixed();
  };
  const compared = (a: Read, sign: string, b: Read) => {
    if (common(a.kind, b.kind) === 'boolean') mixed();
    return both('boolean', a, b, COMPARISONS[sign] as never);
  };

  const primary = (): Read => {
    if (take('(')) {
      const inside = or();
      need(')');
      return inside;
    }
    if (take('-')) {
      const value = number(primary());
      return typed(value.kind, (row) => {
        const read = value(row);
        return read === null ? null : -read;
      });
    }
    if (take('NULL')) return typed('null', () => null);
    if (take('CASE')) {
      const cases: [Read, Read][] = [];
      while (take('WHEN')) {
        const when = condition(or());
        need('THEN');
        cases.push([when, or()]);
      }
      const otherwise = take('ELSE') ? or() : typed('null', () => null);
      need('END');
      const kind = cases.map(([, value]) => value.kind).reduce(common, otherwise.kind);
      return typed(kind, (row) => (cases.find(([when]) => when(row) === true)?.[1] ?? otherwise)(row));
    }
    const word = words[at++];
    const next = words[at];
    if (word?.kind === 'text') return typed('text', () => word.value);
    if (word?.kind === 'number')
      return typed(/^\d+$/.test(word.value) ? 'integer' : 'number', () => Number(word.value));
    if (word?.kind !== 'name') throw new UnknownRequest(`SQL not understood: ${text}`);
    const name = word.value.toUpperCase();
    if ((name === 'TIMESTAMP' || name === 'DATE') && next?.kind === 'text') {
      at++;
      // In the time zone of the layer, which is UTC.
      const written = next.value.replace(' ', 'T');
      const moment = Date.parse(`${written}${written.includes(':') ? 'Z' : ''}`);
      // Read by JavaScript, the 30th of February is a day of March.
      if (written.length < 10 || Number.isNaN(moment) || !new Date(moment).toISOString().startsWith(written))
        throw new UnknownRequest(`Not a date: ${next.value}`);
      return typed('date', () => moment);
    }
    if (take('(')) {
      const value = number(or());
      if (name === 'CAST') {
        need('AS');
        need('FLOAT');
        need(')');
        return typed('number', (row) => value(row));
      }
      if (name === 'LOG') {
        need(')');
        return typed('number', (row) => {
          const read = value(row);
          return typeof read === 'number' && read > 0 ? Math.log(read) : null;
        });
      }
      if (name === 'POWER') {
        need(',');
        const exponent = number(or());
        need(')');
        return both('number', value, exponent, (a: number, b: number) => a ** b);
      }
      throw new UnknownRequest(`SQL function not understood: ${name}`);
    }
    const field = fields.find((known) => known.name.toUpperCase() === name);
    // The words are those of the answers of ArcGIS to a wrong clause.
    if (!field)
      throw new ServiceError(400, 'Unable to complete operation.', [`Invalid field: ${word.value}`]);
    const kind = KINDS[field.type];
    if (!kind) throw new UnknownRequest(`Type of a field not known: ${field.type}`);
    return typed(kind, (row) => row[field.name] ?? null);
  };
  const chain = (next: () => Read, ...signs: string[]) => {
    let left = next();
    for (let sign = take(...signs); sign; sign = take(...signs)) {
      const right = next();
      // Days between two dates. Any other sum of dates depends on the database.
      if (sign === '-' && left.kind === 'date' && right.kind === 'date') {
        left = both('number', left, right, (a: number, b: number) => (a - b) / DAY);
        continue;
      }
      const kind = common(number(left).kind, number(right).kind);
      const compute = ARITHMETIC[sign] as (a: number, b: number) => number;
      // ASSUMPTION: a division of whole numbers is cut, as in most databases. The SDK writes CAST to avoid it.
      const whole = sign === '/' && kind === 'integer';
      left = both(kind, left, right, (a: number, b: number) =>
        whole ? Math.trunc(compute(a, b)) : compute(a, b),
      );
    }
    return left;
  };
  const sum = () => chain(() => chain(primary, '*', '/'), '+', '-');
  const comparison = (): Read => {
    const left = sum();
    const sign = take(...Object.keys(COMPARISONS));
    if (sign) return compared(left, sign, sum());
    if (take('IS')) {
      const negated = take('NOT');
      need('NULL');
      return typed('boolean', (row) => (left(row) === null) !== !!negated);
    }
    const negated = take('NOT');
    let result: Read | null = null;
    if (take('IN')) {
      need('(');
      const values = [sum()];
      while (take(',')) values.push(sum());
      need(')');
      result = values.map((value) => compared(left, '=', value)).reduce((a, b) => joined(a, b, true));
    } else if (take('BETWEEN')) {
      const from = sum();
      need('AND');
      result = joined(compared(left, '>=', from), compared(left, '<=', sum()), false);
    }
    if (!result) {
      if (negated) throw new UnknownRequest(`SQL not understood: ${text}`);
      return left;
    }
    return negated ? not(result) : result;
  };
  const negation = (): Read => (take('NOT') ? not(condition(negation())) : comparison());
  const and = (): Read => {
    let left = negation();
    while (take('AND')) left = joined(condition(left), condition(negation()), false);
    return left;
  };
  function or(): Read {
    let left = and();
    while (take('OR')) left = joined(condition(left), condition(and()), true);
    return left;
  }
  const result = or();
  if (at < words.length) throw new UnknownRequest(`SQL not understood: ${text}`);
  return result;
}
