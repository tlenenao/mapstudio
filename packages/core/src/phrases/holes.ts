import { clean } from '../charts/draw.ts';
import { periodParts } from '../charts/numbers.ts';
import type { Fact } from '../facts/index.ts';
import type { Paragraph } from '../schema/index.ts';
import { typeset } from '../text/index.ts';
import { figuresIn, fold } from './figures.ts';
import { SHAPES, type Shape } from './shapes.ts';
import { render, type Span, VERBS, type Written } from './write.ts';

export type HoleProblem = 'figure' | 'unknown-hole' | 'claim';
// `proven`: made of our shapes only. Otherwise the text has no hole and is only filtered: the screen says that it was
// not checked.
export type Filled = { written: Written; proven: boolean } | { problem: HoleProblem };

const HOLE = /\{([^{}]*)\}/g;
const namesIn = (text: string) => [...text.matchAll(HOLE)].map(([, name]) => name as string);
// Without the part that may be left out, then with it.
const forms = (text: string) => [...new Set([text.replace(/\[.*\]/, ''), text.replace(/[[\]]/g, '')])];
const shapesOfKind = (kind: string): readonly Shape[] =>
  Object.hasOwn(SHAPES, kind) ? SHAPES[kind as Fact['kind']] : [];

// They agree with a subject that has an article; a name alone has none.
const AGREE = ['topic', 'moves', ...Object.keys(VERBS)];
function canWrite({ subject, values }: Fact, name: string): boolean {
  const hasSentence = clean(subject.sentence?.subject ?? '') !== '';
  if (name === 'subject') return hasSentence || clean(subject.name) !== '';
  if (AGREE.includes(name)) return hasSentence;
  if (['direction', 'side', 'height', 'quantity', 'each', 'before', 'total'].includes(name)) return true;
  const value = values[name];
  if (value?.kind === 'name') return clean(value.text) !== '';
  if (value?.kind === 'period') return periodParts(value.key) !== null;
  // "12" and "100 km" would be read as one number.
  if (value?.kind === 'number' && /^\p{N}/u.test(clean(value.unit))) return false;
  return Number.isFinite(value?.value);
}
/** The names of the holes of a fact, at most 10. A value that is missing has none. They do not tell the values. */
export const holesOf = (fact: Fact): string[] =>
  [...new Set(shapesOfKind(fact.kind).flatMap(({ text }) => namesIn(text)))].filter((name) =>
    canWrite(fact, name),
  );

/**
 * The only sentences with holes that `fillHoles` accepts for a fact, ready to be copied:
 * « {f1.subject} : {f1.direction} de {f1.change} ». `key`: the name of the fact, "f1"; `holes`: those of `holesOf`.
 */
export const shapesFor = (key: string, kind: string, holes: readonly string[]): string[] =>
  shapesOfKind(kind)
    .flatMap(({ text }) => forms(text))
    .filter((text) => namesIn(text).every((name) => holes.includes(name)))
    .map((text) => text.replaceAll('{', `{${key}.`).replaceAll('\u00a0', ' '));

