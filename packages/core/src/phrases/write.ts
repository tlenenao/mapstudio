import { comparedTo } from '../charts/describe.ts';
import { clean } from '../charts/draw.ts';
import { formatAmount, formatNumber, formatPeriodKey } from '../charts/numbers.ts';
import type { Fact } from '../facts/index.ts';
import type { DataResult, Paragraph, RichText } from '../schema/index.ts';
import { plainText, typeset } from '../text/index.ts';
import { TEMPLATES } from './templates.ts';

// `start` and `end` are places in `plainText(text)`, before `typeset`, which may add characters. `value` is a key of the `values` of the fact, or "subject".
export type Span = { start: number; end: number; fact: string; value: string };
export type Written = { text: RichText; facts: readonly string[]; spans: readonly Span[] };

export const VERBS = {
  is: ['est', 'sont'],
  remains: ['reste', 'restent'],
  stable: ['stable', 'stables'],
  follows: ['suit', 'suivent'],
  shows: ['affiche', 'affichent'],
  stands: ['se situe', 'se situent'],
  reaches: ['atteint', 'atteignent'],
  exceeds: ['dépasse', 'dépassent'],
  own: ['son', 'leur'],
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
const small = (letter: string) => letter.toLowerCase();
// Inside a sentence, only an article loses its capital: the rest may be a proper noun.
const lower = (text: string) => text.replace(/^(?:L(?=['’])|(?:Le|La|Les|Un|Une|Des|Du)(?=\s))/, small);
// The name of a dimension is a common noun, unless it is an acronym: as in the description of a chart.
const breakdownOf = (text: string) => clean(text).replace(/^\p{Lu}(?!\p{Lu})/u, small) || 'catégorie';
// Never 0 or 100 for a share that is only near.
function shareOf(value: number): string {
  const tenths = Math.round(value * 10);
  const written = (amount: number) => formatNumber(amount, { decimals: 1, unit: '%' });
  if (tenths === 0 && value > 0) return `moins de ${written(0.1)}`;
  return tenths === 1000 && value < 100 - 1e-9 ? `plus de ${written(99.9)}` : written(value);
}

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
      return TEMPLATES.concentration;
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
      if (name === 'share') return shareOf(value.value);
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
      // As a rank: "2ᵉ trim.", "1ᵉʳ trim.".
      return (
        before +
        formatPeriodKey(value.key)
          .replace(/^(\d)e /, '$1ᵉ ')
          .replace(/^1er /, '1ᵉʳ ')
      );
    }
    case 'name':
      if (name === 'breakdown') return breakdownOf(value.text);
      return name === 'compared'
        ? comparedTo({ compare: value.text } as DataResult) || 'par rapport à la période de comparaison'
        : nameOf(value.text);
  }
}

type Phrase = { text: string; spans: Span[] };
/** A template, filled with a fact. */
export function render(fact: Fact, template: string): Phrase {
  const { id, word, values, provisional } = fact;
  const sentence = clean(fact.subject.sentence?.subject ?? '');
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
    total: values.among?.kind === 'name' ? `du total, ${values.among.text}` : 'du total',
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
  // The catalogue writes the subject as inside a sentence; a name alone is copied as it is.
  if (sentence) text = text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return { text: provisional ? `${text} (données provisoires)` : text, spans };
}
function phrase(fact: Fact, wording = 0): Phrase {
  const templates = templatesOf(fact)[clean(fact.subject.sentence?.subject ?? '') ? 'sentence' : 'name'];
  // The same fact always has the same wording. `wording`: 1 for the other one.
  const chosen = Array.from(fact.id).reduce(
    (sum, letter) => sum + (letter.codePointAt(0) as number),
    wording,
  );
  return render(fact, templates[chosen % templates.length] as string);
}

function assemble(kind: Paragraph['kind'], facts: readonly Fact[], end = '.', wording = 0): Written {
  const text: Paragraph[] = [];
  const spans: Span[] = [];
  let before = 0;
  for (const item of facts.map((fact) => phrase(fact, wording))) {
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
// No period that the page writes is as long.
const MAX_PERIOD = 60;
const cut = (text: string, limit: number) => (text.length > limit ? clean(text, limit - 1) : text);
// What a page is about, on one line. Beyond `limit`, the longest name is cut, or both, never the period.
function aboutOf(names: (string | null)[], period: string, limit = Number.POSITIVE_INFINITY): string {
  const end = clean(period, MAX_PERIOD);
  const [first = '', second = ''] = names.map((name) => clean(name ?? '')).filter(Boolean);
  // The name of a subject or an entity is copied as it is; a period begins with a small letter.
  if (!first) return end.replace(/^./u, (letter) => letter.toUpperCase());
  const room = limit - [first, second, end].filter(Boolean).join(', ').length + first.length + second.length;
  const last = cut(second, Math.max(Math.floor(room / 2), room - first.length));
  return [cut(first, room - last.length), last, end].filter(Boolean).join(', ');
}
/** The first fact, or what the page is about when there is none or its sentences are too long. */
export function titleFrom(
  facts: readonly Fact[],
  { subject, entity, period }: { subject: string; entity: string | null; period: string },
): Written {
  for (const wording of [0, 1]) {
    const title = assemble('heading', facts.slice(0, 1), '', wording);
    if (title.text.length > 0 && plainText(title.text).length <= MAX_TITLE) return title;
  }
  // Alone, the name of an entity is never cut: two of them may begin with the same words.
  const text = aboutOf([subject, entity], period, subject ? MAX_TITLE : undefined);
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
  const text = aboutOf([context.entity], context.period);
  return context.provisional ? `${text} (données provisoires)`.trimStart() : text;
}
