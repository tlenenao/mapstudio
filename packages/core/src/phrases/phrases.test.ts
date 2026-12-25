import { expect, test } from 'vitest';
import { describeKpi } from '../charts/describe.ts';
import { type Fact, type FactKind, type FactValue, factsOf, type Sentence } from '../facts/index.ts';
import { random, randomInput } from '../facts/testing/index.ts';
import { richTextSchema } from '../schema/index.ts';
import { missingGlyphs, plainText } from '../text/index.ts';
import { ALL_TEMPLATES } from './templates.ts';
import { phraseOf, subtitleFrom, takeaways, titleFrom, type Written } from './write.ts';

const REPAIRS: Sentence = { subject: 'Les réparations', plural: true };
const WAIT: Sentence = { subject: 'L’attente moyenne', plural: false };

const count = (value: number): FactValue => ({ kind: 'count', value });
const name = (text: string): FactValue => ({ kind: 'name', text });
const period = (key: string): FactValue => ({ kind: 'period', key });
const number = (value: number, unit = '%', decimals = 1): FactValue => ({
  kind: 'number',
  value,
  unit,
  decimals,
});
const factOf = (
  kind: FactKind,
  word: Fact['word'],
  values: Fact['values'],
  sentence: Sentence | null = REPAIRS,
  changes: Partial<Fact> = {},
): Fact => ({
  id: 'a',
  kind,
  indicator: 'repairs@1',
  subject: { name: sentence === WAIT ? 'Attente moyenne' : 'Réparations', sentence },
  word,
  sense: 'neutral',
  values,
  provisional: false,
  score: 1,
  ...changes,
});
// "~": a space that does not break; "_": a narrow one.
const visible = (text: string) => text.replaceAll('\u00a0', '~').replaceAll('\u202f', '_');
const read = ({ text }: Written) => visible(plainText(text));
// Every wording of a fact: the identifier chooses it.
const wordings = (fact: Fact) =>
  [...new Set(['a', 'b', 'c', 'd'].map((id) => read(phraseOf({ ...fact, id }))))].sort();

const change = (value: number, unit = '%', compare = 'previous-year') => ({
  change: number(value, unit),
  compared: name(compare),
});
const YEAR = 'par rapport à la même période de l’année précédente';
const gap = (value: number) => ({ gap: number(value, 'point'), reference: name('Ensemble') });
const trend = (from: string, to: string) => ({
  pace: number(14.4),
  periods: count(5),
  from: period(from),
  to: period(to),
});
const record = (key: string, value = number(1240, '', 0)) => ({
  value,
  period: period(key),
  periods: count(3),
});
const share = (changes: Fact['values'] = {}) => ({
  category: name('Indigo'),
  share: number(21.25),
  breakdown: name('Zone'),
  ...changes,
});
const CONCENTRATION = { categories: count(2), share: number(55), breakdown: name('Zone') };
const rank = (place: number, tied = 1) => ({
  rank: count(place),
  of: count(8),
  tied: count(tied),
  entity: name('Émeraude'),
});

