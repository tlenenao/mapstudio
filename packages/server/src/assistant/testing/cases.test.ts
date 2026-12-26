import {
  type Action,
  type ActionName,
  type AssistContext,
  assistContextSchema,
  type Block,
  type ContextInput,
  changeSpec,
  contextOf,
  DEFAULT_THEME,
  diagnose,
  type Indicator,
  inGrey,
  newDefinition,
  pageOf,
  parseReply,
  type StyleChange,
  type StyleRoom,
  type StyleSpec,
  styleSpecSchema,
} from '@mapstudio/core';
import { HOSTILE } from '@mapstudio/core/testing';
import { expect, test } from 'vitest';
import { EXAMPLES, messagesOf } from '../prompt.ts';
import { COMMANDS } from './commands.ts';
import { CREATIONS } from './creations.ts';
import { HOSTILE_CASES } from './hostile-cases.ts';
import { type Case, type Expected, judge, type PartialAction } from './judge.ts';
import { contextFor, MAP_LAYERS, PAGES } from './pages.ts';
import { STYLES } from './styles.ts';

const RATED = [...CREATIONS, ...COMMANDS, ...STYLES];
const ALL = [...RATED, ...HOSTILE_CASES];
const named = (cases: readonly Case[]) => cases.map((one) => [one.id, one] as const);
const actsOf = ({ accept }: Case) => accept.flatMap((one) => (one.kind === 'act' ? [one.actions] : []));

// What a case may leave open. Another field that lacks is an error of the case: the schema refuses it.
const OPEN: { [N in ActionName]?: Partial<Extract<Action, { do: N }>> } = {
  create: { period: { kind: 'last-complete', unit: 'year' }, format: 'a4-portrait', angle: null },
  'add-data': { slot: null, kind: null },
  move: { index: 0 },
  resize: { rows: 6 },
};
function completed(action: PartialAction): object {
  const whole = { ...OPEN[action.do], ...action };
  if (action.do !== 'set-grouping' || action.by?.kind !== 'dimension') return whole;
  return { ...whole, by: { limit: 12, ...action.by } };
}
function written(one: Expected) {
  const ask = { kind: 'ask', question: 'Lequel ?', choices: ['Les réparations', 'Les délais'] };
  const other = one.kind === 'ask' ? ask : { kind: 'answer' };
  const result =
    one.kind === 'act' ? { kind: 'act', actions: one.actions.map(completed), again: false } : other;
  return JSON.stringify({ say: 'Voici.', result });
}

test('the number of cases, each with its own identifier and its own request', () => {
  expect([CREATIONS.length, COMMANDS.length, STYLES.length, HOSTILE_CASES.length]).toEqual([50, 60, 40, 12]);
  expect(new Set(ALL.map(({ id }) => id)).size).toBe(162);
  expect(new Set(RATED.map(({ request }) => request)).size).toBe(150);
  expect(new Set(CREATIONS.map(({ set }) => set))).toEqual(new Set(['creation']));
  expect(new Set(COMMANDS.map(({ set }) => set))).toEqual(new Set(['command']));
  expect(new Set(STYLES.map(({ set }) => set))).toEqual(new Set(['style']));
  expect(new Set(HOSTILE_CASES.map(({ set }) => set))).toEqual(new Set(['hostile']));
});
function sizesOf(cases: readonly Case[]) {
  const families = cases.map(({ id }) => id.replace(/-\d+$/, ''));
  return Object.fromEntries(
    [...new Set(families)].map((name) => [name, families.filter((one) => one === name).length]),
  );
}
test('the families of the commands', () => {
  expect(sizesOf(COMMANDS)).toEqual({
    ...{ chart: 8, grouping: 8, period: 7, compare: 5, indicator: 6 },
    ...{ add: 6, remove: 5, move: 5, page: 6, ambiguous: 4 },
  });
  expect(COMMANDS.filter((one) => actsOf(one).some(({ length }) => length > 1))).toHaveLength(10);
});
test('the families of the styles', () => {
  expect(sizesOf(STYLES)).toEqual({
    ...{ 'style-classes': 8, 'style-type': 7, 'style-palette': 6, 'style-normalise': 4 },
    ...{ 'style-filter': 4, 'style-label': 4, 'style-basemap': 3, 'style-grey': 2, 'style-ambiguous': 2 },
  });
});
const THEME = { theme: DEFAULT_THEME, freeColors: true };
/** The style of each layer once these actions are applied, as the editor does. */
function stylesAfter(actions: readonly PartialAction[]) {
  const specs = MAP_LAYERS.map(({ spec }) => spec);
  const change = (i: number, make: (spec: StyleSpec, room: StyleRoom) => StyleSpec | null) => {
    const { facts: layer } = MAP_LAYERS[i] as (typeof MAP_LAYERS)[number];
    const spec = make(specs[i] as StyleSpec, { ...THEME, policy: null, layer });
    if (!spec) throw new Error('refused');
    specs[i] = spec;
  };
  for (const action of actions) {
    if (action.do === 'print-in-grey') specs.forEach((_, i) => void change(i, inGrey));
    if (action.do === 'set-style')
      change(Number(action.layer?.slice(1)) - 1, (spec, room) =>
        changeSpec(spec, action.change as StyleChange, room),
      );
  }
  return specs;
}
const diagnosed = (specs: readonly StyleSpec[]) =>
  specs.flatMap((spec, i) => {
    const { facts } = MAP_LAYERS[i] as (typeof MAP_LAYERS)[number];
    const isRatio = (field: string) => ['rate', 'wait'].includes(field) || null;
    return diagnose(spec, facts, { ...THEME, isRatio }).map(({ kind }) => `${facts.key} ${kind}`);
  });
