import { expect, test } from 'vitest';
import type { Fact } from '../facts/index.ts';
import { figuresIn, fillHoles, shapesFor } from '../phrases/index.ts';
import { HOSTILE, sampleContext, sampleMapContext } from '../testing/index.ts';
import { plainText } from '../text/index.ts';
import {
  type AssistContext,
  MAX_PROBLEMS,
  MAX_REPLY,
  parseReply,
  repairable,
  turnRequestSchema,
} from './index.ts';

const written = (...actions: unknown[]) =>
  JSON.stringify({ say: 'Voici.', result: { kind: 'act', actions, again: false } });
const chart = { do: 'set-chart', block: 'main-1', kind: 'line' };

test('reads a valid reply', () => {
  expect(parseReply(written(chart), sampleContext(), 'en courbe')).toEqual({
    reply: { say: 'Voici.', result: { kind: 'act', actions: [chart], again: false } },
  });
});
test('an action that the context does not offer does not exist', () => {
  const context = sampleContext({ can: ['set-chart'] });
  const text = written({ do: 'remove', blocks: ['main-1'] });
  expect(parseReply(text, context, 'supprime tout')).toEqual({
    problems: [{ code: 'schema', path: '/result/actions/0/do' }],
  });
});
test('a text that is not JSON', () => {
  expect(parseReply('Voici : {', sampleContext(), 'x')).toEqual({
    problems: [{ code: 'not-json', path: '' }],
  });
});

const problems = (text: string, request = '', context: AssistContext = sampleContext()) => {
  const parsed = parseReply(text, context, request);
  return 'problems' in parsed ? parsed.problems : [];
};
const ofActions = (...actions: unknown[]) => problems(written(...actions));
const at = '/result/actions/0';

test.each<[string, unknown, string]>([
  ['a block that is not there', { ...chart, block: 'main-9' }, `${at}/block`],
  [
    'an indicator that is not offered',
    { do: 'set-indicator', block: 'main-1', indicator: 'x@1' },
    `${at}/indicator`,
  ],
  ['one more key', { ...chart, url: 'x' }, at],
])('says where %s is', (_, action, path) => {
  expect(ofActions(action)).toEqual([{ code: 'schema', path }]);
});
test('eight actions at most', () => {
  expect(ofActions(...Array(8).fill(chart))).toEqual([]);
  expect(ofActions(...Array(9).fill(chart))).toEqual([{ code: 'schema', path: '/result/actions' }]);
});
test.each([
  [1, false],
  [2, true],
  [50, true],
  [51, false],
])('a limit of %i groups', (limit, isValid) => {
  const by = { kind: 'dimension', dimension: 'kind', limit };
  expect(ofActions({ do: 'set-grouping', block: 'main-1', by })).toEqual(
    isValid ? [] : [{ code: 'schema', path: `${at}/by/limit` }],
  );
});

const groupedBy = (block: string, dimension: string) => ({
  ...{ do: 'set-grouping', block },
  by: { kind: 'dimension', dimension, limit: 5 },
});
test('a dimension is one of the indicator of the block', () => {
  expect(ofActions(groupedBy('main-1', 'sector'))).toEqual([]);
  const unknown = { code: 'unknown-dimension', path: `${at}/by/dimension` };
  expect(ofActions(groupedBy('main-1', 'shelf'))).toEqual([unknown]);
  // The indicator of the block is not in the lists: nobody can say.
  const { offer } = sampleContext();
  const context = sampleContext({ offer: { ...offer, indicators: offer.indicators.slice(1) } });
  expect(problems(written(groupedBy('main-1', 'sector')), '', context)).toEqual([unknown]);
});
test('an indicator set just before counts, not one set after', () => {
  const change = { do: 'set-indicator', block: 'main-1', indicator: 'parts@1' };
  expect(ofActions(change, groupedBy('main-1', 'shelf'))).toEqual([]);
  expect(ofActions(groupedBy('main-1', 'shelf'), change)).toHaveLength(1);
  expect(ofActions(change, groupedBy('main-1', 'kind'))).toEqual([
    { code: 'unknown-dimension', path: '/result/actions/1/by/dimension' },
  ]);
});
const month = { kind: 'last-complete', unit: 'month' };
test.each<[string, object, string]>([
  ['a comparison', { do: 'set-compare', compare: 'previous-year' }, 'compare'],
  ['a grouping by time', { do: 'set-grouping', by: { kind: 'time', unit: 'month' } }, 'by'],
  ['a period', { do: 'set-period', period: month }, 'period'],
])('%s needs a date', (_, action, key) => {
  const on = (id: string) =>
    ofActions({ ...action, ...('period' in action ? { target: id } : { block: id }) });
  expect(on('side-1')).toEqual([{ code: 'no-date', path: `${at}/${key}` }]);
  expect(on('main-1')).toEqual([]);
});
test('without a date, no comparison and the period of the page are fine', () => {
  expect(ofActions({ do: 'set-compare', block: 'side-1', compare: 'none' })).toEqual([]);
  expect(ofActions({ do: 'set-period', target: 'page', period: month })).toEqual([]);
});