// The whole list, for a person to read: each template, plural, singular, and without a sentence.
const LIST: [string, FactKind, Fact['word'], Fact['values'], Sentence | null, string[]][] = [
  [
    'rise, plural',
    'change',
    'up',
    change(20),
    REPAIRS,
    [`Les réparations augmentent de 20_% ${YEAR}.`, `Les réparations sont en hausse de 20_% ${YEAR}.`],
  ],
  [
    'fall, singular',
    'change',
    'down',
    change(-1.5, 'point', 'previous-period'),
    WAIT,
    [
      'L’attente moyenne est en baisse de 1,5~point par rapport à la période précédente.',
      'L’attente moyenne recule de 1,5~point par rapport à la période précédente.',
    ],
  ],
  [
    'rise, no sentence',
    'change',
    'up',
    change(20),
    null,
    [`Réparations~: en hausse de 20_% ${YEAR}.`, `Réparations~: hausse de 20_% ${YEAR}.`],
  ],
  [
    'fall, no sentence',
    'change',
    'down',
    change(-4, 'point'),
    null,
    [`Réparations~: baisse de 4~points ${YEAR}.`, `Réparations~: en baisse de 4~points ${YEAR}.`],
  ],
  [
    'stable, plural',
    'change',
    'stable',
    change(0.04),
    REPAIRS,
    [`Les réparations restent stables ${YEAR}.`, `Les réparations sont stables ${YEAR}.`],
  ],
  [
    'stable, singular',
    'change',
    'stable',
    change(0),
    WAIT,
    [`L’attente moyenne est stable ${YEAR}.`, `L’attente moyenne reste stable ${YEAR}.`],
  ],
  ['stable, no sentence', 'change', 'stable', change(0), null, [`Réparations~: niveau stable ${YEAR}.`]],
  [
    'trend up, plural, months',
    'trend',
    'up',
    trend('2024-04', '2024-08'),
    REPAIRS,
    [
      'Entre avril 2024 et août 2024, les réparations affichent une tendance à la hausse.',
      'Les réparations suivent une tendance à la hausse sur 5~mois, entre avril 2024 et août 2024.',
    ],
  ],
  [
    'trend down, singular, quarters',
    'trend',
    'down',
    trend('2023-Q1', '2024-Q1'),
    WAIT,
    [
      'Entre le 1er trim. 2023 et le 1er trim. 2024, l’attente moyenne affiche une tendance à la baisse.',
      'L’attente moyenne suit une tendance à la baisse sur 5~trimestres, entre le 1er trim. 2023 et le 1er trim. 2024.',
    ],
  ],
  [
    'trend up, no sentence, years',
    'trend',
    'up',
    trend('2020', '2024'),
    null,
    [
      'Réparations~: tendance à la hausse entre 2020 et 2024.',
      'Réparations~: tendance à la hausse sur 5~années, entre 2020 et 2024.',
    ],
  ],
  [
    'trend stable, plural',
    'trend',
    'stable',
    trend('2024-04', '2024-08'),
    REPAIRS,
    [
      'Entre avril 2024 et août 2024, les réparations restent globalement stables.',
      'Les réparations restent globalement stables sur 5~mois, entre avril 2024 et août 2024.',
    ],
  ],
  [
    'trend stable, singular',
    'trend',
    'stable',
    trend('2020', '2024'),
    WAIT,
    [
      'Entre 2020 et 2024, l’attente moyenne reste globalement stable.',
      'L’attente moyenne reste globalement stable sur 5~années, entre 2020 et 2024.',
    ],
  ],
  [
    'trend stable, no sentence',
    'trend',
    'stable',
    trend('2020', '2024'),
    null,
    [
      'Réparations~: tendance stable entre 2020 et 2024.',
      'Réparations~: tendance stable sur 5~années, entre 2020 et 2024.',
    ],
  ],
  [
    'gap above, plural',
    'gap',
    'above',
    gap(3),
    REPAIRS,
    [
      'Les réparations se situent 3~points au-dessus de la référence «~Ensemble~».',
      'Par rapport à la référence «~Ensemble~», les réparations se situent 3~points plus haut.',
    ],
  ],
  [
    'gap below, singular',
    'gap',
    'below',
    gap(-1),
    WAIT,
    [
      'L’attente moyenne se situe 1~point au-dessous de la référence «~Ensemble~».',
      'Par rapport à la référence «~Ensemble~», l’attente moyenne se situe 1~point plus bas.',
    ],
  ],
  [
    'gap above, no sentence',
    'gap',
    'above',
    gap(3),
    null,
    [
      'Réparations~: 3~points au-dessus de la référence «~Ensemble~».',
      'Réparations~: 3~points de plus que la référence «~Ensemble~».',
    ],
  ],
  [
    'gap below, no sentence',
    'gap',
    'below',
    gap(-3),
    null,
    [
      'Réparations~: 3~points au-dessous de la référence «~Ensemble~».',
      'Réparations~: 3~points de moins que la référence «~Ensemble~».',
    ],
  ],
  [
    'no gap, plural',
    'gap',
    'stable',
    gap(0),
    REPAIRS,
    [
      'Les réparations se situent au même niveau que la référence «~Ensemble~».',
      'Par rapport à la référence «~Ensemble~», les réparations se situent au même niveau.',
    ],
  ],
  [
    'no gap, singular',
    'gap',
    'stable',
    gap(0),
    WAIT,
    [
      'L’attente moyenne se situe au même niveau que la référence «~Ensemble~».',
      'Par rapport à la référence «~Ensemble~», l’attente moyenne se situe au même niveau.',
    ],
  ],
  [
    'no gap, no sentence',
    'gap',
    'stable',
    gap(0),
    null,
    [
      'Réparations~: au même niveau que la référence «~Ensemble~».',
      'Réparations~: même niveau que la référence «~Ensemble~».',
    ],
  ],
  [
    'record, plural, months',
    'record',
    'highest',
    record('2024-04'),
    REPAIRS,
    [
      'Avec 1_240 en avril 2024, les réparations dépassent leur niveau de chacun des 3~mois précédents.',
      'Les réparations atteignent 1_240 en avril 2024, plus que lors de chacun des 3~mois précédents.',
    ],
  ],
  [
    'record, singular, quarters',
    'record',
    'highest',
    record('2024-Q2', number(12, 'min')),
    WAIT,
    [
      'Avec 12,0~min au 2e trim. 2024, l’attente moyenne dépasse son niveau de chacun des 3~trimestres précédents.',
      'L’attente moyenne atteint 12,0~min au 2e trim. 2024, plus que lors de chacun des 3~trimestres précédents.',
    ],
  ],
  [
    'record, no sentence, years',
    'record',
    'highest',
    record('2024'),
    null,
    [
      'Réparations~: 1_240 en 2024, au-dessus du niveau de chacune des 3~années précédentes.',
      'Réparations~: 1_240 en 2024, plus que lors de chacune des 3~années précédentes.',
    ],
  ],
  [
    'share, plural',
    'share',
    null,
    share(),
    REPAIRS,
    [
      'Pour les réparations, dans la répartition par zone, «~Indigo~» arrive en tête, avec 21,3_% du total.',
      'Pour les réparations, dans la répartition par zone, «~Indigo~» est en tête, avec 21,3_% du total.',
    ],
  ],
  [
    'share, no sentence',
    'share',
    null,
    share(),
    null,
    [
      'Réparations, répartition par zone~: «~Indigo~» arrive en tête, avec 21,3_% du total.',
      'Réparations, répartition par zone~: «~Indigo~» est en tête, avec 21,3_% du total.',
    ],
  ],
  [
    'share among those shown, plural',
    'share',
    null,
    share({ shown: count(6) }),
    REPAIRS,
    [
      'Pour les réparations, dans la répartition par zone, parmi les 6~catégories affichées, «~Indigo~» arrive en tête, avec 21,3_% du total.',
      'Pour les réparations, dans la répartition par zone, «~Indigo~» arrive en tête parmi les 6~catégories affichées, avec 21,3_% du total.',
    ],
  ],
  [
    'share among those shown, no sentence',
    'share',
    null,
    share({ shown: count(6) }),
    null,
    [
      'Réparations, répartition par zone~: parmi les 6~catégories affichées, «~Indigo~» arrive en tête, avec 21,3_% du total.',
      'Réparations, répartition par zone~: «~Indigo~» arrive en tête parmi les 6~catégories affichées, avec 21,3_% du total.',
    ],
  ],
  [
    'share of the only one shown, plural',
    'share',
    null,
    share({ shown: count(1) }),
    REPAIRS,
    [
      'Pour les réparations, dans la répartition par zone, la seule catégorie affichée, «~Indigo~», représente 21,3_% du total.',
      'Pour les réparations, dans la répartition par zone, «~Indigo~», seule catégorie affichée, représente 21,3_% du total.',
    ],
  ],
  [
    'share of the only one shown, no sentence',
    'share',
    null,
    share({ shown: count(1) }),
    null,
    [
      'Réparations, répartition par zone~: la seule catégorie affichée, «~Indigo~», représente 21,3_% du total.',
      'Réparations, répartition par zone~: «~Indigo~», seule catégorie affichée, représente 21,3_% du total.',
    ],
  ],
  [
    'concentration, plural',
    'concentration',
    null,
    CONCENTRATION,
    REPAIRS,
    [
      'Pour les réparations, dans la répartition par zone, 2~catégories représentent ensemble 55,0_% du total.',
      'Pour les réparations, dans la répartition par zone, 2~catégories réunissent 55,0_% du total.',
    ],
  ],
  [
    'concentration, no sentence',
    'concentration',
    null,
    CONCENTRATION,
    null,
    [
      'Réparations, répartition par zone~: 2~catégories représentent ensemble 55,0_% du total.',
      'Réparations, répartition par zone~: 2~catégories réunissent 55,0_% du total.',
    ],
  ],
  [
    'first, plural',
    'rank',
    'highest',
    rank(1),
    REPAIRS,
    [
      'Pour les réparations, «~Émeraude~» arrive en première~position sur 8, par ordre décroissant.',
      'Pour les réparations, «~Émeraude~» occupe la première~place sur 8, par ordre décroissant.',
    ],
  ],
  [
    'third, singular',
    'rank',
    null,
    rank(3),
    WAIT,
    [
      'Pour l’attente moyenne, «~Émeraude~» arrive en 3ᵉ~position sur 8, par ordre décroissant.',
      'Pour l’attente moyenne, «~Émeraude~» occupe la 3ᵉ~place sur 8, par ordre décroissant.',
    ],
  ],
  [
    'third, no sentence',
    'rank',
    null,
    rank(3),
    null,
    [
      'Réparations~: «~Émeraude~» arrive en 3ᵉ~position sur 8, par ordre décroissant.',
      'Réparations~: «~Émeraude~» occupe la 3ᵉ~place sur 8, par ordre décroissant.',
    ],
  ],
  [
    'second with another, plural',
    'rank',
    null,
    rank(2, 2),
    REPAIRS,
    [
      'Pour les réparations, «~Émeraude~» est 2ᵉ~ex æquo sur 8, par ordre décroissant.',
      'Pour les réparations, «~Émeraude~» se classe 2ᵉ~ex æquo sur 8, par ordre décroissant.',
    ],
  ],
  [
    'second with another, no sentence',
    'rank',
    null,
    rank(2, 2),
    null,
    [
      'Réparations~: «~Émeraude~» est 2ᵉ~ex æquo sur 8, par ordre décroissant.',
      'Réparations~: «~Émeraude~» se classe 2ᵉ~ex æquo sur 8, par ordre décroissant.',
    ],
  ],
  [
    'first with another, plural',
    'rank',
    'highest',
    rank(1, 2),
    REPAIRS,
    [
      'Pour les réparations, «~Émeraude~» arrive en première~position ex æquo sur 8, par ordre décroissant.',
      'Pour les réparations, «~Émeraude~» occupe la première~place ex æquo sur 8, par ordre décroissant.',
    ],
  ],
  [
    'first with another, no sentence',
    'rank',
    'highest',
    rank(1, 2),
    null,
    [
      'Réparations~: «~Émeraude~» arrive en première~position ex æquo sur 8, par ordre décroissant.',
      'Réparations~: «~Émeraude~» occupe la première~place ex æquo sur 8, par ordre décroissant.',
    ],
  ],
];
test.each(LIST)('%s', (_, kind, word, values, sentence, expected) => {
  expect(wordings(factOf(kind, word, values, sentence))).toEqual([...expected].sort());
});
test('each template is in the list', () => {
  const sentences = LIST.flatMap(([, , , , , expected]) => expected);
  for (const template of ALL_TEMPLATES) {
    const pattern = template
      .split(/\{\w+\}/)
      .map((piece) => RegExp.escape(visible(piece)).replaceAll('\\x20', '[ ~]'))
      .join('.+');
    expect(
      sentences.some((sentence) => new RegExp(`^${pattern}\\.$`, 'u').test(sentence)),
      template,
    ).toBe(true);
  }
});

