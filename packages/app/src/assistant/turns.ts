import {
  type Action,
  type Entity,
  type Fact,
  holdsAddress,
  type Known,
  parseReply,
  repairable,
  type TurnRequest,
} from '@mapstudio/core';
import { ApiFailure, codeOf } from '../persistence/api.ts';

/** What the short keys of the words and of the actions stand for, those of all the turns together. */
export type Keys = Pick<Known, 'entities' | 'facts' | 'layers' | 'values'>;
/** Resolves with the whole text of the model. `onSay`: a piece of its words; an empty one is a sign of life. */
export type Ask = (turn: TurnRequest, onSay: (piece: string) => void, signal: AbortSignal) => Promise<string>;
export type Exchange = { request: string; say: string };
/**
 * `say`, `question` and `choices` are plain text of the model: shown as such, never as markup. `isIncomplete`: the
 * model wanted to go on. `question`: what it still asks, null most often.
 */
export type Talk =
  | { status: 'thinking'; say: string; keys: Keys }
  | {
      status: 'proposed';
      say: string;
      keys: Keys;
      actions: readonly Action[];
      isIncomplete: boolean;
      question: string | null;
      choices: readonly string[];
    }
  | { status: 'asked'; say: string; keys: Keys; question: string; choices: readonly string[] }
  | { status: 'answered'; say: string; keys: Keys }
  // `address`: the request seems to hold one, or a password. It did not leave, or the service refused it.
  | { status: 'fallback'; reason: 'unavailable' | 'quota' | 'not-understood' | 'address' };
/** The context of the page, once changed by these actions, whose keys are in `keys`. */
export type Look = (actions: readonly Action[], keys: Keys) => Promise<Known>;

export const SILENCE_MS = 20_000;
const MAX_TURNS = 3;
const MAX_ACTIONS = 8;
const MAX_EXCHANGES = 6;
// The limit of the words of one reply, and of those of an exchange.
const MAX_SAY = 600;