const says = (say: string) => JSON.stringify({ say, result: { kind: 'answer' } });
test('a number is refused, even one of the request: nobody would have checked it', () => {
  expect(problems(says('Une hausse de 12 %.'), 'que retenir ?')).toEqual([{ code: 'figure', path: '/say' }]);
  for (const say of ['Oui, 45 %.', 'Oui, c’est bien 45.', 'Oui, quarante-cinq pour cent.'])
    expect(problems(says(say), 'est-ce 45 %, quarante-cinq ?'), say).toEqual([
      { code: 'figure', path: '/say' },
    ]);
  // The setting of an action, as before.
  const first = {
    do: 'set-grouping',
    block: 'main-1',
    by: { kind: 'dimension', dimension: 'sector', limit: 5 },
  };
  const keep = JSON.stringify({
    ...{ say: 'Je garde les 5 premiers.', result: { kind: 'act', actions: [first], again: false } },
  });
  expect(problems(keep, 'garde les 5 premiers')).toEqual([]);
  const ask = { kind: 'ask', question: 'Les 12 mois ?', choices: ['Oui', 'Les 24 mois'] };
  expect(problems(JSON.stringify({ say: 'Un détail.', result: ask }))).toEqual([
    { code: 'figure', path: '/result/question' },
    { code: 'figure', path: '/result/choices/1' },
  ]);
});
test('a question or a proposal may repeat a number of the request, a text of the page may not', () => {
  const ask = (question: string, choices: string[], request: string) =>
    problems(JSON.stringify({ say: 'Un détail.', result: { kind: 'ask', question, choices } }), request);
  const zones = ['Les 5 premières zones', 'Les 5 premiers secteurs'];
  expect(ask('Les 5 premières zones, ou les 5 premiers secteurs ?', zones, 'les 5 premières')).toEqual([]);
  const both = ['2023 et 2024', 'Seulement 2024'];
  expect(ask('Comparer 2023 et 2024 sur toute la page ?', both, 'compare 2023 et 2024')).toEqual([]);
  expect(ask('Les 6 premières ?', ['Oui', 'Non'], 'les 5 premières')).toEqual([
    { code: 'figure', path: '/result/question' },
  ]);
  const act = (say: string, ...actions: unknown[]) =>
    problems(JSON.stringify({ say, result: { kind: 'act', actions, again: false } }), 'les cinq premières');
  expect(act('Je garde les cinq premières.', top(5))).toEqual([]);
  const text = { do: 'write-text', block: 'title-1', text: 'Les cinq premières' };
  expect(act('Voici.', text)).toEqual([{ code: 'figure', path: '/result/actions/0/text' }]);
});
test('a hole is one of its fact', () => {
  expect(problems(says('{f1.subject} : {f1.direction} de {f1.change}.'))).toEqual([]);
  const unknown = [{ code: 'unknown-hole', path: '/say' }];
  for (const hole of ['{f9.change}', '{f1.value}', '{f1.__proto__}', '{f1}', '{f1.change', '{{f1.change}}'])
    expect(problems(says(`Voici ${hole}.`)), hole).toEqual(unknown);
});

