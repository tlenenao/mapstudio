import { comparedTo } from '../charts/describe.ts';
import { clean } from '../charts/draw.ts';
import { formatAmount, formatNumber, formatPeriodKey } from '../charts/numbers.ts';
import type { Fact } from '../facts/index.ts';
import type { DataResult, Paragraph, RichText } from '../schema/index.ts';
import { plainText, typeset } from '../text/index.ts';
import { TEMPLATES } from './templates.ts';

// `start` and `end` are places in `plainText(text)`. `value` is a key of the `values` of the fact, or "subject".
type Span = { start: number; end: number; fact: string; value: string };
export type Written = { text: RichText; facts: readonly string[]; spans: readonly Span[] };

const VERBS = {
  is: ['est', 'sont'],
  remains: ['reste', 'restent'],
  stable: ['stable', 'stables'],
  follows: ['suit', 'suivent'],
  shows: ['affiche', 'affichent'],
  stands: ['se situe', 'se situent'],
  reaches: ['atteint', 'atteignent'],
  exceeds: ['dépasse', 'dépassent'],
} as const;
const UP = { direction: 'hausse', side: 'au-dessus', height: 'haut', quantity: 'plus' };
const DOWN = { direction: 'baisse', side: 'au-dessous', height: 'bas', quantity: 'moins' };
const UNITS = {
  year: { unit: 'années', each: 'chacune', before: 'précédentes' },
  quarter: { unit: 'trimestres', each: 'chacun', before: 'précédents' },
  month: { unit: 'mois', each: 'chacun', before: 'précédents' },
};
const unitOf = (key: string) => (key.includes('Q') ? 'quarter' : key.includes('-') ? 'month' : 'year');

