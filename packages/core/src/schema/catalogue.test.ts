import { expect, test } from 'vitest';
import { apiErrorSchema, catalogueContentSchemas, publishRequestSchema, SKINS } from '../index.ts';
import { subjectSchema, zoningSchema } from './catalogue.ts';
import { indicatorSchema } from './indicator.ts';

const source = {
  layerUrl: 'https://portal.example/server/rest/services/Repairs/MapServer/0',
  label: 'Suivi des réparations',
};
// As phase 1 wrote it.
const old = {
  id: 'repairs',
  version: 1,
  name: 'Réparations',
  definition: 'Nombre de vélos réparés.',
  source,
  measure: { kind: 'count' },
  date: { field: 'repaired_on', precision: 'day' },
  entityFields: { zone: 'zone_code' },
  dimensions: [{ id: 'zone', name: 'Zone', field: 'zone_code' }],
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};
const accepts = (changes: object) => indicatorSchema.safeParse({ ...old, ...changes }).success;

test('an indicator of phase 1 is read, with nothing in its new fields', () => {
  expect(indicatorSchema.parse(old)).toEqual({
    ...old,
    subject: null,
    keywords: [],
    icon: null,
    updateEvery: null,
    date: { ...old.date, finest: 'day' },
    dimensions: [{ ...old.dimensions[0], zoning: null }],
    references: [],
    sentence: null,
  });
});
test('the disclosure threshold has no default: the person chooses', () => {
  const { disclosureThreshold: _, ...rest } = old;
  expect(indicatorSchema.safeParse(rest).error?.issues.map(({ path }) => path)).toEqual([
    ['disclosureThreshold'],
  ]);
});
test('the new fields of an indicator', () => {
  const reference = { id: 'all', label: 'Tout l’atelier', level: null, source: null };
  const full = {
    subject: 'workshop',
    keywords: ['atelier'],
    icon: 'wrench',
    updateEvery: 'month',
    date: { ...old.date, finest: 'quarter' },
    dimensions: [{ ...old.dimensions[0], zoning: 'zone' }],
    references: [reference, { id: 'sector', label: 'Secteur', level: 'sector', source }],
    sentence: { subject: 'les réparations', plural: true },
  };
  expect(indicatorSchema.parse({ ...old, ...full })).toEqual({ ...old, ...full });
  for (const wrong of [
    { subject: 'Workshop' },
    { keywords: [''] },
    { icon: '<svg>' },
    { updateEvery: 'hour' },
    { date: { ...old.date, finest: 'week' } },
    { references: [reference, reference] },
    { references: [{ ...reference, source: { ...source, layerUrl: `${source.layerUrl}?token=x` } }] },
    { sentence: { subject: '', plural: true } },
  ])
    expect([wrong, accepts(wrong)]).toEqual([wrong, false]);
});
test('a subject', () => {
  const subject = { id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null };
  expect(subjectSchema.parse(subject)).toEqual(subject);
  for (const wrong of [{ id: 'A' }, { version: 0 }, { name: '' }, { icon: 'a b' }, { more: 1 }])
    expect(subjectSchema.safeParse({ ...subject, ...wrong }).success).toBe(false);
});
test('a zoning', () => {
  const denominator = { id: 'bikes', name: 'Vélos inscrits', field: 'bikes', per: 1000, unit: 'vélos' };
  const zoning = {
    ...{ id: 'zone', singular: 'zone', plural: 'zones', source, codeField: 'code', nameField: 'name' },
    ...{ parent: { zoning: 'sector', field: 'sector_code' }, denominators: [denominator], hasShapes: true },
  };
  expect(zoningSchema.parse(zoning)).toEqual(zoning);
  for (const wrong of [
    { codeField: 'code; drop' },
    { parent: 'sector' },
    { denominators: [denominator, denominator] },
    { denominators: [{ ...denominator, per: 0 }] },
    { source: { ...source, layerUrl: 'https://user:pw@portal.example/0' } },
  ])
    expect([wrong, zoningSchema.safeParse({ ...zoning, ...wrong }).success]).toEqual([wrong, false]);
});
test('a publication names its base, and the path of what is wrong', () => {
  const schema = publishRequestSchema(catalogueContentSchemas.skin);
  const content = SKINS[0];
  for (const base of [null, 1, 999_999]) expect(schema.safeParse({ base, content }).success).toBe(true);
  for (const base of [undefined, 0, 1.5, '1', 1_000_000])
    expect(schema.safeParse({ base, content }).success).toBe(false);
  const wrong = schema.safeParse({ base: null, content: { ...content, name: '' } });
  expect(wrong.error?.issues[0]?.path).toEqual(['content', 'name']);
});
test('a refusal says where, or that the right is missing', () => {
  const refused = { error: 'invalid', path: '/content/name' };
  expect(apiErrorSchema.parse(refused)).toEqual(refused);
  expect(apiErrorSchema.parse({ error: 'forbidden' })).toEqual({ error: 'forbidden' });
});
