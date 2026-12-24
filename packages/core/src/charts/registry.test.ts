import { beforeEach, expect, test, vi } from 'vitest';
import { chartKindSchema } from '../schema/index.ts';
import type { ChartInput, Family, Shape } from './shape.ts';
import { contextOf, groups, resultOf, textsOf } from './testing/index.ts';

const loads: string[] = [];
const family = (name: string, value: Family) => {
  loads.push(name);
  return { [name]: value };
};
const shape = (name: string, changes: Partial<Shape> = {}): Shape => ({
  ...{ name, question: 'what-share', problems: () => [], score: () => 0.5 },
  draw: () => () => ({
    nodes: [{ tag: 'rect', attributes: { x: 0, y: 0, width: 1, height: 1, fill: '#112233' }, children: [] }],
  }),
  ...changes,
});

let charts: typeof import('./index.ts');
beforeEach(async () => {
  vi.resetModules();
  // Not `mock`: its families would be kept from one test to the next.
  vi.doMock('./shapes/time.ts', () => family('TIME', { waffle: shape('Gaufre'), slope: shape('Pente') }));
  vi.doMock('./shapes/amounts.ts', () => family('AMOUNTS', { lollipop: shape('Sucettes') }));
  vi.doMock('./shapes/relations.ts', () => family('RELATIONS', { scatter: shape('Nuage') }));
  vi.doMock('./shapes/maps.ts', () => family('MAPS', {}));
  loads.length = 0;
  charts = await import('./index.ts');
});
const input = (changes = {}, more: Partial<ChartInput> = {}) => charts.inputOf(resultOf(changes), more);
const five = { points: groups(5, 4, 3, 2, 1), total: 15 };

test('a form that is not there yet says so, in the drawing and in its description', () => {
  expect(charts.chartProblems('waffle', input())).toEqual(['unavailable']);
  const drawing = charts.renderChart('waffle', input(), contextOf(90, 60));
  expect(textsOf(drawing).join(' ')).toBe('Ce graphique n’est pas encore disponible');
  expect(charts.describeChart('waffle', input())).toBe(
    'Graphique. Réparations par zone, année 2024. Ce graphique n’est pas encore disponible.',
  );
});
test('a family is loaded once, and only for the forms asked', async () => {
  await charts.prepareCharts(['bar', 'waffle', 'waffle']);
  await charts.prepareCharts(['slope', 'waffle']);
  expect(loads).toEqual(['TIME']);
  expect(charts.chartProblems('waffle', input())).toEqual([]);
  expect(charts.describeChart('waffle', input())).toMatch(/^Gaufre\. Réparations par zone/);
  expect(charts.renderChart('waffle', input(), contextOf(90, 60)).children).toHaveLength(1);
  // The family is there, not the form.
  expect(charts.chartProblems('timeline', input())).toEqual(['unavailable']);
});
test('the forms of phase 1 need no loading, and every other form has a family', async () => {
  const basic = chartKindSchema.options.slice(0, 7);
  await charts.prepareCharts(basic);
  expect(loads).toEqual([]);
  for (const kind of basic) expect(charts.chartProblems(kind, input())).not.toContain('unavailable');
  await charts.prepareCharts(chartKindSchema.options);
  expect(loads.sort()).toEqual(['AMOUNTS', 'MAPS', 'RELATIONS', 'TIME']);
});
test('no form shows what is protected, nor draws nothing', async () => {
  await charts.prepareCharts(['waffle']);
  expect(charts.chartProblems('waffle', input({ total: null, totalMasked: true }))).toEqual(['all-masked']);
  expect(charts.chartProblems('waffle', input({ points: [], total: null }))).toEqual(['no-data']);
});
test('advises the forms that answer the question, the best first', async () => {
  expect(charts.adviseCharts('what-share', input(five))).toEqual(['donut', 'stacked-bar-100']);
  await charts.prepareCharts(['waffle']);
  // Its problems keep a form out: too many slices for the ring, and a mean has no share.
  expect(charts.adviseCharts('what-share', input())).toEqual(['stacked-bar-100', 'slope', 'waffle']);
  expect(charts.adviseCharts('over-time', input())).toEqual([]);
  expect(charts.adviseCharts('who-leads', input())).toEqual(['bar']);
});
test('an input is whole, whatever is given', () => {
  const result = resultOf();
  expect(charts.inputOf(result)).toEqual({
    ...{ result, others: [], reference: null, shapes: null, icon: null },
    options: { highlight: null, annotations: [], target: null, multiples: false, icon: null },
  });
  const icon = { id: 'wrench', size: 24, nodes: [] };
  expect(charts.inputOf(result, { icon })).toMatchObject({ result, icon, others: [] });
});