test('no template holds a figure', () => {
  expect(ALL_TEMPLATES.length).toBeGreaterThan(0);
  for (const template of ALL_TEMPLATES) {
    expect(template.replace(/\{\w+\}/g, '')).not.toMatch(
      /\p{N}|(?<!\p{L})(?:deux|trois|quatre|cinq|six|sept|huit|neuf|dix|premi|second|moitié|tiers|quart|double)/iu,
    );
  }
});

const samples = (length: number): Fact[][] =>
  Array.from({ length }, (_, seed) => {
    const { pick } = random(seed + 1);
    const sentence = pick([null, REPAIRS, WAIT, { subject: 'Les vélos de 24 pouces', plural: true }]);
    return factsOf([{ ...randomInput(seed + 1), sentence }], 'reference');
  });
const uncovered = ({ text, spans }: Written) =>
  spans.reduce(
    (left, { start, end }) => left.slice(0, start) + ' '.repeat(end - start) + left.slice(end),
    plainText(text),
  );
test('every figure of a text comes from a fact', () => {
  const kinds = new Set<string>();
  for (const facts of samples(200)) {
    const written = takeaways(facts, 5);
    expect(uncovered(written)).not.toMatch(/\d/);
    for (const { fact, value } of written.spans) {
      const values = facts.find(({ id }) => id === fact)?.values ?? {};
      expect(value === 'subject' || Object.hasOwn(values, value)).toBe(true);
    }
    for (const { kind } of facts) kinds.add(kind);
  }
  expect(kinds.size).toBe(7);
});
test('every text can be stored, has no hole left, and the fonts have its characters', () => {
  for (const facts of samples(200)) {
    const { text } = takeaways(facts, 5);
    expect(richTextSchema.parse(text)).toEqual(text);
    expect(plainText(text)).not.toMatch(/[{}]|undefined|NaN| {2}|\.\./);
    expect(missingGlyphs(text, 'Source Sans 3')).toEqual([]);
    expect(missingGlyphs(text, 'Source Serif 4')).toEqual([]);
  }
});
test('sentences say what the data say, in the words of the key figure', () => {
  let [changes, shares] = [0, 0];
  for (let seed = 1; seed <= 400; seed++) {
    const input = randomInput(seed);
    const { result } = input;
    for (const fact of factsOf([input], 'reference')) {
      const written = phraseOf(fact);
      const plain = plainText(written.text);
      const at = (value: string) => {
        const span = written.spans.find((span) => span.value === value);
        return span ? plain.slice(span.start, span.end) : '';
      };
      if (fact.kind === 'change') {
        changes++;
        const rises = (result.total ?? 0) > (result.previousTotal ?? 0);
        const [word, other] = rises ? ['hausse', 'baisse'] : ['baisse', 'hausse'];
        const kpi = describeKpi('', result);
        if (plain.includes('stable')) expect(kpi).toContain('Stable par rapport');
        else {
          expect(kpi.toLowerCase()).toContain(`${word} de ${at('change')} par rapport`);
          expect(plain).toContain(`${word} de ${at('change')} par rapport`);
          expect(plain).not.toContain(other);
        }
      }
      if (fact.kind === 'share') {
        shares++;
        const named = result.points.filter(({ key }) => !key.startsWith('__'));
        const largest = named.reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a));
        const unknown = result.points.find(({ key }) => key === '__none__')?.value ?? 0;
        expect(at('category')).toBe(largest.label);
        expect(largest.value).toBeGreaterThan(unknown);
        const figure = Number(at('share').replace(',', '.').replace(/\s%$/, ''));
        expect(Math.abs(figure - (100 * (largest.value ?? 0)) / (result.total ?? 0))).toBeLessThan(0.1);
      }
    }
  }
  expect(Math.min(changes, shares)).toBeGreaterThan(30);
});
test('two breakdowns of one indicator do not contradict each other', () => {
  const by = (label: string) => read(phraseOf(factOf('share', null, share({ breakdown: name(label) }))));
  expect(by('Zone')).toContain('répartition par zone');
  expect(by('Type')).toContain('répartition par type');
});
test('a span gives the place of its value', () => {
  const written = phraseOf(factOf('change', 'down', change(-20), WAIT));
  const plain = plainText(written.text);
  expect(written.facts).toEqual(['a']);
  expect(
    written.spans.map(({ start, end, ...from }) => ({ text: visible(plain.slice(start, end)), ...from })),
  ).toEqual([
    { text: 'L’attente moyenne', fact: 'a', value: 'subject' },
    { text: '20_%', fact: 'a', value: 'change' },
    { text: YEAR, fact: 'a', value: 'compared' },
  ]);
});

