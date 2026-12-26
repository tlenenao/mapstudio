import { catalogueContentSchemas, indicatorSchema, subjectSchema } from '@mapstudio/core';
import { FAILURE_RATE, REPAIRS, WAIT_P90 } from '@mapstudio/data/testing';
import { describe, expect, test } from 'vitest';
import { texts } from '../texts/admin.ts';
import { labels } from '../texts/admin-labels.ts';
import { policyLabels } from '../texts/policy.ts';
import {
  changedFields,
  check,
  type Draft,
  type Field,
  type FormSchema,
  fieldsOf,
  identifierOf,
  own,
} from './fields.ts';

const { errors } = texts;
const { indicator, subject } = catalogueContentSchemas;

/** Every field, at any depth. */
const walk = (fields: readonly Field[]): Field[] =>
  fields.flatMap((field) => [
    field,
    ...(field.type === 'object' ? walk(field.fields) : []),
    ...(field.type === 'list' || field.type === 'record' ? walk([field.item]) : []),
    ...(field.type === 'union' ? Object.values(field.variants).flatMap(walk) : []),
  ]);
const describeField = ({ path, type, isNullable, isOptional }: Field) =>
  `${path}: ${type}${isNullable ? ', nullable' : ''}${isOptional ? ', optional' : ''}`;
const outline = (schema: FormSchema) => [...new Set(walk(fieldsOf(schema)).map(describeField))];

describe('fieldsOf', () => {
  test('a subject', () => {
    expect(outline(subjectSchema)).toEqual([
      'id: text',
      'version: number',
      'name: text',
      'description: text, optional',
      'icon: text, nullable',
    ]);
  });
  test('an indicator', () => {
    const simple = (path: string) => [
      `${path}.where: text, optional`,
      `${path}.field: text`,
      `${path}.percentile: number`,
    ];
    expect(outline(indicatorSchema)).toEqual([
      'id: text',
      'version: number',
      'name: text',
      'definition: text',
      'subject: text, nullable, optional',
      'keywords: list, optional',
      'keywords.*: text',
      'icon: text, nullable, optional',
      'updateEvery: choice, nullable, optional',
      'source: object',
      'source.layerUrl: text',
      'source.label: text',
      'measure: union',
      ...simple('measure'),
      'measure.numerator: union',
      ...simple('measure.numerator'),
      'measure.denominator: union',
      ...simple('measure.denominator'),
      'measure.per: number',
      'where: text, optional',
      'date: object, nullable',
      'date.field: text',
      'date.precision: choice',
      'date.finest: choice, optional',
      'entityFields: record, optional',
      'entityFields.*: text',
      'dimensions: list, optional',
      'dimensions.*: object',
      'dimensions.*.id: text',
      'dimensions.*.name: text',
      'dimensions.*.field: text',
      'dimensions.*.labelField: text, optional',
      'dimensions.*.zoning: text, nullable, optional',
      'dimensions.*.values: list, optional',
      'dimensions.*.values.*: object',
      'dimensions.*.values.*.code: text',
      'dimensions.*.values.*.label: text',
      'references: list, optional',
      'references.*: object',
      'references.*.id: text',
      'references.*.label: text',
      'references.*.level: text, nullable',
      'references.*.source: object, nullable',
      'references.*.source.layerUrl: text',
      'references.*.source.label: text',
      'sentence: object, nullable, optional',
      'sentence.subject: text',
      'sentence.plural: boolean',
      'unit: text, optional',
      'decimals: number',
      'additivity: choice',
      'direction: choice',
      'disclosureThreshold: number, nullable',
    ]);
  });
  test('the limits around a schema change nothing', () => {
    expect(fieldsOf(indicator)).toEqual(fieldsOf(indicatorSchema));
  });
  test('any other type is refused, with its path', () => {
    const shape = (type: object) => ({ def: { type: 'object', shape: { a: type } }, safeParse: () => ({}) });
    const nested = shape(shape({ def: { type: 'date' } })) as unknown as FormSchema;
    expect(() => fieldsOf(nested)).toThrow(/^a\.a: .*« date »/);
    const untagged = shape({ def: { type: 'union', options: [] } }) as unknown as FormSchema;
    expect(() => fieldsOf(untagged)).toThrow(/^a: .*« union »/);
  });
});

