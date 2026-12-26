import { expect, test } from 'vitest';
import { chartKindSchema, neutralOptions, type SvgNode } from '../schema/index.ts';
import { renderChart, renderTable } from './chart.ts';
import { describeChart, describeTable } from './describe.ts';
import { chartProblems, inputOf, loadTable, prepareCharts } from './registry.ts';
import type { ChartInput } from './shape.ts';
import { contextOf, resultOf, textsOf } from './testing/index.ts';

const DECOR = { bars: false, arrows: false, heat: false, sparkline: false };
const SIZES = [20, 30, 45, 60, 90, 180].flatMap((width) =>
  [20, 40, 60, 120].flatMap((height) => [8, 10].map((body) => [width, height, body] as const)),
);
const NAMED = [
  ['Amber', 40],
  ['Slate', 20],
  ['Cobalt', 12],
] as const;
const towns = (end: string) => `Communauté de communes ${end}`;

test.each([
  'Émeraude et Indigo ensemble',
  'Secteur du Grand Atelier, Secteur de la Petite Forge et Secteur des Vieux Moulins ensemble',
  `${towns('des Vallées et Plateaux du Nord')} et ${towns('des Rivières et Collines du Sud')} ensemble`,
])('the number of a group never reads as that of its first name: %s', async (label) => {
  await prepareCharts(chartKindSchema.options, true);
  await loadTable();
  const shared = { key: 'G1', label, value: 55, previous: 50, members: ['G1', 'G2'] };
  const points = [shared, ...NAMED.map(([label, value]) => ({ key: label, label, value, previous: value }))];
  const result = resultOf({ points, total: 127, compare: 'previous-year', previousTotal: 122 });
  const wrong: string[] = [];
  // Wherever the name begins, its last word follows.
  const check = (where: string, text: string) => {
    const start = label.slice(0, 4);
    for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, at + 4))
      if (!text.slice(at, at + label.length + 6).includes('ensemble')) wrong.push(`${where}: ${text}`);
  };
  const seen = new Set<string>();
  for (const input of [inputOf(result), inputOf(result, { others: [{ ...result, name: 'Autre' }] })]) {
    for (const kind of chartKindSchema.options) {
      if (chartProblems(kind, input).length > 0) continue;
      seen.add(kind);
      check(kind, describeChart(kind, input));
      for (const [width, height, body] of SIZES)
        check(
          `${kind} ${width} × ${height}`,
          textsOf(renderChart(kind, input, contextOf(width, height, body))).join(' '),
        );
    }
    check('table', describeTable('', input, DECOR));
    for (const [width, height, body] of SIZES)
      check(`table ${width}`, textsOf(renderTable(input, DECOR, contextOf(width, height, body))).join(' '));
  }
  expect(seen.size).toBeGreaterThanOrEqual(10);
  expect(seen).toContain('scatter');
  expect(wrong).toEqual([]);
});

// One of its members is what the page puts forward.
test.each([4, 12])('no form puts a group forward without its name, beside %d others', async (n) => {
  await prepareCharts(chartKindSchema.options, true);
  const label = 'Émeraude et Indigo ensemble';
  const measure = (name: string, by: number) => {
    const rest = Array.from({ length: n }, (_, i) => ({
      key: `A${i}`,
      label: `Secteur ${i}`,
      value: 14 + ((i * by) % 83),
    }));
    const points = [...rest, { key: 'G1', label, value: 55, members: ['G1', 'G2'] }];
    return { ...resultOf({ points, total: null }), name };
  };
  const others = [measure('Deux', 37), measure('Trois', 23)];
  const [plain, lit] = [null, 'G2'].map((highlight) =>
    inputOf(measure('Un', 57), { others, options: { ...neutralOptions(), highlight } }),
  ) as [ChartInput, ChartInput];
  const wrong: string[] = [];
  let shown = 0;
  for (const kind of chartKindSchema.options) {
    if (chartProblems(kind, lit).length > 0) continue;
    for (const [width, height, body] of SIZES) {
      const [before, after] = [plain, lit].map((input) =>
        renderChart(kind, input, contextOf(width, height, body)),
      );
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      shown++;
      // No drawing at all says nothing false.
      if (!/ensemble|trop petit/.test(textsOf(after as SvgNode).join(' ')))
        wrong.push(`${kind} ${width} × ${height}, ${body}`);
    }
  }
  expect(shown).toBeGreaterThan(50);
  expect(wrong).toEqual([]);
  for (const kind of ['scatter', 'bubble'] as const) {
    expect(describeChart(kind, lit)).toContain(
      `Le groupe à mettre en avant est réuni à d’autres : ${label}.`,
    );
    expect(describeChart(kind, plain)).not.toContain('mettre en avant');
  }
});