const nameOf = (text: string) => clean(text) || '—';
// "Les réparations" inside a sentence; "SAV" stays.
const lower = (text: string) => text.replace(/^\p{Lu}(?=[\p{Ll}\s'’])/u, (letter) => letter.toLowerCase());

function countOf({ values }: Fact, name: string): number {
  const value = values[name];
  return value?.kind === 'count' ? value.value : 0;
}
function templatesOf(fact: Fact) {
  const { kind, word } = fact;
  const stable = word === 'stable';
  switch (kind) {
    case 'change':
      return stable ? TEMPLATES.changeStable : TEMPLATES.change;
    case 'trend':
      return stable ? TEMPLATES.trendStable : TEMPLATES.trend;
    case 'gap':
      return stable ? TEMPLATES.gapStable : TEMPLATES.gap;
    case 'record':
      return TEMPLATES.record;
    case 'share': {
      if (!fact.values.shown) return TEMPLATES.share;
      return countOf(fact, 'shown') === 1 ? TEMPLATES.shareAlone : TEMPLATES.shareAmong;
    }
    case 'concentration':
      return countOf(fact, 'categories') === 1 ? TEMPLATES.concentrationInOne : TEMPLATES.concentration;
    case 'rank': {
      if (countOf(fact, 'tied') === 1) return TEMPLATES.rank;
      return countOf(fact, 'rank') === 1 ? TEMPLATES.rankTiedFirst : TEMPLATES.rankTied;
    }
  }
}

// The value of a fact, as the page writes it.
function write(fact: Fact, name: string, unit: string): string {
  const value = fact.values[name] as Fact['values'][string];
  switch (value.kind) {
    case 'number': {
      if (name !== 'change' && name !== 'gap')
        return formatNumber(value.value, { decimals: value.decimals, unit: clean(value.unit, 60) });
      // Rounded as in `changeOf`, to give the figure of the key figure; the words say the direction.
      const amount = Math.round(Math.abs(value.value) * 10) / 10;
      return formatAmount({ amount, unit: value.unit === 'point' ? 'point' : '%' });
    }
    case 'count': {
      if (name === 'rank') return value.value === 1 ? 'première' : `${value.value}ᵉ`;
      const count = formatNumber(value.value, { decimals: 0, unit: '' });
      return name === 'periods' ? `${count}\u00a0${unit}` : count;
    }
    case 'period': {
      const quarter = unitOf(value.key) === 'quarter';
      const before = name === 'period' ? (quarter ? 'au ' : 'en ') : quarter ? 'le ' : '';
      return before + formatPeriodKey(value.key);
    }
    case 'fraction':
      return `${value.one}/${value.of}`;
    case 'name':
      return name === 'compared'
        ? comparedTo({ compare: value.text } as DataResult) || 'par rapport à la période de comparaison'
        : nameOf(value.text);
  }
}

type Phrase = { text: string; spans: Span[] };
function phrase(fact: Fact): Phrase {
  const { id, word, values, provisional } = fact;
  const sentence = clean(fact.subject.sentence?.subject ?? '');
  const templates = templatesOf(fact)[sentence ? 'sentence' : 'name'];
  // The same fact always has the same wording.
  const chosen = Array.from(id).reduce((sum, letter) => sum + (letter.codePointAt(0) as number), 0);
  const template = templates[chosen % templates.length] as string;

  const key = values.period ?? values.to;
  const { unit, each, before } = UNITS[unitOf(key?.kind === 'period' ? key.key : '')];
  const up = word === 'up' || word === 'above';
  const number = fact.subject.sentence?.plural ? 1 : 0;
  const subject = sentence || nameOf(fact.subject.name);
  const words: Record<string, string> = {
    ...(up ? UP : DOWN),
    ...Object.fromEntries(Object.entries(VERBS).map(([name, forms]) => [name, forms[number]])),
    moves: (up ? ['augmente', 'augmentent'] : ['recule', 'reculent'])[number] as string,
    each,
    before,
  };

  let text = '';
  const spans: Span[] = [];
  // One piece out of two is the name of a hole.
  for (const [i, piece] of typeset(template)
    .split(/\{(\w+)\}/)
    .entries()) {
    const fixed = i % 2 === 0 ? piece : words[piece];
    if (fixed !== undefined) {
      text += fixed;
      continue;
    }
    const about = piece === 'subject' || piece === 'topic';
    const written = piece === 'subject' ? subject : about ? lower(subject) : write(fact, piece, unit);
    const start = text.length;
    text += written;
    spans.push({ start, end: text.length, fact: id, value: about ? 'subject' : piece });
  }
  return { text: provisional ? `${text} (données provisoires)` : text, spans };
}

function assemble(kind: Paragraph['kind'], facts: readonly Fact[], end = '.'): Written {
  const text: Paragraph[] = [];
  const spans: Span[] = [];
  let before = 0;
  for (const item of facts.map(phrase)) {
    const line = item.text + end;
    text.push({ kind, align: 'left', runs: [{ text: line }] });
    for (const span of item.spans)
      spans.push({ ...span, start: before + span.start, end: before + span.end });
    // The line break of `plainText`.
    before += line.length + 1;
  }
  return { text, facts: facts.map(({ id }) => id), spans };
}

export const phraseOf = (fact: Fact): Written => assemble('body', [fact]);
/** One item for each fact, in the order given. */
export const takeaways = (facts: readonly Fact[], max: number): Written =>
  assemble('bullet', facts.slice(0, max));

const MAX_TITLE = 90;
const join = (parts: (string | null)[]) =>
  parts
    .map((part) => clean(part ?? ''))
    .filter(Boolean)
    .join(', ');
/** The first fact, or what the page is about when there is none or its sentence is too long. */
export function titleFrom(
  facts: readonly Fact[],
  { subject, entity, period }: { subject: string; entity: string | null; period: string },
): Written {
  const title = assemble('heading', facts.slice(0, 1), '');
  if (title.text.length > 0 && plainText(title.text).length <= MAX_TITLE) return title;
  const text = join([subject, entity, period]);
  return {
    text: text ? [{ kind: 'heading', align: 'left', runs: [{ text }] }] : [],
    facts: [],
    spans: [],
  };
}

export function subtitleFrom(context: {
  entity: string | null;
  period: string;
  provisional: boolean;
}): string {
  const text = join([context.entity, context.period]);
  // The name of an entity is copied as it is; a period begins with a small letter.
  const begun = clean(context.entity ?? '') ? text : text.replace(/^./u, (letter) => letter.toUpperCase());
  return context.provisional ? `${begun} (données provisoires)`.trimStart() : begun;
}