test.each([
  ['subject', subject, labels.subject],
  ['indicator', indicator, labels.indicator],
  ['policy', catalogueContentSchemas['layer-policy'], policyLabels],
] as const)('each field of the %s has a label, and each choice its words', (_, schema, words) => {
  const fields = walk(fieldsOf(schema)).filter(({ path }) => path !== 'version' && path !== 'keywords.*');
  // An object of a list: the words are those of the list.
  const named = fields.filter(({ type, path }) => !(type === 'object' && path.endsWith('.*')));
  expect(named.filter(({ path }) => !words[path]?.label).map(({ path }) => path)).toEqual([]);
  for (const field of named) {
    const options =
      field.type === 'choice' ? field.options : field.type === 'union' ? Object.keys(field.variants) : [];
    expect(Object.keys(words[field.path]?.options ?? {}).sort(), field.path).toEqual(options.toSorted());
  }
  // None for a field that is gone.
  expect(Object.keys(words).filter((path) => !named.some((field) => field.path === path))).toEqual([]);
});

const judge = (draft: Draft) => check(indicator, draft, labels.indicator);
const errorsOf = (changes: Draft) => judge({ ...REPAIRS, ...changes }).errors;

describe('check', () => {
  test.each([REPAIRS, WAIT_P90, FAILURE_RATE])(
    'what was published can be published again: $id',
    (content) => {
      expect(judge(content).content).toEqual(content);
    },
  );
  test('what the person typed becomes what the schema reads', () => {
    const { content } = judge({
      ...WAIT_P90,
      name: '  Attente  ',
      keywords: 'vélo\n\n atelier ',
      measure: { ...WAIT_P90.measure, percentile: '0,9', numerator: { kind: 'count' }, per: '100' },
      where: '',
      decimals: ' 2 ',
      disclosureThreshold: '1 000',
      entityFields: { zone: ' zone_code ', other: ' ' },
    });
    expect(content).toEqual({
      ...WAIT_P90,
      name: 'Attente',
      keywords: ['vélo', 'atelier'],
      decimals: 2,
      disclosureThreshold: 1000,
      entityFields: { zone: 'zone_code' },
    });
  });
  test('an empty form: everything that has no answer is named, and nothing is chosen for the person', () => {
    expect(judge({ version: 1 }).errors).toEqual(
      Object.fromEntries(
        [
          ...[
            '/id',
            '/name',
            '/definition',
            '/subject',
            '/source/layerUrl',
            '/source/label',
            '/measure/kind',
          ],
          ...['/date', '/decimals', '/additivity', '/direction', '/disclosureThreshold'],
        ].map((path) => [path, errors.required]),
      ),
    );
  });
  test('a box that was never touched is an answer: no', () => {
    const sentence = { subject: 'les réparations' };
    expect(judge({ ...REPAIRS, sentence }).content?.sentence).toEqual({ ...sentence, plural: false });
  });
  test('of two problems of one field, the first is said', () => {
    const layerUrl = `ftp://portal.example/${'a'.repeat(2000)}`;
    const invalid = labels.indicator['source.layerUrl']?.invalid;
    expect(errorsOf({ source: { ...REPAIRS.source, layerUrl } })).toEqual({ '/source/layerUrl': invalid });
  });
  test('a list never decides in silence', () => {
    const reference = { id: 'all', label: 'Ensemble' };
    expect(errorsOf({ references: [reference] })).toEqual({
      '/references/0/level': errors.required,
      '/references/0/source': errors.required,
    });
    expect(errorsOf({ dimensions: [{}] })).toEqual({
      '/dimensions/0/id': errors.required,
      '/dimensions/0/name': errors.required,
      '/dimensions/0/field': errors.required,
    });
  });
  test.each<[string, Draft, string, string]>([
    ['a text for a number', { decimals: 'deux' }, '/decimals', errors.number],
    ['a decimal for a whole number', { decimals: '1,5' }, '/decimals', errors.whole],
    ['too large', { decimals: '7' }, '/decimals', errors.most(6)],
    ['too small', { disclosureThreshold: '2' }, '/disclosureThreshold', errors.least(3)],
    ['a threshold without its number', { disclosureThreshold: '' }, '/disclosureThreshold', errors.required],
    [
      'at the bound',
      { measure: { ...WAIT_P90.measure, percentile: '1' } },
      '/measure/percentile',
      errors.below(1),
    ],
    ['zero', { measure: { ...WAIT_P90.measure, percentile: '0' } }, '/measure/percentile', errors.above(0)],
    ['too long', { name: 'a'.repeat(121) }, '/name', errors.tooLong(120)],
    [
      'one line too long among others',
      { keywords: `vélo\n${'a'.repeat(61)}` },
      '/keywords/1',
      `« ${'a'.repeat(40)}… » : ${errors.tooLong(60)}`,
    ],
    ['too many', { keywords: 'a\n'.repeat(51) }, '/keywords', errors.tooManyLines(50)],
    [
      'too many references',
      { references: Array.from({ length: 21 }, () => ({})) },
      '/references',
      'Gardez-en 20 au plus.',
    ],
    ['an identifier', { id: 'Été' }, '/id', labels.indicator.id?.invalid ?? ''],
    [
      'an address with a query',
      { source: { ...REPAIRS.source, layerUrl: 'https://portal.example/0?token=a' } },
      '/source/layerUrl',
      labels.indicator['source.layerUrl']?.invalid ?? '',
    ],
    [
      'the field of a zoning',
      { entityFields: { constructor: 'a b' } },
      '/entityFields/constructor',
      labels.indicator['entityFields.*']?.invalid ?? '',
    ],
    [
      'two identifiers',
      { dimensions: [REPAIRS.dimensions[0], REPAIRS.dimensions[0]] },
      '/dimensions',
      labels.indicator.dimensions?.invalid ?? '',
    ],
    ['a character that cannot be stored', { definition: 'a\u0000' }, '', errors.unreadable],
  ])('says what to do: %s', (_, changes, place, message) => {
    expect(errorsOf(changes)).toEqual({ [place]: message });
  });
});

