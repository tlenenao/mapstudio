import { beforeEach, expect, test, vi } from 'vitest';
import { type Block, chartKindSchema, neutralOptions } from '../schema/index.ts';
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
  vi.doMock('./shapes/relations.ts', () => family('RELATIONS', {}));
  vi.doMock('./shapes/dots.ts', () => family('DOTS', { scatter: shape('Nuage') }));
  vi.doMock('./shapes/maps.ts', () => family('MAPS', {}));
  loads.length = 0;
  charts = await import('./index.ts');
});
const input = (changes = {}, more: Partial<ChartInput> = {}) => charts.inputOf(resultOf(changes), more);
const five = { points: groups(5, 4, 3, 2, 1), total: 15 };

test('a form that is not loaded says so, in the drawing and in its description', () => {
  expect(charts.chartProblems('waffle', input())).toEqual(['not-loaded']);
  const drawing = charts.renderChart('waffle', input(), contextOf(90, 60));
  expect(textsOf(drawing).join(' ')).toBe('Ce graphique n’a pas pu être chargé');
  expect(charts.describeChart('waffle', input())).toBe(
    'Graphique. Réparations par zone, année 2024. Ce graphique n’a pas pu être chargé.',
  );
});
test('a family is loaded once, and only for the forms asked', async () => {
  await charts.prepareCharts(['waffle', 'waffle']);
  await charts.prepareCharts(['slope', 'waffle']);
  expect(loads).toEqual(['TIME']);
  expect(charts.chartProblems('waffle', input())).toEqual([]);
  expect(charts.describeChart('waffle', input())).toMatch(/^Gaufre\. Réparations par zone/);
  expect(charts.renderChart('waffle', input(), contextOf(90, 60)).children).toHaveLength(1);
  // The family is there, not the form.
  expect(charts.chartProblems('timeline', input())).toEqual(['unavailable']);
});
test('every form has a family, none is there before it is asked for', async () => {
  const basic = chartKindSchema.options.slice(0, 7);
  for (const kind of basic) expect(charts.chartProblems(kind, input())).toEqual(['not-loaded']);
  await charts.prepareCharts(['bar']);
  expect(loads).toEqual([]);
  for (const kind of basic) expect(charts.chartProblems(kind, input())).not.toContain('not-loaded');
  expect(charts.missingCharts()).toEqual(chartKindSchema.options.slice(7));
  await charts.prepareCharts(chartKindSchema.options);
  expect(charts.missingCharts()).toEqual([]);
  expect(loads.sort()).toEqual(['AMOUNTS', 'DOTS', 'MAPS', 'RELATIONS', 'TIME']);
});
test('a family that fails says so, and hides none of the others', async () => {
  vi.doMock('./shapes/amounts.ts', () => {
    throw new Error('offline');
  });
  vi.doMock('./shapes/time.ts', async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return family('TIME', { waffle: shape('Gaufre') });
  });
  await expect(charts.prepareCharts(['lollipop', 'waffle', 'scatter'])).rejects.toThrow();
  expect(charts.chartProblems('lollipop', input())).toEqual(['not-loaded']);
  expect(charts.missingCharts()).toContain('lollipop');
  expect(charts.missingCharts()).not.toContain('waffle');
  for (const kind of ['waffle', 'scatter'] as const) expect(charts.chartProblems(kind, input())).toEqual([]);
});
test('the forms to offer are those that are there', async () => {
  const basic = chartKindSchema.options.slice(0, 7);
  expect(charts.availableCharts()).toEqual([]);
  await charts.prepareCharts(['donut']);
  expect(charts.availableCharts()).toEqual(basic);
  await charts.prepareCharts(chartKindSchema.options);
  expect(charts.availableCharts()).toEqual([...basic, 'lollipop', 'slope', 'waffle', 'scatter']);
});
test('an advice does not take the place of the drawing', async () => {
  vi.doMock('./shapes/time.ts', () =>
    family('TIME', {
      waffle: shape('Gaufre', { problems: () => ['annotation-hidden'] }),
      slope: shape('Pente', { problems: () => ['annotation-hidden', 'not-two-periods'] }),
    }),
  );
  await charts.prepareCharts(['waffle']);
  expect(charts.chartProblems('waffle', input())).toEqual(['annotation-hidden']);
  expect(charts.chartRefusal('waffle', input())).toBeNull();
  expect(textsOf(charts.renderChart('waffle', input(), contextOf(90, 60)))).toEqual([]);
  expect(charts.describeChart('waffle', input())).toMatch(/^Gaufre\. .*Maximum/);
  expect(charts.adviseCharts('what-share', input())).toContain('waffle');
  // Whatever its rank among the problems.
  expect(charts.chartRefusal('slope', input())).toBe('not-two-periods');
  expect(charts.describeChart('slope', input())).toMatch(/Il faut deux périodes\.$/);
  expect(charts.adviseCharts('what-share', input())).not.toContain('slope');
});
test('a form may describe itself, but never what it cannot show', async () => {
  const describe = ({ result }: ChartInput) => `${result.points.length} parts.`;
  vi.doMock('./shapes/time.ts', () => family('TIME', { waffle: shape('Gaufre', { describe }) }));
  await charts.prepareCharts(['waffle']);
  expect(charts.describeChart('waffle', input(five))).toBe(
    'Gaufre. Réparations par zone, année 2024. 5 parts.',
  );
  expect(charts.describeChart('waffle', input({ total: null, totalMasked: true }))).not.toContain('parts');
});
test('no form shows what is protected, nor draws nothing', async () => {
  await charts.prepareCharts(['waffle']);
  expect(charts.chartProblems('waffle', input({ total: null, totalMasked: true }))).toEqual(['all-masked']);
  expect(charts.chartProblems('waffle', input({ points: [], total: null }))).toEqual(['no-data']);
});
test('advises the forms that answer the question, the best first', async () => {
  await charts.prepareCharts(['bar']);
  expect(charts.adviseCharts('what-share', input(five))).toEqual(['donut', 'stacked-bar-100']);
  await charts.prepareCharts(['waffle']);
  // Its problems keep a form out: too many slices for the ring, and a mean has no share.
  expect(charts.adviseCharts('what-share', input())).toEqual(['stacked-bar-100', 'slope', 'waffle']);
  expect(charts.adviseCharts('over-time', input())).toEqual([]);
  expect(charts.adviseCharts('who-leads', input())).toEqual(['bar']);
});
test('what the options need is only loaded for a page that uses them', async () => {
  const block = (options: Partial<ChartInput['options']>) =>
    ({ type: 'chart', kind: 'bar', options: { ...neutralOptions(), ...options } }) as Block;
  const highlighted = input({}, { options: { ...neutralOptions(), highlight: 'Z03' } });
  await charts.prepareBlocks([block({})]);
  expect(charts.chartProblems('bar', input())).toEqual([]);
  // Not drawn as if it had no option.
  expect(charts.chartProblems('bar', highlighted)).toEqual(['not-loaded']);
  expect(charts.missingCharts()).toContain('bar');
  await charts.prepareBlocks([block({}), block({ highlight: 'Z03' })]);
  expect(charts.chartProblems('bar', highlighted)).toEqual([]);
  expect(charts.missingCharts()).not.toContain('bar');
});
test('a table that is not loaded says so as a form does, until another call brings it', async () => {
  const decor = { bars: false, arrows: false, heat: false, sparkline: false };
  const said = 'Ce tableau n’a pas pu être chargé';
  const block = { type: 'table' } as Block;
  const draw = () => textsOf(charts.renderTable(input(five), decor, contextOf(90, 60))).join(' ');
  await charts.prepareBlocks([]);
  expect(charts.tableProblem()).toBe('not-loaded');
  expect(draw()).toBe(said);
  expect(charts.describeTable('Prix', input(five), decor)).toBe(`Tableau « Prix ». ${said}.`);
  vi.doMock('./table.ts', () => {
    throw new Error('offline');
  });
  await expect(charts.prepareBlocks([block])).rejects.toThrow();
  expect(charts.tableProblem()).toBe('not-loaded');
  vi.doUnmock('./table.ts');
  await charts.prepareBlocks([block]);
  expect(charts.tableProblem()).toBeNull();
  expect(draw()).toContain('Zone 0');
  expect(charts.describeTable('Prix', input(five), decor)).toMatch(/^Tableau « Prix »\. 5 lignes/);
});
test('a key figure is only loaded in the forms that need more, and says when it is not', async () => {
  const block = (kind: string) => ({ type: 'kpi', kind }) as Block;
  const options = { ...neutralOptions(), target: { value: 30, label: 'But' } };
  const aimed = input(five, { options });
  await charts.prepareBlocks([block('figure')]);
  expect(charts.figureProblem('figure', aimed)).toBeNull();
  expect(charts.describeFigure('figure', 'Vélos', aimed)).toBe(charts.describeKpi('Vélos', aimed.result));
  expect(charts.figureProblem('progress', aimed)).toBe('not-loaded');
  const said = 'Ce chiffre n’a pas pu être chargé';
  expect(textsOf(charts.renderFigure('progress', '', aimed, contextOf(90, 60))).join(' ')).toBe(said);
  // As the page, which does not show the value either.
  expect(charts.describeFigure('progress', 'Vélos', aimed)).toBe(`Vélos, année 2024. ${said}.`);
  await charts.prepareBlocks([block('progress')]);
  expect(charts.figureProblem('progress', aimed)).toBeNull();
  expect(charts.describeFigure('progress', '', aimed)).toContain('But : 30.');
  expect(textsOf(charts.renderFigure('progress', '', aimed, contextOf(90, 60))).join(' ')).toContain('15');
  expect(charts.figureProblem('progress', input(five))).toBe('needs-target');
});
test('tells which question a form answers, once it is loaded', async () => {
  expect(charts.questionOf('waffle')).toBeUndefined();
  await charts.prepareCharts(['waffle']);
  expect(charts.questionOf('waffle')).toBe('what-share');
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
