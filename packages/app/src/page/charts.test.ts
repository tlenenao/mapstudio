import { type BlockOf, DEFAULT_THEME, neutralOptions, neutralRequest } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import type { Shape } from '../../../core/src/charts/shape.ts';
import { resultOf, textsOf } from '../../../core/src/charts/testing/index.ts';
import { definitionOf } from '../editor/testing.ts';
import { type BlockData, compose } from './compose.ts';
import { fakeMeasurer } from './testing.ts';

// It writes the key to highlight, which is one of its options.
const WAFFLE: Shape = {
  ...{ name: 'Gaufre', question: 'what-share', problems: () => [], score: () => 1 },
  draw:
    ({ options }) =>
    () => ({ nodes: [{ tag: 'text', attributes: {}, children: [options.highlight ?? ''] }] }),
};
vi.mock('../../../core/src/charts/shapes/time.ts', async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { TIME: { waffle: WAFFLE } };
});
vi.mock('../../../core/src/charts/shapes/amounts.ts', () => {
  throw new Error('offline');
});

const chart = (kind: 'waffle' | 'lollipop', order: number): BlockOf<'chart'> => ({
  ...{ id: kind, type: 'chart', kind, mode: 'locked', alt: null, title: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
  options: { ...neutralOptions(), highlight: 'amber' },
  placement: { mode: 'grid', slot: 'main', order, span: null },
});

test('waits for the forms of the page, passes them their options, and does without one that fails', async () => {
  const ready: BlockData = { status: 'ready', result: resultOf() };
  const { document, problems } = await compose(
    {
      ...{ definition: definitionOf(chart('waffle', 0), chart('lollipop', 1)), theme: DEFAULT_THEME },
      results: new Map([
        ['waffle', ready],
        ['lollipop', ready],
      ]),
      metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 },
      timeZone: 'Europe/Berlin',
    },
    fakeMeasurer().measurer,
    null,
  );
  const words = document.pages[0]?.blocks.map(({ content }) =>
    content.kind === 'drawing' ? textsOf(content.drawing).join(' ') : '',
  );
  expect(words).toEqual(['amber', 'Ce graphique n’est pas encore disponible']);
  expect(problems.filter(({ kind }) => kind === 'chart')).toMatchObject([
    { block: 'lollipop', detail: 'unavailable' },
  ]);
});