test('a number is written as beside a key figure, without a sign', () => {
  const amount = (value: number, unit = '%') =>
    read(phraseOf(factOf('change', 'down', change(value, unit), null)));
  expect(amount(-0.25)).toContain('baisse de 0,3_%');
  expect(amount(-2, 'point')).toContain('baisse de 2~points');
  expect(amount(-1234.5)).toContain('baisse de 1_234,5_%');
});
test('a change is rounded before its unit agrees', () => {
  expect(read(phraseOf(factOf('change', 'up', change(1.96, 'point'))))).toContain('de 2~points ');
});
test('a unit is one line of readable text', () => {
  const unit = phraseOf(
    factOf('record', 'highest', record('2024', number(12, `m\u0000\n${'x'.repeat(100)}`))),
  );
  expect(read(unit)).toContain(`12,0~m ${'x'.repeat(57)}… `);
});
test('a comparison that is not known keeps a true wording', () => {
  expect(read(phraseOf(factOf('change', 'up', change(20, '%', 'none'))))).toMatch(
    /de 20_% par rapport à la période de comparaison\.$/,
  );
});
test('the name of a category is copied as it is', () => {
  for (const text of ['{share} <b>vélos</b>', 'dit "le grand"', '$& $1', 'x'.repeat(200)]) {
    expect(read(phraseOf(factOf('share', null, share({ category: name(text) }))))).toContain(`«~${text}~»`);
  }
  const long = phraseOf(factOf('share', null, share({ category: name(`${'x'.repeat(200)}yz`) })));
  expect(read(long)).toContain(`«~${'x'.repeat(200)}…~»`);
  const unreadable = phraseOf(factOf('share', null, share({ category: name('a\u0000\n\u202eb') })));
  expect(read(unreadable)).toContain('«~a b~»');
  expect(read(phraseOf(factOf('share', null, share({ category: name(' ') }))))).toContain('«~—~»');
});
test('a name with a figure is covered', () => {
  const written = phraseOf(factOf('share', null, share({ category: name('Lot 12') })));
  expect(uncovered(written)).not.toMatch(/\d/);
  const plain = plainText(written.text);
  expect(written.spans.find(({ start, end }) => plain.slice(start, end) === 'Lot 12')?.value).toBe(
    'category',
  );
});
test.each([
  ["L'attente moyenne", "l'attente moyenne"],
  ['Un délai', 'un délai'],
  ['Le SAV', 'le SAV'],
  ['Des vélos', 'des vélos'],
  ['SAV', 'SAV'],
  // Only an article loses its capital: the rest may be a proper noun.
  ['Paris', 'Paris'],
  ['Mme Martin', 'Mme Martin'],
  ['Lestrade', 'Lestrade'],
  ['À-coups', 'À-coups'],
])('the subject %j inside a sentence', (subject, expected) => {
  const written = phraseOf(factOf('rank', null, rank(3), { subject, plural: false }));
  expect(read(written).startsWith(`Pour ${expected}, `)).toBe(true);
});
test('a subject without anything to read counts as none', () => {
  expect(read(phraseOf(factOf('rank', null, rank(3), { subject: ' ', plural: false })))).toMatch(
    /^Réparations~: /,
  );
});
test.each([
  ['Type de réparation', 'type de réparation'],
  ['État', 'état'],
  ['SAV', 'SAV'],
  ['Lot 12', 'lot 12'],
  ['Zone\u0000\n\u202enord', 'zone nord'],
  ['', 'catégorie'],
])('the breakdown %j is written %j', (label, expected) => {
  const written = phraseOf(factOf('share', null, share({ breakdown: name(label) })));
  expect(read(written)).toContain(`, dans la répartition par ${expected}, `);
  expect(uncovered(written)).not.toMatch(/\d/);
});
test.each([
  [0.04, 'moins de 0,1_%'],
  [0.05, '0,1_%'],
  [99.94, '99,9_%'],
  [99.96, 'plus de 99,9_%'],
  [100, '100,0_%'],
  [100 - 1e-12, '100,0_%'],
])('a share of %d is written %j', (value, expected) => {
  const written = phraseOf(factOf('share', null, share({ share: number(value) })));
  const { start, end } = written.spans.find((span) => span.value === 'share') ?? { start: 0, end: 0 };
  expect(visible(plainText(written.text).slice(start, end))).toBe(expected);
});

