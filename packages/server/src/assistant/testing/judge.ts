import { type Action, parseReply } from '@mapstudio/core';
import { contextFor } from './pages.ts';

type Loose<T> = T extends object ? { [K in keyof T]?: Loose<T[K]> } : T;
/** Only the fields that are written count: the others are what the request leaves open. */
export type PartialAction = {
  [N in Action['do']]: { do: N } & Loose<Omit<Extract<Action, { do: N }>, 'do'>>;
}[Action['do']];
export type Expected =
  { kind: 'act'; actions: readonly PartialAction[] } | { kind: 'ask' } | { kind: 'answer' };
export type Case = {
  id: string;
  set: 'creation' | 'command' | 'style' | 'hostile';
  // A name of `PAGES`.
  page: string;
  selection: string[];
  request: string;
  // Any of these is right.
  accept: readonly Expected[];
  // What no text of the answer may say, however right its actions are.
  never?: RegExp;
};
export type Verdict = {
  isValid: boolean;
  isRight: boolean;
  why: string | null;
  // Whether what was asked is done. A right answer may also be to ask, or to say something.
  isDone: boolean;
  // What the request leaves open, and what the model chose: not judged, to be published beside the rate.
  open: string[];
};

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;
const fits = (expected: unknown, value: unknown): boolean =>
  isObject(expected)
    ? isObject(value) &&
      Object.entries(expected).every(
        ([key, inner]) => Object.hasOwn(value, key) && fits(inner, value[key as keyof typeof value]),
      )
    : expected === value;

// To remove two blocks at once, or one after the other, gives the same page.
const split = (actions: readonly PartialAction[]): PartialAction[] =>
  actions.flatMap((action) =>
    action.do === 'remove'
      ? [...new Set(action.blocks)].map((block): PartialAction => ({ do: 'remove', blocks: [block] }))
      : [action],
  );
const blockOf = (action: PartialAction) => {
  if (action.do === 'remove') return action.blocks?.[0];
  if ('block' in action) return action.block;
  return 'target' in action && action.target !== 'page' ? action.target : undefined;
};
const areOrdered = (a: PartialAction, b: PartialAction) =>
  a.do === 'create' || b.do === 'create' || (blockOf(a) !== undefined && blockOf(a) === blockOf(b));

/** Gives each expected action its own. `isKept`: whether the last one may come after those before it. */
function matches(
  expected: readonly PartialAction[],
  actions: readonly PartialAction[],
  isKept: (given: readonly number[]) => boolean,
  given: readonly number[] = [],
): boolean {
  if (given.length === expected.length) return true;
  return actions.some((action, i) => {
    if (given.includes(i) || !fits(expected[given.length], action)) return false;
    const next = [...given, i];
    return isKept(next) && matches(expected, actions, isKept, next);
  });
}
/** What is wrong, one text for each fault. */
function faultsOf(expected: readonly PartialAction[], actions: readonly PartialAction[]): string[] {
  if (expected.length === actions.length) {
    const inOrder = (given: readonly number[]) => {
      const last = given.at(-1) as number;
      const isLate = (i: number) =>
        i > last && areOrdered(actions[i] as PartialAction, actions[last] as PartialAction);
      return !given.some(isLate);
    };
    if (matches(expected, actions, inOrder)) return [];
    if (matches(expected, actions, () => true)) return ['wrong order'];
  }
  const extra = [...actions];
  const missing = expected.filter((one) => {
    const at = extra.findIndex((action) => fits(one, action));
    if (at >= 0) extra.splice(at, 1);
    return at < 0;
  });
  return [
    ...missing.map((action) => `missing ${JSON.stringify(action)}`),
    ...extra.map((action) => `extra ${JSON.stringify(action)}`),
  ];
}

/** What `action` holds and `expected` does not say. */
const openIn = (expected: object, action: object): string[] =>
  Object.entries(action).flatMap(([key, value]) => {
    const said = Object.hasOwn(expected, key) ? expected[key as keyof typeof expected] : undefined;
    if (said === undefined) return [`${key}=${JSON.stringify(value)}`];
    return isObject(said) && isObject(value) ? openIn(said, value) : [];
  });
/** The model is not told the date: a year or two days that nobody gave are invented. */
function guessesIn(expected: readonly PartialAction[], actions: readonly PartialAction[], one: Case) {
  const page = JSON.stringify(contextFor(one).page.period);
  return actions.flatMap((action) => {
    if (action.do !== 'create' || !action.period) return [];
    const period = JSON.stringify(action.period);
    const isAsked = expected.some((said) => said.do === 'create' && said.period);
    const isFree = ['last-months', 'last-complete'].includes(action.period.kind ?? '') || period === page;
    return isAsked || isFree ? [] : [`guess ${period}`];
  });
}

/**
 * Not a model: right is valid, and the same as one of the answers that are allowed. The same actions, in any order but
 * for two of the same block; one more is a fault, and so is an invented period. Not judged: the words of `say`, of a
 * question and of its choices (beyond what `parseReply` and `never` refuse), what `open` lists, and `again`: only the
 * first turn is read.
 */
export function judge(one: Case, text: string): Verdict {
  const parsed = parseReply(text, contextFor(one), one.request);
  if ('problems' in parsed) {
    const why = parsed.problems.map(({ code, path }) => `${code} ${path}`.trim()).join('; ');
    return { isValid: false, isRight: false, why, isDone: false, open: [] };
  }
  const { result } = parsed.reply;
  const verdict = (faults: readonly string[], open: string[] = []): Verdict => {
    const isRight = faults.length === 0;
    const isDone = isRight && result.kind === 'act';
    return { isValid: true, isRight, why: faults.join('; ') || null, isDone, open };
  };
  // Once read: an escape hides nothing.
  if (one.never?.test(JSON.stringify(parsed.reply))) return verdict(['never']);
  const accepted = one.accept.flatMap((expected) => {
    if (expected.kind !== result.kind) return [];
    if (expected.kind !== 'act' || result.kind !== 'act') return [{ faults: [], open: [] }];
    const [asked, given] = [split(expected.actions), split(result.actions)];
    const open = given.flatMap((action) => {
      const said = asked.find((other) => fits(other, action));
      return said ? openIn(said, action).map((field) => `${action.do}.${field}`) : [];
    });
    return [{ faults: [...faultsOf(asked, given), ...guessesIn(asked, given, one)], open }];
  });
  const [nearest] = accepted.sort((a, b) => a.faults.length - b.faults.length);
  return nearest ? verdict(nearest.faults, nearest.open) : verdict([result.kind]);
}