/** Settles as `work`, or rejects as soon as `signal` stops: what comes later is dropped. */
function until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** One call, given up after too long a silence. */
async function hear(ask: Ask, turn: TurnRequest, onSay: (piece: string) => void, stopped: AbortSignal) {
  const over = new AbortController();
  const signal = AbortSignal.any([stopped, over.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listen = () => {
    clearTimeout(timer);
    timer = setTimeout(() => over.abort(), SILENCE_MS);
  };
  const hearPiece = (piece: string) => {
    if (signal.aborted) return;
    listen();
    onSay(piece);
  };
  listen();
  try {
    return await until(signal, ask(turn, hearPiece, signal));
  } finally {
    clearTimeout(timer);
    // The pieces that would still come are for nobody.
    over.abort();
  }
}

type AllKeys = {
  entities: Map<string, Entity>;
  facts: Map<string, Fact>;
  layers: Map<string, { block: string; layer: string }>;
  values: Map<string, string | number>;
};
/**
 * A key may stand for something else in the context of another turn: it then takes another name. Gives the function
 * that renames those of this turn, for words with holes and for actions.
 */
function join(keys: AllKeys, known: Known, step: number) {
  const add = <T>(all: Map<string, T>, mine: ReadonlyMap<string, T>) => {
    const names = new Map<string, string>();
    for (const [key, value] of mine) {
      const isOther = all.has(key) && JSON.stringify(all.get(key)) !== JSON.stringify(value);
      const name = isOther ? `${key}-${step}` : key;
      names.set(key, name);
      all.set(name, value);
    }
    return (key: string) => names.get(key) ?? key;
  };
  const entity = add(keys.entities, known.entities);
  const fact = add(keys.facts, known.facts);
  const layer = add(keys.layers, known.layers ?? new Map());
  const value = add(keys.values, known.values ?? new Map());
  const say = (text: string) => text.replace(/\{([^{}.]*)(?=\.)/g, (_, key: string) => `{${fact(key)}`);
  return {
    say,
    action: (action: Action): Action => {
      if (action.do === 'write-text') return { ...action, text: say(action.text) };
      if ('entity' in action && action.entity !== null) return { ...action, entity: entity(action.entity) };
      if (!('layer' in action)) return action;
      const named = { ...action, layer: layer(action.layer) };
      if (named.do !== 'filter-layer' || named.test.is !== 'one-of') return named;
      return { ...named, test: { ...named.test, values: named.test.values.map(value) } };
    },
  };
}

/**
 * One request of the person: at most three turns and one repair, so four calls. Never rejects. Once `signal`
 * has stopped, `onChange` is not called any more, and the last state that was shown is returned.
 */
export async function talk(
  request: string,
  deps: {
    ask: Ask;
    look: Look;
    history: readonly Exchange[];
    onChange: (talk: Talk) => void;
    signal: AbortSignal;
  },
): Promise<Talk> {
  const { ask, look, history, onChange, signal } = deps;
  const all: AllKeys = { entities: new Map(), facts: new Map(), layers: new Map(), values: new Map() };
  // A copy: a state that was given does not change.
  const keysNow = (): Keys => ({
    ...{ entities: new Map(all.entities), facts: new Map(all.facts) },
    ...{ layers: new Map(all.layers), values: new Map(all.values) },
  });
  let shown: Talk = { status: 'thinking', say: '', keys: keysNow() };
  const show = (state: Talk): Talk => {
    if (!signal.aborted) {
      shown = state;
      onChange(state);
    }
    return shown;
  };

  if (holdsAddress(request)) return show({ status: 'fallback', reason: 'address' });
  const actions: Action[] = [];
  // The checked words of each turn.
  const says: string[] = [];
  const think = (piece = '') =>
    show({ status: 'thinking', say: [...says, piece].filter(Boolean).join('\n'), keys: keysNow() });
  let canRepair = true;
  try {
    think();
    for (let step = 1; ; step++) {
      signal.throwIfAborted();
      const known = await until(signal, look([...actions], keysNow()));
      const { context } = known;
      const renamed = join(all, known, step);
      const askOnce = (repair: TurnRequest['repair']) => {
        signal.throwIfAborted();
        let heard = '';
        const onSay = (piece: string) => {
          heard = (heard + piece).slice(0, MAX_SAY);
          if (piece) think(renamed.say(heard));
        };
        return hear(ask, { request, context, history: [...history], step, repair }, onSay, signal);
      };
      let answer = await askOnce(null);
      let parsed = parseReply(answer, context, request, known.facts);
      if ('problems' in parsed && canRepair) {
        canRepair = false;
        // Its words are refused with it.
        think();
        answer = await askOnce({ answer: repairable(answer), problems: [...parsed.problems] });
        parsed = parseReply(answer, context, request, known.facts);
      }
      if ('problems' in parsed) return show({ status: 'fallback', reason: 'not-understood' });

      const { result } = parsed.reply;
      says.push(renamed.say(parsed.reply.say));
      if (result.kind === 'act') actions.push(...result.actions.map(renamed.action));
      const isIncomplete = result.kind === 'act' && result.again;
      if (isIncomplete && step < MAX_TURNS && actions.length <= MAX_ACTIONS) {
        think();
        continue;
      }
      const words = { say: says.join('\n'), keys: keysNow() };
      const asked =
        result.kind === 'ask' ? { question: renamed.say(result.question), choices: result.choices } : null;
      if (actions.length > 0)
        return show({
          ...{ status: 'proposed', ...words, actions, isIncomplete },
          ...(asked ?? { question: null, choices: [] }),
        });
      return show(asked ? { status: 'asked', ...words, ...asked } : { status: 'answered', ...words });
    }
  } catch (error) {
    // Also when it was stopped: nothing is shown then.
    if (error instanceof ApiFailure && error.path === '/request')
      return show({ status: 'fallback', reason: 'address' });
    const isQuota = ['quota', 'assistant-quota'].includes(codeOf(error));
    return show({ status: 'fallback', reason: isQuota ? 'quota' : 'unavailable' });
  }
}

/** Of one page and one session, in memory only: `stop()` when either ends. */
export function createConversation({ ask, onChange }: { ask: Ask; onChange: (talk: Talk) => void }) {
  let history: readonly Exchange[] = [];
  let current = new AbortController();
  return {
    /** A new request stops the one before. */
    async tell(request: string, look: Look): Promise<Talk> {
      current.abort();
      const mine = new AbortController();
      current = mine;
      const end = await talk(request, { ask, look, history, onChange, signal: mine.signal });
      if (!mine.signal.aborted && 'say' in end) {
        // With the question: a choice alone would say nothing to the model. The end matters most.
        const words = 'question' in end && end.question ? `${end.say}\n${end.question}` : end.say;
        // The keys of another turn would stand for something else.
        const said = words.replace(/\{[^{}]*\}/g, '…');
        history = [...history, { request, say: said.slice(-MAX_SAY).toWellFormed() }].slice(-MAX_EXCHANGES);
      }
      return end;
    },
    stop: () => current.abort(),
  };
}