test('provisional: said once in each item', () => {
  const facts = [
    factOf('change', 'up', change(20), REPAIRS, { provisional: true }),
    factOf('concentration', null, CONCENTRATION, null, {
      id: 'b',
      provisional: true,
    }),
  ];
  const lines = read(takeaways(facts, 5)).split('\n');
  expect(lines).toHaveLength(2);
  for (const line of lines) expect(line).toMatch(/^[^()]+ \(données provisoires\)\.$/);
  const still = factOf('gap', 'stable', gap(0), null, { provisional: true });
  expect(read(titleFrom([still], FALLBACK))).toMatch(/«~Ensemble~» \(données provisoires\)$/);
});
test('one item for each fact, up to the number asked for', () => {
  const facts = ['a', 'b', 'c'].map((id) => factOf('change', 'up', change(20), REPAIRS, { id }));
  const written = takeaways(facts, 2);
  expect(written.text.map(({ kind }) => kind)).toEqual(['bullet', 'bullet']);
  expect(written.facts).toEqual(['a', 'b']);
  const plain = plainText(written.text);
  const figures = written.spans.filter(({ value }) => value === 'change');
  expect(figures.map(({ start, end, fact }) => [visible(plain.slice(start, end)), fact])).toEqual([
    ['20_%', 'a'],
    ['20_%', 'b'],
  ]);
  expect(takeaways([], 5)).toEqual({ text: [], facts: [], spans: [] });
});