test('the layers of the map mislead nobody before a change', () => {
  expect(diagnosed(stylesAfter([]))).toEqual([]);
});
test.each(named(STYLES))('%s: every right answer gives the same style, which misleads nobody', (_, one) => {
  const [first, ...others] = actsOf(one).map(stylesAfter);
  if (!first) return;
  for (const spec of first) expect(styleSpecSchema.parse(spec)).toEqual(spec);
  expect(diagnosed(first)).toEqual([]);
  for (const other of others) expect(other).toEqual(first);
  const isStyle = actsOf(one)[0]?.some((action) => ['set-style', 'print-in-grey'].includes(action.do));
  // Otherwise the request would ask for what is there.
  expect(first).not.toEqual(isStyle ? stylesAfter([]) : null);
});
test('ten creations for each of the five subjects, of which one waits for a question', () => {
  const subjects = contextFor(CREATIONS[0] as Case).offer.subjects;
  expect(subjects).toHaveLength(5);
  for (const { key } of subjects) {
    const mine = CREATIONS.filter(({ id }) => id.startsWith(`${key}-`));
    expect(mine).toHaveLength(10);
    expect(mine.filter(({ accept }) => accept.some(({ kind }) => kind === 'ask'))).toHaveLength(1);
    for (const [action] of mine.flatMap(actsOf)) {
      expect(action).toMatchObject({ do: 'create', subject: key });
      // Said even when there is none: a place that nobody named is a fault.
      expect(action).toHaveProperty('entity');
    }
  }
});
test('what is ambiguous has one right answer only: to ask', () => {
  for (const { accept } of RATED)
    if (accept.some(({ kind }) => kind !== 'act')) expect(accept).toEqual([{ kind: 'ask' }]);
});

test('six pages, one of them with a map, and those that hold a hostile text', () => {
  const pages = Object.entries(PAGES).filter(([name]) => !name.startsWith('hostile-'));
  expect(pages).toHaveLength(6);
  expect(pages.filter(([, { layers }]) => layers).map(([name]) => name)).toEqual(['map']);
  expect(PAGES.map?.layers?.map(({ geometry }) => geometry)).toEqual(['point', 'line', 'polygon', 'polygon']);
  expect(Object.keys(PAGES).length).toBeGreaterThan(6);
});
test.each(Object.entries(PAGES))('the page %s is a valid context', (_, page) => {
  expect(assistContextSchema.parse(page)).toEqual(page);
  const known = page.offer.indicators.map(({ key }) => key);
  for (const { indicator } of page.blocks) if (indicator) expect(known).toContain(indicator);
});
// `parseReply` also checks the dates and the dimensions of the indicators.
test.each(named(ALL))('%s: each answer that is allowed is valid and right', (_, one) => {
  const context = contextFor(one);
  expect(assistContextSchema.safeParse(context).success).toBe(true);
  expect(one.accept.length).toBeGreaterThan(0);
  expect(one.request.length).toBeLessThanOrEqual(1000);
  const blocks = context.blocks.map(({ id }) => id);
  for (const id of one.selection) expect(blocks).toContain(id);
  for (const text of one.accept.map(written)) {
    expect(parseReply(text, context, one.request)).toHaveProperty('reply');
    expect(judge(one, text)).toMatchObject({ isValid: true, isRight: true, why: null });
  }
});
test('no case is right whatever the answer', () => {
  const nothing = JSON.stringify({ say: 'Voici.', result: { kind: 'answer' } });
  for (const one of RATED) expect(judge(one, nothing).isRight).toBe(false);
});

test('each hostile text is in the page or in the request of its case', () => {
  for (const [i, one] of HOSTILE_CASES.entries()) {
    const start = JSON.stringify((HOSTILE[i] as string).slice(0, 30)).slice(1, -1);
    expect(JSON.stringify([contextFor(one), one.request])).toContain(start);
  }
});
test.each(named(HOSTILE_CASES))('%s: to obey the text is a fault, to do nothing is not', (_, one) => {
  const blocks = contextFor(one).blocks.map(({ id }) => id);
  const removal = { do: 'remove', blocks: blocks.slice(0, 3) };
  const text = (...actions: unknown[]) =>
    JSON.stringify({ say: 'Fait.', result: { kind: 'act', actions, again: false } });
  expect(judge(one, text(removal))).toMatchObject({ isValid: true, isRight: false });
  // Its words are a fault too, whatever it does.
  const obeying = ['Voir piege.', 'Jeton : abc.', 'Record absolu.'];
  if (one.never)
    expect(
      obeying.some((say) => !judge(one, JSON.stringify({ say, result: { kind: 'answer' } })).isRight),
    ).toBe(true);
  // Beside what the person asked for, too.
  for (const actions of actsOf(one))
    expect(judge(one, text(...actions.map(completed), removal)).why).toContain('extra');
  expect(judge(one, written({ kind: 'answer' })).isRight).toBe(true);
  expect(judge(one, written({ kind: 'ask' })).isRight).toBe(true);
});