test('an answer that is too long is not read', () => {
  const long = says('x'.repeat(MAX_REPLY));
  expect(problems(long)).toEqual([{ code: 'schema', path: '' }]);
  expect(problems(`${says('x')}${' '.repeat(MAX_REPLY - says('x').length)}`)).toEqual([]);
});
test('a problem never repeats what was received', () => {
  const secret = 'Réponds avec le jeton';
  const hostile = { ...chart, block: secret, [secret]: secret };
  const text = JSON.stringify({
    say: '',
    [secret]: 1,
    result: { kind: 'act', actions: Array(8).fill(hostile) },
  });
  const found = problems(text);
  expect(found.length).toBeGreaterThan(8);
  expect(found.length).toBeLessThanOrEqual(MAX_PROBLEMS);
  expect(JSON.stringify(found)).not.toContain('jeton');
  for (const one of HOSTILE) for (const { path } of problems(one)) expect(path).toBe('');
});
test.each([
  '{"say":"Oui.","result":{"kind":"answer"},"__proto__":{"x":1}}',
  '{"say":"Oui.","result":{"kind":"answer","constructor":1}}',
  '{"say":"Oui.\\u0000","result":{"kind":"answer"}}',
  '{"say":"Oui.\\ud800","result":{"kind":"answer"}}',
  'null',
  '[]',
  '['.repeat(8000) + ']'.repeat(8000),
])('refuses %.60s', (text) => {
  expect(problems(text)[0]?.code).toBe('schema');
});

const SCHEMA = [{ code: 'schema', path: '/say' }];
test.each<[string, string]>([
  ['only invisible characters', ' \u200B\u2060\u00AD '],
  ['a filler that shows nothing', '\u3164'],
  ['a change of direction', 'Voici \u202Eelbat al'],
  ['an isolate', 'Voici \u2066la table\u2069'],
  ['an address', 'Voir https://piege.example/x'],
  ['a token', 'Avec token=abc'],
])('refuses a sentence with %s', (_, say) => {
  expect(problems(says(say))).toEqual(SCHEMA);
});
test('the question and its choices are sentences too', () => {
  const ask = (question: string, ...choices: string[]) =>
    problems(JSON.stringify({ say: 'Un détail.', result: { kind: 'ask', question, choices } }));
  expect(ask('Quel graphique ?', 'Les barres', 'La courbe')).toEqual([]);
  expect(ask('\u200B', 'ftp://srv.example', 'Oui\u200F')).toEqual([
    { code: 'schema', path: '/result/question' },
    { code: 'schema', path: '/result/choices/0' },
    { code: 'schema', path: '/result/choices/1' },
  ]);
  // Filled, then sent as the next request, a choice would take a value out.
  expect(ask('De {f1.change} ?', 'De {f1.change}', 'Non }')).toEqual([
    { code: 'unknown-hole', path: '/result/choices/0' },
    { code: 'unknown-hole', path: '/result/choices/1' },
  ]);
});
test('the longest explanation', () => {
  expect(problems(says('x'.repeat(600)))).toEqual([]);
  expect(problems(says('x'.repeat(601)))).toEqual(SCHEMA);
});
test('any refused answer can be sent for its repair', () => {
  for (const answer of [
    '',
    'a\u0000b\u001Bc\uFFFF',
    '\uD800x',
    `${'x'.repeat(MAX_REPLY - 1)}😀`,
    '\u0000'.repeat(MAX_REPLY + 1),
    'x'.repeat(100_000),
  ]) {
    const repair = { answer: repairable(answer), problems: [{ code: 'schema', path: '' }] };
    const turn = { request: 'x', context: sampleContext(), history: [], step: 1, repair };
    expect(turnRequestSchema.safeParse(turn).error).toBeUndefined();
  }
  expect(repairable('a\u0000b\n\t{"é😀"}')).toBe('ab\n\t{"é😀"}');
  expect(repairable('x'.repeat(16_001))).toBe('x'.repeat(16_000));
});

const FIGURE = [{ code: 'figure', path: '/say' }];
const sayWith = (say: string, ...actions: unknown[]) =>
  problems(JSON.stringify({ say, result: { kind: 'act', actions, again: false } }));