test('the fields that differ, whatever the order of the keys', () => {
  const { date, ...rest } = REPAIRS;
  const same = { date: { finest: 'day', precision: 'day', field: 'repaired_on' }, ...rest, version: 2 };
  expect(changedFields(REPAIRS, same)).toEqual([]);
  expect(
    changedFields(REPAIRS, { ...same, where: undefined, unit: '%', keywords: ['vélo', 'atelier'] }),
  ).toEqual(['keywords', 'unit']);
  expect(changedFields(REPAIRS, { ...same, where: '1=1' })).toEqual(['where']);
});
test('only the own values of an object are read', () => {
  expect(own({}, 'constructor')).toBeUndefined();
  expect(own({ constructor: 'a' }, 'constructor')).toBe('a');
});
test('an identifier from a name', () => {
  expect(identifierOf('Délai d’attente (cœur)')).toBe('delai-d-attente-coeur');
  expect(identifierOf('…')).toBe('');
  expect(identifierOf(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63));
});

describe('a policy', () => {
  const policy = catalogueContentSchemas['layer-policy'];
  const draft: Draft = {
    ...{ id: 'zones', version: 1, layer: 'https://gis.example/server/rest/services/A/FeatureServer/0' },
    ...{ types: ['classes'], palettes: null, size: { min: '4', max: '30,5' }, labelFields: null },
    filterFields: 'ratio\n size ',
  };
  const judgeIt = (changes: Draft = {}) => check(policy, { ...draft, ...changes }, policyLabels);
  test('what is chosen and what is typed become a policy', () => {
    expect(judgeIt()).toMatchObject({
      errors: null,
      content: {
        ...{ types: ['classes'], palettes: null, size: { min: 4, max: 30.5 } },
        ...{ filterFields: ['ratio', 'size'], expert: false, showsProtected: [] },
      },
    });
  });
  test('a limit without an answer is asked for, and never taken for « no limit »', () => {
    expect(judgeIt({ types: undefined, filterFields: undefined }).errors).toEqual({
      '/types': errors.required,
      '/filterFields': errors.required,
    });
    expect(judgeIt({ filterFields: [] }).content?.filterFields).toEqual([]);
  });
  test('sizes in the wrong order', () => {
    expect(judgeIt({ size: { min: '9', max: '3' } }).errors).toEqual({ '/size': policyLabels.size?.invalid });
  });
});
