import { expect, test } from 'vitest';
import { jobPlanSchema, jobViewSchema, printTemplatesSchema } from '../index.ts';

const definition = '00000000-0000-4000-8000-000000000001';
const withTemplate = (template: string) => ({
  ...{ kind: 'export', definition, revision: 3, output: 'pdf' },
  prints: [{ block: 'map-1', template }],
});
const series = (count: number) => ({
  ...{ kind: 'series', definition, revision: 1, level: 'zone' },
  codes: Array.from({ length: count }, (_, i) => `Z${i}`),
});
const accepts = (plan: unknown) => jobPlanSchema.safeParse(plan).success;

test('a plan is kept as it was sent', () => {
  const plan = withTemplate('{ "mapOptions": {}, "token": "", "layers": [{"token":null}] }');
  expect(jobPlanSchema.parse(plan)).toEqual(plan);
  expect(jobPlanSchema.parse(series(30))).toEqual(series(30));
});
test.each([
  ['at the top', '{"token":"abc"}'],
  ['deep inside', '{"a":[{"b":{"token":"abc"}}]}'],
  ['of another type', '{"token":{"value":1}}'],
  ['with a name written in codes', '{"\\u0074oken":"abc"}'],
  ['under another case', '{"Token":"abc"}'],
  ['given twice, the last one empty', '{"token":"abc","token":""}'],
  ['in an address', '{"url":"https://server.example/arcgis?f=json&token=abc"}'],
  ['in a JSON text inside', JSON.stringify({ layer: '{"token":"abc"}' })],
  ['for OAuth', '{"access_token":"abc"}'],
])('refuses a token %s, without repeating it', (_, template) => {
  const { error } = jobPlanSchema.safeParse(withTemplate(template));
  expect(error).toBeDefined();
  expect(JSON.stringify(error)).not.toContain('abc');
});
test('refuses a template that is no JSON object, or too long', () => {
  for (const template of ['', '{', '[]', 'null', '"a"', `{"a":"${'b'.repeat(1_000_000)}"}`])
    expect(accepts(withTemplate(template)), template.slice(0, 9)).toBe(false);
});
test('a template as deep as its length allows does not stop the service', () => {
  const depth = 400_000;
  expect(accepts(withTemplate(`{"a":${'['.repeat(depth)}${']'.repeat(depth)}}`))).toBe(true);
});
test('limits the plan', () => {
  expect([accepts(series(0)), accepts(series(31))]).toEqual([false, false]);
  expect(accepts({ ...series(1), token: '' })).toBe(false);
  expect(accepts({ ...series(1), codes: ['Z1', 'Z1'] })).toBe(false);
  expect(accepts({ ...withTemplate('{}'), prints: Array(5).fill({ block: 'a', template: '{}' }) })).toBe(
    false,
  );
});
test('an atlas: each entity once, and no more than the summary can hold', () => {
  const codes = (count: number) => Array.from({ length: count }, (_, i) => `Z${i}`);
  const atlas = (some: string[]) => ({
    ...{ kind: 'atlas', definition, revision: 1, level: 'zone', order: 'name' },
    codes: some,
  });
  expect([1, 280, 0, 281].map((count) => accepts(atlas(codes(count))))).toEqual([true, true, false, false]);
  expect(accepts(atlas(['Z1', 'Z1']))).toBe(false);
  // One PDF, said or not, or one for each entity.
  const outputs = ['pdf', 'zip', 'png'].map((output) => accepts({ ...atlas(['Z1']), output }));
  expect(outputs).toEqual([true, true, false]);
  // For screen readers, whichever the file.
  const kinds = ['pdf-accessible', 'png'].map((pdf) => accepts({ ...atlas(['Z1']), output: 'zip', pdf }));
  expect(kinds).toEqual([true, false]);
  // For a printer, each file of an archive has a profile of its own, and all of them weigh together.
  const printer = (count: number, output: string) =>
    accepts({ ...atlas(codes(count)), output, pdf: 'pdf-printer' });
  expect([printer(280, 'pdf'), printer(90, 'zip'), printer(91, 'zip')]).toEqual([true, true, false]);
  // The names come from the zoning, not from the browser.
  expect(accepts({ ...atlas(['Z1']), names: ['Zone 1'] })).toBe(false);
});
test('an atlas with maps: one template for each, without a token anywhere', () => {
  const seen = { layers: [], attributions: [], home: null };
  const print = { block: 'map', template: '{"mapOptions":{}}', seen };
  const atlas = (...prints: unknown[]) => ({
    ...{ kind: 'atlas', definition, revision: 1, level: 'zone', order: 'name', codes: ['Z1'], prints },
  });
  expect(accepts(atlas(print, { ...print, block: 'other' }))).toBe(true);
  expect([atlas(), atlas(print, print)].map(accepts)).toEqual([false, false]);
  expect(accepts({ ...atlas(print), pdf: 'pdf-printer' })).toBe(true);
  // A job prints no map that a screen reader could be told of.
  expect(accepts({ ...atlas(print), pdf: 'pdf-accessible' })).toBe(false);
  const facts = {
    ...{ key: 'a', url: null, title: '', geometry: null, fields: [], nameField: null, sublayers: null },
    problem: null,
  };
  const drawn = (original: unknown) => ({ ...print, seen: { ...seen, layers: [{ facts, original }] } });
  expect(accepts(atlas(drawn({ type: 'simple' })))).toBe(true);
  // In a group, or added by its setting.
  const all = [{ facts: { ...facts, group: 'g', isOn: true, added: true, above: 0.5 }, original: null }];
  expect(accepts(atlas({ ...print, seen: { ...seen, layers: all } }))).toBe(true);
  expect(accepts(atlas(drawn({ url: 'https://a.example/x?token=abc' })))).toBe(false);
});
test('the view of a job holds no plan', () => {
  const view = {
    ...{ id: definition, kind: 'export', state: 'done', title: 'Titre', done: 1, total: 1, step: null },
    ...{
      failure: null,
      createdAt: '2026-01-15T10:00:00.000Z',
      endedAt: null,
      result: { file: definition },
      series: null,
    },
  };
  expect(jobViewSchema.parse(view)).toEqual(view);
  expect(jobViewSchema.safeParse({ ...view, plan: {} }).success).toBe(false);
});

test('an export: one template for each of its maps, four for each of four pages', () => {
  const prints = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ block: `map-${i}`, template: '{"operationalLayers":[]}' }));
  const accepted = [0, 16, 17].map((count) => printTemplatesSchema.safeParse(prints(count)).success);
  expect(accepted).toEqual([true, true, false]);
  expect(printTemplatesSchema.safeParse([...prints(1), ...prints(1)]).success).toBe(false);
});