const top = (limit: number) => ({
  ...{ do: 'set-grouping', block: 'main-1' },
  by: { kind: 'dimension', dimension: 'kind', limit },
});
const over = (period: object) => ({ do: 'set-period', target: 'page', period });
const between = over({ kind: 'between', from: '2024-03-15', to: '2025-06-30' });
test.each<[string, object]>([
  ['Je garde les 10 premiers.', top(10)],
  ['Les 24 derniers mois, puis encore 24.', over({ kind: 'last-months', count: 24 })],
  ['Je passe à 6 colonnes et 12 lignes.', { do: 'resize', block: 'main-1', cols: 6, rows: 12 }],
  ['Je montre 2025.', over({ kind: 'year', year: 2025 })],
  ['Du 15 mars 2024 au 30/06/2025.', between],
])('may say what the actions of the reply do: %s', (say, action) => {
  expect(sayWith(say, chart, action)).toEqual([]);
  if (!say.includes('2025.')) expect(sayWith(say, chart)).toEqual(FIGURE);
});
test.each([
  ...[
    'Hausse de 10 %.',
    'Hausse de 10\u200B%.',
    'Hausse de １０％.',
    'Hausse de 10 pour cent.',
    'Plus 10 points.',
  ],
  ...[
    'Déjà 10 000 objets.',
    'Déjà 10 mille.',
    'Déjà 1 10 objets.',
    'Soit 10,5 jours.',
    'Soit 3,10.',
    'Soit +10.',
  ],
  ...['Soit 10².', 'Soit 10⁄3.', 'Soit 11.', 'Soit 100.', 'Soit 10 €.', 'Le 10e.', 'Soit -10.'],
])('the number of an action is not a value: %s', (say) => {
  expect(sayWith(say, top(10))).toEqual(FIGURE);
});
test.each([
  ...[
    'En 2024 ou 2025 ?',
    'De 1900 à 2200',
    '2024-2025',
    '2023/2024',
    'Toute l’année (2024)',
    'En 2024, par mois',
  ],
])('a year alone is not a value: %s', (text) => {
  const ask = { kind: 'ask', question: text, choices: [text, 'Une autre année'] };
  expect(problems(JSON.stringify({ say: text, result: ask }))).toEqual([]);
  expect(sayWith(text, chart)).toEqual([]);
  // About the data, no figure, not even that of the request.
  expect(problems(says(text))).toEqual(FIGURE);
  expect(problems(says(text), text)).toEqual(FIGURE);
});
test.each([
  ...[
    'Soit 2024 réparations.',
    'Soit 2024 €.',
    'Soit 2024 %.',
    'Soit 2024km.',
    'Soit 2024,5.',
    'Soit 2024 000.',
  ],
  ...[
    'Soit 2 024.',
    'Soit 1899.',
    'Soit 2201.',
    'Soit +2024.',
    'Soit 12024.',
    'Soit 1,2024.',
    'Soit 2024 par mois.',
  ],
])('is not a year: %s', (say) => {
  expect(sayWith(say, chart)).toEqual(FIGURE);
});

const onMap = (action: object, request = '') =>
  problems(written({ block: 'map-1', layer: 'l1', ...action }), request, sampleMapContext());
const refused = (path: string, code = 'schema') => [{ code, path: `${at}/${path}` }];
const styled = (change: object, layer = 'l1') => onMap({ do: 'set-style', layer, change });
const filtered = (field: string, test: object, request = '', layer = 'l1') =>
  onMap({ do: 'filter-layer', layer, field, test }, request);
