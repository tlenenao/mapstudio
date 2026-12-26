import {
  type Block,
  checkPage,
  GRID_TEMPLATE,
  neutralOptions,
  neutralRequest,
  newDefinition,
  SKINS,
} from '@mapstudio/core';
import { expect, it } from 'vitest';
import { resultOf } from '../../../core/src/charts/testing/index.ts';
import { pageThemeOf, ranked } from '../theme.ts';
import { compose } from './compose.ts';
import { fakeMeasurer, ready } from './testing.ts';

const placed = (id: string, order: number, slot: 'hero' | 'main' = 'main') =>
  ({
    id,
    mode: 'auto',
    alt: 'Réparations',
    group: null,
    placement: { mode: 'grid', slot, order, span: null },
  }) as const;
const data = (indicator: string) =>
  ({
    from: 'catalogue',
    request: { ...neutralRequest(), indicator, groupBy: { kind: 'none' }, compare: 'none' },
  }) as const;

it.each(SKINS.map(({ id }) => `${id}@1`))('%s passes the checks of the page', async (skin) => {
  const blocks: Block[] = [
    {
      ...placed('kpi', 0, 'hero'),
      type: 'kpi',
      kind: 'figure',
      target: null,
      label: null,
      data: data('repairs@1'),
    },
    ...['repairs@1', 'returns@1'].map(
      (indicator, i): Block => ({
        ...{ ...placed(indicator, i + 1), type: 'chart', kind: 'bar', title: null },
        ...{ options: neutralOptions(), data: data(indicator) },
      }),
    ),
  ];
  const definition = newDefinition('page-1');
  definition.parameters.theme = skin;
  definition.pages = [{ id: 'page-1', grid: null, blocks }];
  const results = new Map(blocks.map(({ id }) => [id, resultOf()]));
  const shown = new Map([...results].map(([id, result]) => [id, ready(result)]));
  const { document, layout } = await compose(
    {
      ...{ definition, theme: pageThemeOf(definition).theme, results: ranked(definition, shown) },
      ...{ metadata: { author: '', date: '2026-01-15T10:00:00Z', revision: 1 }, timeZone: 'Europe/Berlin' },
    },
    fakeMeasurer().measurer,
    null,
  );
  const found = checkPage({
    definition,
    document,
    layout,
    template: GRID_TEMPLATE,
    results,
    images: new Map(),
  });
  expect(found).toEqual([]);
});
