import type { Fact } from '../facts/index.ts';
import { figuresIn, fold } from '../phrases/figures.ts';
import { fillHoles } from '../phrases/index.ts';
import { bounded } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { plainText } from '../text/index.ts';
import { holdsAddressAround, withoutHoles, withoutInvisible } from './address.ts';
import { type Action, type AssistContext, type Reply, replySchemaFor } from './catalogue.ts';
import { mapProblems, numbersOfMap } from './map.ts';

export const replyProblemSchema = z.enum([
  'not-json',
  'schema',
  // A number in a sentence. One of the request too, in an answer or a text of the page.
  'figure',
  // {f9.change}, or a hole that this fact does not have.
  'unknown-hole',
  // A text of the page that says a direction or an order in its own words, or changes a sentence of ours.
  'claim',
  // More than the room of its block.
  'too-long',
  // Not one of the indicator of the block.
  'unknown-dimension',
  // A grouping by time, a period or a comparison, for an indicator without a date.
  'no-date',
]);
/** `path`: a JSON pointer. Never the text that was received: this goes back to the model. */
export type Problem = { code: z.infer<typeof replyProblemSchema>; path: string };

/** The most characters of an answer of the model, and the most problems told about it. */
export const MAX_REPLY = 16_000;
export const MAX_PROBLEMS = 20;