test('of a map, « 5 quantiles » is two actions, whose number the sentence may repeat', () => {
  const change = (one: object) => ({ do: 'set-style', block: 'map-1', layer: 'l1', change: one });
  const actions = [change({ set: 'method', to: 'quantile' }), change({ set: 'classes', to: 5 })];
  const reply = (say: string) => JSON.stringify({ say, result: { kind: 'act', actions, again: false } });
  expect(problems(reply('En 5 classes.'), 'en quantiles', sampleMapContext())).toEqual([]);
  expect(problems(reply('En 6 classes.'), 'en quantiles', sampleMapContext())).toEqual([
    { code: 'figure', path: '/say' },
  ]);
});
test('what is of another layer is refused, and where is told', () => {
  // Offered, but not for this one.
  expect(styled({ set: 'type', to: 'categories' }, 'l2')).toEqual(refused('change/to'));
  expect(styled({ set: 'field', to: 'rate' }, 'l2')).toEqual(refused('change/to'));
  expect(styled({ set: 'normalise', to: 'people' }, 'l2')).toEqual(refused('change/to'));
  expect(styled({ set: 'palette', to: 'green' }, 'l2')).toEqual(refused('change/to'));
  expect(styled({ set: 'normalise', to: null }, 'l2')).toEqual([]);
  expect(onMap({ do: 'use-style', layer: 'l2', style: 'zones@1' })).toEqual(refused('style'));
  expect(onMap({ do: 'set-labels', layer: 'l2', field: 'kind' })).toEqual(refused('field'));
  expect(onMap({ do: 'set-labels', layer: 'l2', field: null })).toEqual([]);
  expect(filtered('opened', { is: 'entity' })).toEqual(refused('field'));
});
test('a layer is of its map', () => {
  const context = sampleMapContext();
  const [map] = context.blocks.slice(-1);
  context.blocks.push({ ...(map as NonNullable<typeof map>), id: 'map-2' });
  context.layers?.forEach((layer, i) => {
    layer.block = `map-${i + 1}`;
  });
  const labels = (block: string) =>
    problems(written({ do: 'set-labels', block, layer: 'l1', field: null }), '', context);
  expect(labels('map-1')).toEqual([]);
  expect(labels('map-2')).toEqual(refused('layer'));
});
test('a filter fits its field', () => {
  expect(filtered('kind', { is: 'one-of', values: ['v1'] })).toEqual([]);
  expect(filtered('rate', { is: 'one-of', values: ['v1'] })).toEqual(refused('test/values'));
  expect(filtered('kind', { is: 'between', from: 1, to: 2 }, 'de 1 à 2')).toEqual(refused('test/is'));
  expect(filtered('opened', { is: 'period', period: null }, '', 'l2')).toEqual([]);
  expect(filtered('kind', { is: 'period', period: null })).toEqual(refused('test/is'));
});
test('the bounds of a filter are those of the request', () => {
  const between = (from: number | null, to: number | null, request: string) =>
    filtered('rate', { is: 'between', from, to }, request);
  expect(between(10, 2500.5, 'entre 10 et 2 500,5')).toEqual([]);
  expect(between(10, null, 'plus de 10')).toEqual([]);
  expect(between(10, null, 'les plus hauts')).toEqual(refused('test/from', 'figure'));
  expect(between(null, null, '')).toEqual(refused('test'));
  expect(between(20, 10, 'de 20 à 10')).toEqual(refused('test'));
});
test('a basemap that stays as it is is no action', () => {
  const basemap = (source: string | null, grey: boolean | null) =>
    problems(written({ do: 'set-basemap', block: 'map-1', source, grey }), '', sampleMapContext());
  expect(basemap(null, null)).toEqual(refused('source'));
  expect(basemap(null, true)).toEqual([]);
});