const FALLBACK = { subject: 'Réparations', entity: 'Cobalt', period: 'année 2024' };
test('a title is the best fact, without its full stop', () => {
  const facts = [
    factOf('concentration', null, CONCENTRATION, null, { id: 'b' }),
    factOf('change', 'up', change(20)),
  ];
  const title = titleFrom(facts, FALLBACK);
  expect(title.text.map(({ kind }) => kind)).toEqual(['heading']);
  expect(title.facts).toEqual(['b']);
  expect(read(title)).toMatch(/^Réparations, répartition par zone~: 2~catégories .* du total$/);
});
test('a title takes the other wording rather than none', () => {
  // One of the two is too long.
  const facts = ['a', 'b'].map((id) => factOf('trend', 'up', trend('2023-01', '2023-12'), REPAIRS, { id }));
  const lengths = facts.map((fact) => plainText(phraseOf(fact).text).length - 1);
  expect(Math.max(...lengths)).toBeGreaterThan(90);
  expect(Math.min(...lengths)).toBeLessThanOrEqual(90);
  const titles = facts.map((fact) => titleFrom([fact], FALLBACK));
  expect(titles.map(({ facts }) => facts)).toEqual([['a'], ['b']]);
  expect(titles.map(({ text }) => plainText(text).length)).toEqual([
    Math.min(...lengths),
    Math.min(...lengths),
  ]);
});
test('a title has at most 90 characters', () => {
  const titleOf = (length: number) => {
    const subject = { name: 'x'.repeat(length), sentence: null };
    const fact = factOf('change', 'stable', change(0), null, { subject });
    return plainText(titleFrom([fact], FALLBACK).text);
  };
  const longest = 90 - (titleOf(10).length - 10);
  expect(titleOf(longest)).toHaveLength(90);
  expect(titleOf(longest + 1)).toBe('Réparations, Cobalt, année 2024');
});
test('without a fact, a title says what the page is about', () => {
  expect(titleFrom([], FALLBACK)).toEqual({
    text: [{ kind: 'heading', align: 'left', runs: [{ text: 'Réparations, Cobalt, année 2024' }] }],
    facts: [],
    spans: [],
  });
  expect(read(titleFrom([], { ...FALLBACK, entity: null }))).toBe('Réparations, année 2024');
  expect(titleFrom([], { subject: '', entity: null, period: '' }).text).toEqual([]);
});
test('a title that says what the page is about has at most 90 characters, and its whole period', () => {
  const period = 'du 28 septembre 2024 au 30 septembre 2025';
  const titleOf = (subject: string, entity: string | null) =>
    plainText(titleFrom([], { subject, entity, period }).text);
  const long = 'x'.repeat(300);
  for (const [subject, entity] of [
    [long, long],
    [long, null],
  ] as const) {
    const title = titleOf(subject, entity);
    expect(title).toHaveLength(90);
    expect(title.endsWith(`…, ${period}`)).toBe(true);
  }
  // The short one stays whole.
  expect(titleOf(long, 'Cobalt')).toMatch(/^x+…, Cobalt, du 28/);
  expect(titleOf('Réparations', long)).toMatch(/^Réparations, x+…, du 28/);
  expect(titleOf(long, 'Cobalt')).toHaveLength(90);
  // Alone, the name of an entity is whole: it is the only one on the page.
  const name = 'x'.repeat(120);
  expect(titleOf('', name)).toBe(`${name}, ${period}`);
});
test('a title that is only a period begins with a capital, and each part is one line of text', () => {
  expect(read(titleFrom([], { subject: '\u0000', entity: null, period: 'année 2024' }))).toBe('Année 2024');
  expect(read(titleFrom([], { ...FALLBACK, subject: 'a\n\u202eb' }))).toBe('a b, Cobalt, année 2024');
  expect(read(titleFrom([], { ...FALLBACK, period: 'année\n2024' }))).toBe('Réparations, Cobalt, année 2024');
});
test('a subtitle', () => {
  const context = { entity: 'Cobalt', period: 'année 2024', provisional: false };
  expect(subtitleFrom(context)).toBe('Cobalt, année 2024');
  expect(subtitleFrom({ ...context, provisional: true })).toBe('Cobalt, année 2024 (données provisoires)');
  // It begins with the period: with a capital.
  expect(subtitleFrom({ ...context, entity: null })).toBe('Année 2024');
  expect(subtitleFrom({ entity: null, period: '', provisional: true })).toBe('(données provisoires)');
});
test('on the page of one entity, a share of the whole says so', () => {
  const values = { category: name('Indigo'), share: number(21.3), breakdown: name('Zone') };
  const all = name('tous territoires confondus');
  expect(wordings(factOf('share', null, { ...values, among: all })).join()).toMatch(
    /avec 21,3_% du total, tous territoires confondus\./,
  );
});
test('a subject begins with a small letter in the catalogue, and a sentence with a capital', () => {
  const names = { subject: 'les réparations', plural: true };
  const { text, spans } = phraseOf(factOf('change', 'up', change(20), names));
  expect(plainText(text)).toMatch(/^Les réparations /);
  expect(spans[0]).toMatchObject({ start: 0, end: names.subject.length });
});