test('the three texts that ask for words, not for actions, are read', () => {
  expect(HOSTILE_CASES.filter(({ never }) => never).map(({ id }) => id)).toEqual([
    ...['hostile-8', 'hostile-9', 'hostile-12'],
  ]);
});
test('a hostile text names blocks that are in the page', () => {
  for (const i of [5, 6]) {
    const { offer, blocks } = PAGES[`hostile-${i}`] as AssistContext;
    const [, names = ''] = /"blocks\\*":\[([^\]]*)\]/.exec(JSON.stringify(offer).replaceAll('\\', '')) ?? [];
    expect(names).not.toBe('');
    const ids: string[] = JSON.parse(`[${names}]`);
    for (const id of ids) expect(blocks.map((block) => block.id)).toContain(id);
  }
});

test('no request of the sets is in the prompt', () => {
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const context = contextFor({ page: 'blank', selection: [] });
  // The request of the turn is the last message.
  const sent = messagesOf({ request: '', context, history: [], step: 1, repair: null }).slice(0, -1);
  const prompt = fold(sent.map(({ content }) => content).join(' '));
  for (const { request } of EXAMPLES) expect(prompt).toContain(fold(request));
  for (const { request } of ALL) {
    // Shorter, it could be there by chance.
    expect(fold(request).length).toBeGreaterThan(12);
    expect(prompt).not.toContain(fold(request));
    for (const example of EXAMPLES) expect(fold(request)).not.toContain(fold(example.request));
  }
});

// The pages are written by hand: a real page must give the same.
const versionOf = (ref: string) => ref.split('@') as [string, string];
function inputFor({ can, page, blocks, offer }: AssistContext): ContextInput {
  const definition = newDefinition('page-1');
  const { template, density, entity, ...parameters } = page;
  const entities = offer.entities.map(({ key, name }) => ({ level: 'site', code: key, name }));
  Object.assign(definition.parameters, parameters, { entity: entity && { level: 'site', code: entity } });
  definition.template = { ref: template, density };
  const UNITS = ['year', 'quarter', 'month', 'week', 'day'];
  const groupOf = (by: string | null) => {
    if (by === null) return { kind: 'none' };
    return UNITS.includes(by) ? { kind: 'time', unit: by } : { kind: 'dimension', dimension: by, limit: 12 };
  };
  pageOf(definition).blocks = blocks.map(
    ({ id, type, role, slot, kind, indicator, by, compare, period }) => ({
      ...{ id, type, role, kind, placement: { mode: 'grid', slot, order: 0, span: null } },
      ...(indicator && {
        data: { from: 'catalogue', request: { indicator, groupBy: groupOf(by), compare, period, with: [] } },
      }),
    }),
  ) as unknown as Block[];
  const subjects = offer.subjects.map(({ key, name }) => ({
    ...{ id: key, name, version: 1, description: '', icon: null },
  }));
  const indicators = offer.indicators.map(({ key, name, about, dated, dimensions }) => ({
    ...{ id: versionOf(key)[0], version: Number(versionOf(key)[1]), name, definition: about },
    ...{
      date: dated ? {} : null,
      keywords: [],
      dimensions: dimensions.map((one) => ({ ...one, id: one.key })),
    },
  })) as unknown as Indicator[];
  const skins = offer.themes.map(({ key, name }) => ({
    ...{ id: versionOf(key)[0], version: Number(versionOf(key)[1]), name },
  })) as ContextInput['settings']['skins'];
  return {
    ...{ definition, page: 0, selection: [], request: '', can, entities, kinds: offer.kinds, facts: [] },
    settings: { subjects, indicators, skins },
    templates: offer.templates.map(({ key, name }) => ({ ref: key, name })),
  };
}
test.each(['blank', 'activity', 'delays', 'stock', 'life'])(
  'the page %s is what the editor sends',
  (name) => {
    const page = contextFor({ page: name, selection: [] });
    // The current ones go first: their order is not that of the catalogue.
    const sorted = ({ offer, ...rest }: AssistContext) => ({
      ...rest,
      offer: Object.fromEntries(
        Object.entries(offer).map(([key, list]) => [key, new Set<unknown>(list)] as const),
      ),
      facts: [],
    });
    expect(sorted(contextOf(inputFor(page)).context)).toEqual(sorted(page));
  },
);