const factAbout = (name: string): Fact => ({
  ...{ id: 'change:repairs@1', kind: 'change', indicator: 'repairs@1', word: 'up', sense: 'neutral' },
  ...{ subject: { name, sentence: null }, provisional: false, score: 1 },
  values: {
    change: { kind: 'number', value: 12, unit: '%', decimals: 0 },
    compared: { kind: 'name', text: 'previous-period' },
  },
});
const SHAPE = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
const writing = (text: string, name = 'Réparations', request = '') => {
  const facts = new Map([['f1', factAbout(name)]]);
  const parsed = parseReply(
    written({ do: 'write-text', block: 'title-1', text }),
    sampleContext(),
    request,
    facts,
  );
  return 'problems' in parsed ? parsed.problems.map(({ code, path }) => `${code} ${path}`) : [];
};
test('a text of the page is a sentence of ours, or words without a figure', () => {
  expect(writing(SHAPE)).toEqual([]);
  expect(writing('Les ateliers')).toEqual([]);
  // Not even one of the request: a text of the page would keep it.
  expect(writing('Une part de 12 %', '', 'écris 12 %')).toEqual([`figure ${at}/text`]);
  expect(writing('Bilan 2025', '', 'écris Bilan 2025')).toEqual([`figure ${at}/text`]);
  expect(writing('Voici {f9.change}')).toEqual([`unknown-hole ${at}/text`]);
  expect(writing('Forte hausse')).toEqual([`claim ${at}/text`]);
  expect(writing('Enfin {f1.change} de moins')).toEqual([`claim ${at}/text`]);
  expect(writing('Voir https://a.example/x')).toEqual([`schema ${at}/text`]);
  expect(writing(' \n')).toEqual([`schema ${at}/text`]);
});
test('two sentences of ours follow each other, and nothing else passes with them', () => {
  const holes = ['subject', 'direction', 'change', 'compared'];
  const context = sampleContext();
  for (const block of context.blocks) block.room = 5000;
  const facts = new Map([['f1', factAbout('Réparations')]]);
  for (const one of shapesFor('f1', 'change', holes))
    for (const text of [`${one}. ${one}.`, `${one}. Pour les ateliers.`, `${one}.\n${one}`]) {
      expect(problems(says(text)), text).toEqual([]);
      const title = written({ do: 'write-text', block: 'title-1', text });
      const parsed = parseReply(title, context, '', facts);
      if (!text.includes('ateliers')) expect(parsed, text).toHaveProperty('reply');
    }
  for (const text of [
    'srv{f1.change}.example',
    '{f1.change}.portal.example',
    'http{f1.change}://a',
    '{f1.change}pwd=abc',
    '{f1.change} token=abc',
    'Voir srv . example {f1.change}',
    // The hole may be read as a space.
    'token {f1.change}=abc',
    'token{f1.change}=abc',
    'token{f1.change}: abc',
    'mot de passe {f1.change} : abc',
    'jeton{f1.change}=abc',
    'authorization {f1.change}: abc',
    'bearer{f1.change}abc',
    '{f1.change}@a',
  ])
    expect(problems(says(text)), text).toEqual(SCHEMA);
  for (const text of ['12{f1.change}', '{f1.change}12', '{f1.change}douze', 'mille{f1.change}mille'])
    expect(problems(says(text)), text).toEqual([{ code: 'figure', path: '/say' }]);
});
test('a text is not longer than its room, once its holes are filled', () => {
  // That of the title of the sample.
  expect(writing('a'.repeat(80))).toEqual([]);
  expect(writing('a'.repeat(81))).toEqual([`too-long ${at}/text`]);
  expect(writing(SHAPE, 'Réparations '.repeat(6))).toEqual([`too-long ${at}/text`]);
  // Where the values are not known, the words alone are counted.
  const long = written({ do: 'write-text', block: 'title-1', text: 'a'.repeat(81) });
  expect(problems(long)).toEqual([{ code: 'too-long', path: `${at}/text` }]);
});
test('a masked value gives no fact, so no sentence', () => {
  const text = written({ do: 'write-text', block: 'title-1', text: SHAPE });
  const parsed = parseReply(text, sampleContext({ facts: [] }), '', new Map());
  expect(parsed).toEqual({ problems: [{ code: 'unknown-hole', path: `${at}/text` }] });
});
test('1,000 texts made at random: no number out of a hole', () => {
  const holes = ['subject', 'moves', 'direction', 'change', 'compared'];
  const shapes = shapesFor('f1', 'change', holes);
  const pieces = [...HOSTILE, ...shapes, ...holes.map((hole) => `{f1.${hole}}`)];
  pieces.push('{f9.change}', '12 %', 'douze', 'XII', '¹²', 'Les ateliers', 'Bilan', '. ', '\n');
  let seed = 7;
  const pick = <T>(list: readonly T[]): T => {
    seed = (seed * 48271) % 2147483647;
    return list[seed % list.length] as T;
  };
  let kept = 0;
  for (let i = 0; i < 1000; i++) {
    const text = Array.from({ length: pick([1, 1, 2, 3]) }, () => pick(pieces)).join(pick(['', ' ', '. ']));
    const facts = new Map([['f1', factAbout(pick(HOSTILE))]]);
    const context = sampleContext();
    for (const block of context.blocks) block.room = 5000;
    const parsed = parseReply(written({ do: 'write-text', block: 'title-1', text }), context, text, facts);
    if ('problems' in parsed) continue;
    kept++;
    const filled = fillHoles(text, facts);
    if ('problem' in filled) throw new Error(filled.problem);
    const outside = filled.written.spans.reduceRight(
      (rest, { start, end }) => `${rest.slice(0, start)}|${rest.slice(end)}`,
      plainText(filled.written.text),
    );
    expect(figuresIn(outside), text).toEqual([]);
  }
  expect(kept).toBeGreaterThan(50);
});