/** A refused answer, cut and without the characters that `turnRequestSchema` refuses, for `repair.answer`. */
export const repairable = (answer: string): string =>
  answer
    .slice(0, MAX_REPLY)
    // The cut may leave half a character.
    .toWellFormed()
    .replace(/[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/gu, '');

/** The numbers of the settings that these actions change. */
export const numbersOf = (actions: readonly Action[]): string[] =>
  actions
    .flatMap((action): (string | number)[] => {
      if (action.do === 'resize') return [action.cols, action.rows];
      if (action.do === 'set-grouping') return action.by.kind === 'dimension' ? [action.by.limit] : [];
      if (action.do === 'set-style') return numbersOfMap(action);
      const own = action.do === 'filter-layer' ? numbersOfMap(action) : [];
      const period =
        action.do === 'filter-layer'
          ? action.test.is === 'period' && action.test.period
          : (action.do === 'create' || action.do === 'set-period') && action.period;
      if (!period) return own;
      if (period.kind === 'last-months') return [period.count];
      if (period.kind === 'year') return [period.year];
      if (period.kind === 'last-complete') return [];
      // « 03 » and « 3 ».
      return [period.from, period.to].flatMap((day) =>
        day.split('-').flatMap((part) => [part, Number(part)]),
      );
    })
    .map(String);

// Not a part of a longer number, nor one with a sign. « 2024-2025 » is two years.
const BEFORE = '(?<![\\p{L}\\p{N}+−±]|\\p{N}[\\s.,\u2044]|(?<!\\p{N})-)';
const AFTER = '(?![\\p{L}\\p{N}\u2044]|[\\s.,]\\p{N}|\\s*(?:[%‰€$£°]|pour ?cent|points?|euros?))';
// Any noun may be a unit: only what is listed may follow a year.
const YEAR =
  '(?:19\\d\\d|2[01]\\d\\d|2200)(?=\\s*(?:$|[.,;:!?)»"…–—-]|/\\p{N}|(?:et|ou|a|puis|avec|seulement|uniquement|comme|plutot|contre|mais|est)(?!\\p{L})))';
/**
 * The numbers that a sentence of the conversation may not hold: all but a year alone, those of the request, and
 * `numbers`, those of the actions beside it. Never for a text of the page, nor for an answer about the data.
 */
export function figuresInTalk(text: string, request: string, numbers: readonly string[] = []): string[] {
  const allowed = new RegExp(`${BEFORE}(?:${[YEAR, ...numbers].join('|')})${AFTER}`, 'gu');
  return figuresIn(fold(withoutInvisible(text)).replace(allowed, '|'), request);
}

// The model writes no number itself: it names one with a hole, {f1.change}. One of the request, « 45 % ? », repeated
// in an answer, would seem to be confirmed.
function problemOf(
  text: string,
  facts: AssistContext['facts'],
  figures: (text: string) => string[],
): Problem['code'] | null {
  if (!withoutInvisible(text).trim() || /\p{Bidi_Control}/u.test(text)) return 'schema';
  const others = text.replace(/\{([^{}.]*)\.([^{}.]*)\}/g, (hole, id, name) =>
    facts.some((fact) => fact.id === id && fact.holes.includes(name)) ? '' : hole,
  );
  if (/[{}]/.test(others)) return 'unknown-hole';
  if (holdsAddressAround(text)) return 'schema';
  return figures(withoutHoles(text)).length > 0 ? 'figure' : null;
}
// `facts`: with them, the text is judged as it will be read.
function problemOfText(
  text: string,
  room: number,
  context: AssistContext,
  facts?: ReadonlyMap<string, Fact>,
): Problem['code'] | null {
  // Not even a number of the request: the page would keep it as if it came from the data.
  const code = problemOf(text, context.facts, (rest) => figuresIn(rest));
  if (code) return code;
  const filled = facts && fillHoles(text, facts);
  if (filled && 'problem' in filled) return filled.problem;
  const read = filled ? plainText(filled.written.text) : text.replace(/\{[^{}]*\}/g, '');
  return read.length > room ? 'too-long' : null;
}
function inSentences({ say, result }: Reply, context: AssistContext, request: string): Problem[] {
  const sentences: [string, string, AssistContext['facts']][] = [['/say', say, context.facts]];
  if (result.kind === 'ask') {
    sentences.push(['/result/question', result.question, context.facts]);
    // No hole: once filled, a choice becomes the next request, and would take a value out.
    result.choices.forEach((choice, i) => {
      sentences.push([`/result/choices/${i}`, choice, []]);
    });
  }
  const numbers = result.kind === 'act' ? numbersOf(result.actions) : [];
  const figures = (text: string) =>
    result.kind === 'answer' ? figuresIn(text) : figuresInTalk(text, request, numbers);
  return sentences.flatMap(([path, text, facts]) => {
    const code = problemOf(text, facts, figures);
    return code ? [{ code, path }] : [];
  });
}
// What crosses two lists, which a JSON Schema cannot say.
function inActions(
  { result }: Reply,
  context: AssistContext,
  request: string,
  facts?: ReadonlyMap<string, Fact>,
): Problem[] {
  const { blocks, offer, layers } = context;
  if (result.kind !== 'act') return [];
  const indicators = new Map(offer.indicators.map((one) => [one.key, one]));
  const shown = new Map(blocks.map(({ id, indicator }) => [id, indicator]));
  // Undefined for an indicator that is not in the lists: its date is not known here, the editor decides.
  const of = (block: string) => indicators.get(shown.get(block) ?? '');
  return result.actions.flatMap((action, i): Problem[] => {
    const at = `/result/actions/${i}`;
    const needsDate = (block: string, key: string): Problem[] =>
      of(block)?.dated === false ? [{ code: 'no-date', path: `${at}/${key}` }] : [];
    switch (action.do) {
      case 'write-text': {
        const room = blocks.find(({ id }) => id === action.block)?.room ?? 0;
        const code = problemOfText(action.text, room, context, facts);
        return code ? [{ code, path: `${at}/text` }] : [];
      }
      case 'set-indicator':
        // The actions are applied in order.
        shown.set(action.block, action.indicator);
        return [];
      case 'set-grouping': {
        const { block, by } = action;
        if (by.kind === 'time') return needsDate(block, 'by');
        return of(block)?.dimensions.some(({ key }) => key === by.dimension)
          ? []
          : [{ code: 'unknown-dimension', path: `${at}/by/dimension` }];
      }
      case 'set-compare':
        return action.compare === 'none' ? [] : needsDate(action.block, 'compare');
      case 'set-period':
        return action.target === 'page' ? [] : needsDate(action.target, 'period');
      case 'set-style':
      case 'use-style':
      case 'filter-layer':
      case 'set-basemap':
      case 'set-labels':
      case 'print-in-grey':
        return mapProblems(action, layers ?? [], request).map(({ code, path }) => ({
          code,
          path: at + path,
        }));
      default:
        return [];
    }
  });
}

/**
 * The same function in the browser, in the gateway for its log, and in the evaluations. `facts`: those behind the keys
 * of the context, which only the browser has.
 */
export function parseReply(
  text: string,
  context: AssistContext,
  request: string,
  facts?: ReadonlyMap<string, Fact>,
): { reply: Reply } | { problems: readonly Problem[] } {
  if (text.length > MAX_REPLY) return { problems: [{ code: 'schema', path: '' }] };
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return { problems: [{ code: 'not-json', path: '' }] };
  }
  const { data, error } = bounded(replySchemaFor(context)).safeParse(input);
  if (error) {
    const paths = new Set(error.issues.map(({ path }) => path.map((step) => `/${String(step)}`).join('')));
    return { problems: [...paths].slice(0, MAX_PROBLEMS).map((path) => ({ code: 'schema', path })) };
  }
  const problems = [...inSentences(data, context, request), ...inActions(data, context, request, facts)];
  return problems.length > 0 ? { problems } : { reply: data };
}
