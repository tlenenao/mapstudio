// An imaginary repair workshop: three subjects, fourteen indicators, and small templates.
import type { Angle } from '../../facts/index.ts';
import { GRID_TEMPLATE, type Template, type Want } from '../../layout/index.ts';
import type { Indicator, Subject, Zoning } from '../../schema/index.ts';
import type { Catalogue, Choice } from '../index.ts';

export const subjectOf = (id: string, changes: Partial<Subject> = {}): Subject => ({
  ...{ id, version: 1, name: `Sujet ${id}`, description: '', icon: null },
  ...changes,
});

const source = (name: string) => ({
  layerUrl: `https://portal.example/server/rest/services/${name}/FeatureServer/0`,
  label: 'Atelier',
});
const zoning = (id: string, parent: string | null, hasShapes: boolean): Zoning => ({
  ...{ id, singular: id, plural: id, source: source(id), codeField: 'code', nameField: 'name' },
  ...{ parent: parent === null ? null : { zoning: parent, field: 'parent' }, denominators: [], hasShapes },
});
// A street is in a sector, which is in a zone.
export const ZONINGS = [
  zoning('zone', null, true),
  zoning('sector', 'zone', true),
  zoning('street', 'sector', false),
];

export const dimensionOf = (id: string, zoned: string | null = null): Indicator['dimensions'][number] => ({
  ...{ id, name: id, field: id, zoning: zoned },
});
export const REFERENCE = { id: 'all', label: 'Ensemble', level: null, source: null };
const MONTHLY: Indicator['date'] = { field: 'day', precision: 'day', finest: 'month' };
export const indicatorOf = (id: string, changes: Partial<Indicator> = {}): Indicator => ({
  ...{ id, version: 2, name: `Indicateur ${id}`, definition: `Ce que compte ${id}.`, subject: 'repairs' },
  ...{ keywords: [], icon: null, updateEvery: null, source: source('repairs'), measure: { kind: 'count' } },
  ...{ date: null, entityFields: { zone: 'zone', sector: 'sector' }, dimensions: [], references: [] },
  ...{ sentence: null, unit: '', decimals: 0, additivity: 'sum', direction: 'neutral' },
  ...{ disclosureThreshold: null },
  ...changes,
});

const repairs = (id: string, changes: Partial<Indicator> = {}) =>
  indicatorOf(id, {
    ...{ date: MONTHLY, direction: 'down-is-good' },
    dimensions: [dimensionOf('kind'), dimensionOf('sector', 'sector')],
    ...changes,
  });
const ratio = (field: string): Partial<Indicator> => ({
  ...{ measure: { kind: 'mean', field }, additivity: 'ratio', references: [REFERENCE] },
});
const stock = (id: string, changes: Partial<Indicator> = {}) =>
  indicatorOf(id, { subject: 'stock', dimensions: [dimensionOf('shelf')], ...changes });
export const INDICATORS: Indicator[] = [
  repairs('repairs', { icon: 'wrench', disclosureThreshold: 5 }),
  repairs('delay', { ...ratio('delay'), unit: 'j' }),
  repairs('success', { ...ratio('done'), unit: '%', direction: 'up-is-good' }),
  repairs('parts', { measure: { kind: 'sum', field: 'parts' } }),
  repairs('visits'),
  repairs('returns'),
  repairs('cost', { ...ratio('cost'), unit: '€' }),
  // Without a date.
  stock('items', { direction: 'up-is-good' }),
  stock('boxes'),
  stock('missing', { dimensions: [dimensionOf('shelf'), dimensionOf('sector', 'sector')] }),
  stock('worth', { measure: { kind: 'sum', field: 'worth' }, unit: '€' }),
  stock('age', { ...ratio('age'), dimensions: [], references: [] }),
  stock('colours', { measure: { kind: 'distinct', field: 'colour' }, additivity: 'none' }),
  // Alone in its subject.
  indicatorOf('members', { subject: 'members', direction: 'up-is-good' }),
];

export const want = (slot: Want['slot'], block: Want['block'], changes: Partial<Want> = {}): Want => ({
  ...{ slot, block, question: null, count: 1, optional: false },
  ...changes,
});
export const templateOf = (angle: Angle, wants: Want[], changes: Partial<Template> = {}): Template => ({
  ...{ ...GRID_TEMPLATE, ref: `${angle}@1`, name: angle, angle },
  wants: [
    want('banner', 'title'),
    want('banner', 'subtitle', { optional: true }),
    ...wants,
    want('footer', 'sources'),
  ],
  ...changes,
});
const hero = want('hero', 'figure');
const chart = (question: Want['question'], changes: Partial<Want> = {}) =>
  want('main', 'chart', { question, ...changes });
const more = { optional: true };
export const TEMPLATES: Template[] = [
  templateOf('overview', [
    ...[hero, want('side', 'figure', { count: 3, ...more }), chart('what-share'), chart('over-time', more)],
    ...[want('main', 'map', more), want('side', 'takeaways', more)],
  ]),
  templateOf('change', [
    hero,
    chart('over-time', { count: 2 }),
    want('side', 'figure', { count: 2, ...more }),
  ]),
  templateOf('comparison', [hero, chart('against', { count: 2 }), want('main', 'table', more)]),
  templateOf('ranking', [hero, chart('who-leads'), want('side', 'note', more)]),
  templateOf('place', [hero, want('main', 'map')]),
  templateOf('figure', [hero, want('side', 'pictogram', more)]),
  templateOf('portrait', [hero, want('side', 'figure', { count: 5 }), chart('who-leads', more)]),
];

export const CATALOGUE: Catalogue = {
  subjects: [subjectOf('repairs', { name: 'Réparations' }), subjectOf('stock'), subjectOf('members')],
  ...{ indicators: INDICATORS, zonings: ZONINGS, templates: TEMPLATES },
};
export const CHOICE: Choice = {
  ...{
    subject: 'repairs',
    entity: null,
    period: { kind: 'last-complete', unit: 'month' },
    format: 'a4-portrait',
  },
};