// What the fact makes of a shape.
function templateFor({ kind, word, values }: Fact, { text, stable, among, alone, zero }: Shape): string {
  const isMany = (name: string) => values[name]?.kind === 'count' && values[name].value > 1;
  if (word === 'stable' && stable) return stable;
  if (values.shown && among && alone) return isMany('shown') ? among : alone;
  const { value } = values;
  if (zero && value?.kind === 'number' && Number(value.value.toFixed(value.decimals)) === 0) return zero;
  return kind === 'rank' && isMany('tied') ? text.replace(/place|position/, '$& ex æquo') : text;
}
// Case, spaces, apostrophes, quotes and the last mark do not count.
const keyOf = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[«»“”"]/gu, '')
    .replaceAll('’', "'")
    .replace(/[\s.!?…]+$/u, '')
    .replace(/\s+(?=[:,]|$)|^\s+/gu, '')
    .replace(/\s+/gu, ' ');

// The text without a hole is only filtered, not proved: the list cannot be complete, and what shows such a text says
// that it was not checked. Words that say a direction, an order or a size, without accents.
const CLAIM = [
  '(?:hauss|baiss|augment|recul|progress|regress|diminu|accroi|decroi|croiss|grimp|chut|effondr|ecroul|envol|explos|flamb|degringol|rebond|accel|ralenti|stagn|stabl|stabilis|stabilit|amelior|degrad|deterior|empir|aggrav|allong|raccourc|domin|devanc|depass|gagn|perd|maxim|minim|record|inegal|meilleur|premier(?!s? contact)|superieur|inferieur|majorit|minorit|majeur|mineur|faibl|favorabl|defavorabl|positi[fv]|negati[fv]|mauvais|spectaculair|considerabl|exceptionnel|brutal|significati[fv]|important|inchang|identiqu|constant|reduct|reduis|(?:re)?descend|declin|redress|flech|remont|retreci|accentu|attenu|intensifi|exced|surpass|rattrap|enorm|erod|amenuis|deviss|decoll|multipli|plafonn)\\p{L}*',
  'accrue?s?|decrue?s?|croit|croitre|crue?s|montent?|monte[er]?s?|montait|tomb(?:e|ent|er|ee?s?|ait)|plong(?:e|ent|er|ee?s?)',
  'bond(?:s|ir?|it|is|ies?|issent)?|booms?|essors?|ascensions?|inflation|poussees?|reprises?|cede(?:nt|r)?|largement|repli(?:s|e|ent)?|grand(?:it|i|issent|ir)|grossi(?:t|r|ssent)?|reduit(?:e|es|s)?|descente|perte?s?',
  'davantage|mieux|pires?|maxi|mini|pics?|sommets?|plafonds?|planchers?|tetes?|leaders?|seule?s?|seulement',
  'hauts?|haute(?! saison)|hautes|bas|basses?|elevee?s?|forte?s?|fortement|net|nets|nettes?|nettement|leger|legers|legeres?|legerement',
  '(?:au|en)[ -]?dessous|(?:au|en)[ -]?dessus|devant|derriere|egal|egale|egales|egaux|egalites?|meme niveau|maintien(?:t|nent)',
  'derni(?:er|ere)s? (?:places?|positions?|rangs?)|(?:arriv|class|fini)\\p{L}* derni(?:er|ere)s?|la plupart|totalite|aucune?|en berne',
  'objectifs? (?:non )?atteints?|men(?:er|e|ent) la course|ferm(?:er|e|ent) la marche|(?<!(?:une|la) )fois',
].join('|');
const CLAIMS = new RegExp(`(?<!\\p{L})(?:${CLAIM})(?!\\p{L})`, 'iu');
// Signs, arrows, pictures, what is not seen, and letters that only look like ours.
const ODD = /[\p{S}\p{C}*_<>]|(?!\p{Script=Latin})\p{L}/u;
const isRefused = (text: string) => ODD.test(text.replaceAll('\u00ad', '')) || CLAIMS.test(fold(text));

type Phrase = { text: string; spans: Span[]; fact?: Fact };
// One sentence, about one fact at most. `proven`: it must be one of our shapes.
function fillSentence(text: string, facts: ReadonlyMap<string, Fact>, proven: boolean): Phrase | HoleProblem {
  const names = namesIn(text);
  const rest = text.replace(HOLE, ' | ');
  const [key = ''] = names[0]?.split('.') ?? [];
  const isKnown = (hole: string) => {
    const [of = '', name = '', ...more] = hole.split('.');
    const fact = facts.get(of);
    return fact !== undefined && more.length === 0 && holesOf(fact).includes(name);
  };
  if (/[{}]/.test(rest) || ![...new Set(names)].every(isKnown)) return 'unknown-hole';
  // Beside a shape, even a neutral text could make it false: "Faux."
  if (proven && names.length === 0) return 'claim';
  if (figuresIn(rest).length > 0) return 'figure';
  const fact = facts.get(key);
  if (!fact) return isRefused(text) ? 'claim' : { text: typeset(text), spans: [] };

  const asked = keyOf(text);
  for (const shape of shapesOfKind(fact.kind)) {
    const index = forms(shape.text).findIndex((form) => keyOf(form.replaceAll('{', `{${key}.`)) === asked);
    if (index < 0) continue;
    const { text: filled, spans } = render(fact, forms(templateFor(fact, shape))[index] as string);
    return { text: filled + (/[.!?…]\s*$/u.test(text) ? '.' : ''), spans, fact };
  }
  return 'claim';
}

// Limits of the schema: paragraphs of a text, and half of the characters of a run, which may take two units each.
const MAX_LINES = 100;
const RUN = /.{1,2500}/gsu;
/**
 * `facts`: by the key that a hole names, "f1". A sentence with holes is one of `shapesFor`, or is refused: `claim`.
 * A text has such sentences only, or no hole at all.
 */
export function fillHoles(text: string, facts: ReadonlyMap<string, Fact>): Filled {
  const lines = text
    .split(/\r\n?|\n/)
    .map((line) => clean(line, Number.POSITIVE_INFINITY))
    .filter(Boolean);
  if (lines.length > MAX_LINES) return { problem: 'claim' };
  const proven = /[{}]/.test(text);
  const paragraphs: Paragraph[] = [];
  const spans: Span[] = [];
  const used = new Set<string>();
  let before = 0;
  for (const line of lines) {
    let written = '';
    for (const sentence of line.split(/(?<=[.!?…]) /u)) {
      const phrase = fillSentence(sentence, facts, proven);
      if (typeof phrase === 'string') return { problem: phrase };
      if (written) written += ' ';
      const start = before + written.length;
      for (const span of phrase.spans)
        spans.push({ ...span, start: start + span.start, end: start + span.end });
      if (phrase.fact) used.add(phrase.fact.id);
      written += phrase.text;
    }
    const runs = (written.match(RUN) ?? []).map((run) => ({ text: run }));
    paragraphs.push({ kind: 'body', align: 'left', runs });
    // The line break of `plainText`.
    before += written.length + 1;
  }
  return { written: { text: paragraphs, facts: [...used], spans }, proven };
}
