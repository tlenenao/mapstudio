import { expect, test } from 'vitest';
import { DEFAULT_THEME, neutralOptions, type PageTheme } from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { renderChart } from './chart.ts';
import { inputOf, prepareCharts } from './registry.ts';
import { byMonth, contextOf, masked, nodesOf, resultOf, ZONES } from './testing/index.ts';

const MONTHS = byMonth([3, 5, 4, null, 9, 7, -2, 12]);
const widthsOf = (theme: PageTheme) => {
  const drawings = [
    renderChart('line', inputOf(MONTHS, { options: neutralOptions() }), { ...contextOf(90, 60), theme }),
    renderChart('bar', inputOf(resultOf({ points: [...ZONES, masked('Z09')] })), {
      ...contextOf(90, 60),
      theme,
    }),
  ];
  return new Set(
    drawings
      .flatMap((drawing) => (['path', 'rect'] as const).flatMap((tag) => nodesOf(drawing, tag)))
      .flatMap(({ attributes }) => attributes['stroke-width'] ?? []),
  );
};

test('the first forms draw with the widths of the theme', async () => {
  await prepareCharts(['line', 'bar']);
  const first = widthsOf(DEFAULT_THEME);
  for (const width of [0.15, 0.25, 0.5]) expect(first).toContain(width);
  for (const { id } of SKINS) {
    const theme = themeOf(`${id}@1`, SKINS) as PageTheme;
    const { hairline, line, accent } = theme.strokes;
    const widths = widthsOf(theme);
    for (const width of [hairline, line, accent]) expect(widths).toContain(width);
    expect(widths).not.toContain(0.15);
  }
});
