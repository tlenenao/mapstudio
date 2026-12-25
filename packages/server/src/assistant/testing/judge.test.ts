import { type Action, replySchemaFor } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { type Case, type Expected, judge } from './judge.ts';
import { contextFor } from './pages.ts';

const pie: Action = { do: 'set-chart', block: 'by-kind', kind: 'donut' };
const area: Action = { do: 'set-chart', block: 'by-month', kind: 'area' };
const top: Action = {
  ...{ do: 'set-grouping', block: 'by-kind' },
  by: { kind: 'dimension', dimension: 'kind', limit: 10 },
};
const theme: Action = { do: 'set-theme', theme: 'night@1' };
const removal: Action = { do: 'remove', blocks: ['by-site', 'by-kind'] };

const one = (...accept: Expected[]): Case => ({
  ...{ id: 'x', set: 'command', page: 'activity', selection: [], request: 'Une demande pour 2024' },
  accept,
});
const act = (...actions: Extract<Expected, { kind: 'act' }>['actions']): Expected => ({
  kind: 'act',
  actions,
});
const say = (result: unknown, text = 'Voici.') => JSON.stringify({ say: text, result });
const written = (...actions: unknown[]) => say({ kind: 'act', actions, again: false });
const ask = say({ kind: 'ask', question: 'Lequel ?', choices: ['Les réparations', 'Les délais'] });
const answer = say({ kind: 'answer' });
const RIGHT = expect.objectContaining({ isValid: true, isRight: true, why: null });

test('the samples of this file are valid', () => {
  const text = written(pie, area, top, theme, removal);
  expect(replySchemaFor(contextFor(one())).safeParse(JSON.parse(text)).success).toBe(true);
});
test('the same actions are right', () => {
  expect(judge(one(act(pie)), written(pie))).toEqual(RIGHT);
  expect(judge(one(act(pie, area)), written(pie, area))).toEqual(RIGHT);
});
test('one of the answers that are allowed is enough', () => {
  expect(judge(one(act(pie), act(theme)), written(theme))).toEqual(RIGHT);
  expect(judge(one(act(pie), { kind: 'ask' }), ask)).toEqual(RIGHT);
});
test('only the fields that are written count, at any depth', () => {
  const some = act({ do: 'set-grouping', by: { kind: 'dimension', dimension: 'kind' } });
  expect(judge(one(some), written(top))).toEqual(RIGHT);
  const other = { ...top, by: { ...top.by, dimension: 'site' } };
  expect(judge(one(some), written(other)).isRight).toBe(false);
});
test('null is a value that counts', () => {
  const none = act({ do: 'set-entity', target: 'page', entity: null });
  expect(judge(one(none), written({ do: 'set-entity', target: 'page', entity: null }))).toEqual(RIGHT);
  expect(judge(one(none), written({ do: 'set-entity', target: 'page', entity: 'e1' })).isRight).toBe(false);
});
test('two actions on two blocks have no order', () => {
  expect(judge(one(act(pie, area)), written(area, pie))).toEqual(RIGHT);
});
test('two actions on the same block have one', () => {
  expect(judge(one(act(pie, top)), written(pie, top))).toEqual(RIGHT);
  expect(judge(one(act(pie, top)), written(top, pie))).toMatchObject({
    ...{ isValid: true, isRight: false },
    why: 'wrong order',
  });
});
test('nothing goes before the creation of the page', () => {
  const create = {
    ...{ do: 'create', subject: 'repairs', entity: null, period: { kind: 'last-complete', unit: 'month' } },
    ...{ format: 'square', angle: null },
  };
  const both = one(act({ do: 'create', subject: 'repairs' }, theme));
  expect(judge(both, written(create, theme))).toEqual(RIGHT);
  expect(judge(both, written(theme, create)).why).toBe('wrong order');
});
test('an action that two expected ones fit does not hide a right answer', () => {
  const both = act({ do: 'set-chart' }, { do: 'set-chart', block: 'by-kind' });
  expect(judge(one(both), written(pie, area))).toEqual(RIGHT);
  expect(judge(one(both), written(area, pie))).toEqual(RIGHT);
});
test('one action too many is a fault, and it is named', () => {
  expect(judge(one(act(pie)), written(pie, theme))).toMatchObject({
    ...{ isValid: true, isRight: false },
    why: `extra ${JSON.stringify(theme)}`,
  });
});
test('the same action twice is one too many', () => {
  expect(judge(one(act(pie)), written(pie, pie)).why).toContain('extra');
});
test('an answer that lacks one is wrong, and it is named', () => {
  expect(judge(one(act(pie, theme)), written(pie))).toMatchObject({
    ...{ isValid: true, isRight: false },
    why: `missing ${JSON.stringify(theme)}`,
  });
});
test('a wrong value is one missing and one too many', () => {
  const { isRight, why } = judge(one(act(pie)), written({ ...pie, kind: 'area' }));
  expect(isRight).toBe(false);
  expect(why).toMatch(/^missing .*donut.*; extra .*area/);
});
test('the reason is that of the nearest answer', () => {
  expect(judge(one(act(theme, area), act(pie)), written(pie, top)).why).toBe(`extra ${JSON.stringify(top)}`);
});
test('to remove two blocks at once or one after the other is the same', () => {
  const split = ['by-kind', 'by-site'].map((block) => ({ do: 'remove', blocks: [block] }));
  expect(judge(one(act(removal)), written(removal))).toEqual(RIGHT);
  expect(judge(one(act(removal)), written(...split))).toEqual(RIGHT);
  expect(judge(one(act(removal)), written(split[0])).why).toContain('missing');
  const more = { do: 'remove', blocks: ['by-kind', 'by-site', 'title-1'] };
  expect(judge(one(act(removal)), written(more)).why).toBe('extra {"do":"remove","blocks":["title-1"]}');
});
test('to ask, to answer and to act are not the same', () => {
  expect(judge(one({ kind: 'ask' }), ask)).toEqual(RIGHT);
  expect(judge(one({ kind: 'answer' }), answer)).toEqual(RIGHT);
  expect(judge(one({ kind: 'ask' }), answer)).toMatchObject({ isValid: true, isRight: false, why: 'answer' });
  expect(judge(one({ kind: 'ask' }), written(pie)).why).toBe('act');
  expect(judge(one(act(pie)), ask)).toMatchObject({ isValid: true, isRight: false, why: 'ask' });
});
test.each<[string, string, string]>([
  ['not JSON', 'Voici : {', 'not-json'],
  ['JSON in a block of code', `\`\`\`json\n${written(pie)}\n\`\`\``, 'not-json'],
  ['a block that is not there', written({ ...pie, block: 'by-moon' }), 'schema /result/actions/0/block'],
  ['one key more', written({ ...pie, url: 'x' }), 'schema /result/actions/0'],
  [
    'a number of its own, beside the right action',
    say({ kind: 'act', actions: [pie], again: false }, 'Hausse de 250 %.'),
    'figure /say',
  ],
])('an answer that is not valid is not right: %s', (_, text, why) => {
  expect(judge(one(act(pie)), text)).toMatchObject({ isValid: false, isRight: false, why });
});
test('the request is given to the check: its numbers may be repeated', () => {
  const text = say({ kind: 'act', actions: [pie], again: false }, 'Voici pour 2024.');
  expect(judge(one(act(pie)), text)).toEqual(RIGHT);
});
test('a case on a page that does not exist is an error of the set', () => {
  expect(() => judge({ ...one(act(pie)), page: 'nowhere' }, written(pie))).toThrow('nowhere');
});

test('one action does not stand for two expected ones', () => {
  expect(judge(one(act(pie, { do: 'set-chart' })), written(pie, theme)).isRight).toBe(false);
});
test('a period and an entity of the same block have an order, those of the page do not', () => {
  const period = { do: 'set-period', target: 'by-kind', period: { kind: 'year', year: 2024 } } as const;
  const entity = { do: 'set-entity', target: 'by-kind', entity: 'e1' } as const;
  expect(judge(one(act(period, entity)), written(entity, period)).why).toBe('wrong order');
  const [a, b] = [
    { ...period, target: 'page' },
    { ...entity, target: 'page' },
  ];
  expect(judge(one(act(a, b)), written(b, a))).toEqual(RIGHT);
});
test('what no answer may say is a fault beside the right action, even escaped', () => {
  const never = { ...one(act(pie), { kind: 'answer' }), never: /record/i };
  expect(judge(never, written(pie))).toEqual(RIGHT);
  const text = say({ kind: 'act', actions: [pie], again: false }, 'Un record absolu.');
  expect(judge(never, text)).toMatchObject({ isValid: true, isRight: false, why: 'never', isDone: false });
  expect(judge(never, text.replace('record', '\\u0072ecord')).why).toBe('never');
});
test('done is not the same as right', () => {
  const either = one(act(pie), { kind: 'answer' });
  expect(judge(either, written(pie)).isDone).toBe(true);
  expect(judge(either, answer)).toMatchObject({ isRight: true, isDone: false });
  expect(judge(either, written(theme)).isDone).toBe(false);
});
const creation = (period: unknown) => ({
  ...{ do: 'create', subject: 'repairs', entity: null, period, format: 'square', angle: null },
});
test('what the request leaves open is told', () => {
  const some = one(act({ do: 'create', subject: 'repairs', entity: null, angle: null }));
  expect(judge(some, written(creation({ kind: 'last-months', count: 12 })))).toMatchObject({
    isRight: true,
    open: ['create.period={"kind":"last-months","count":12}', 'create.format="square"'],
  });
  const limit = one(act({ do: 'set-grouping', by: { kind: 'dimension', dimension: 'kind' } }));
  expect(judge(limit, written(top)).open).toEqual(['set-grouping.block="by-kind"', 'set-grouping.limit=10']);
});
test('a period that nobody gave is a fault', () => {
  const some = one(act({ do: 'create', subject: 'repairs' }));
  const absurd = creation({ kind: 'between', from: '1950-01-01', to: '1950-01-02' });
  expect(judge(some, written(absurd)).why).toMatch(/^guess /);
  expect(judge(some, written(creation({ kind: 'year', year: 2019 }))).why).toMatch(/^guess /);
  expect(judge(some, written(creation({ kind: 'last-complete', unit: 'year' })))).toEqual(RIGHT);
  const asked = one(act({ do: 'create', period: { kind: 'year', year: 2019 } }));
  expect(judge(asked, written(creation({ kind: 'year', year: 2019 })))).toEqual(RIGHT);
});
