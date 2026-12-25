import {
  type BlockOf,
  computedBlockSchema,
  type DataResult,
  DEFAULT_THEME,
  describeChart,
  describeKpi,
  gridOf,
  inputOf,
  neutralOptions,
  neutralRequest,
  prepareCharts,
  type Rect,
} from '@mapstudio/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { masked, resultOf, textsOf, ZONES } from '../../../core/src/charts/testing/index.ts';
import { texts } from '../texts.ts';
import { altOf, type BlockData, contentOf } from './content.ts';
import { fakeMeasurer } from './testing.ts';

beforeAll(() => prepareCharts(['bar']));

const common = {
  mode: 'auto',
  alt: null,
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
} as const satisfies Partial<BlockOf<'kpi'>>;
const kpi: BlockOf<'kpi'> = { ...common, id: 'k', type: 'kpi', kind: 'figure', target: null, label: null };
const chart: BlockOf<'chart'> = {
  ...common,
  id: 'c',
  type: 'chart',
  kind: 'bar',
  title: 'Par zone',
  options: neutralOptions(),
};
const single = resultOf({ grouping: { kind: 'none' }, points: [] });
const ready = (result: DataResult): BlockData => ({ status: 'ready', result });
const RECT = { x: 10, y: 20, width: 80, height: 50 };

/** Always one that the schema of the document accepts. */
async function drawn(block: BlockOf<'kpi' | 'chart'>, data: BlockData, rect: Rect = RECT) {
  const content = await contentOf(block, {
    rect,
    grid: gridOf('a4-portrait', 'standard'),
    theme: DEFAULT_THEME,
    data,
    measurer: fakeMeasurer().measurer,
  });
  computedBlockSchema.parse({ id: block.id, rect, rotation: 0, alt: altOf(block, data), content });
  if (content.kind !== 'drawing') throw new Error(content.kind);
  const caption = content.caption.flatMap(({ lines }) =>
    lines.flatMap(({ runs }) => runs.map(({ text }) => text)),
  );
  return { ...content, words: caption.join(''), labels: textsOf(content.drawing) };
}

describe('a key figure', () => {
  it('shows its value and its name, and describes them', async () => {
    const { labels, words, drawingRect } = await drawn(kpi, ready(single));
    expect(labels).toEqual(['240', 'Réparations']);
    expect(words).toBe('');
    expect(drawingRect).toEqual({ x: 0, y: 0, width: 80, height: 50 });
    expect(altOf(kpi, ready(single))).toBe(describeKpi('', single));
  });
  it('takes the label of the author, in the drawing and in its description', async () => {
    const named = { ...kpi, label: 'Vélos réparés' };
    expect((await drawn(named, ready(single))).labels).toContain('Vélos réparés');
    expect(altOf(named, ready(single))).toMatch(/^Vélos réparés : 240/);
  });
});

describe('a chart', () => {
  it('has its title above, and draws in what is left', async () => {
    const { words, drawingRect, labels } = await drawn(chart, ready(resultOf()));
    expect(words).toBe('Par zone');
    // One millimetre for each character: see the double.
    expect(drawingRect.y).toBeGreaterThanOrEqual(8);
    expect(drawingRect.y + drawingRect.height).toBeCloseTo(50);
    expect(labels).toEqual(expect.arrayContaining(['Indigo', '51']));
  });
  it('is named after its data without a title', async () => {
    const untitled = { ...chart, title: null };
    expect((await drawn(untitled, ready(resultOf()))).words).toBe('Réparations par zone');
    const monthly = resultOf({ grouping: { kind: 'time', unit: 'month' } });
    expect((await drawn(untitled, ready(monthly))).words).toBe('Réparations par mois');
    expect((await drawn(untitled, ready(single))).words).toBe('Réparations');
  });
  it('stays valid in a frame lower than its title', async () => {
    const { drawingRect } = await drawn(chart, ready(resultOf()), { ...RECT, height: 5 });
    expect(drawingRect.height).toBeGreaterThan(0);
  });
  it('never lets a protected value be found from its description', () => {
    const [first, ...others] = ZONES;
    const result = resultOf({ points: [...others, masked(first?.key ?? '')] });
    const alt = altOf(chart, ready(result));
    expect(alt).toBe(describeChart('bar', inputOf(result)));
    expect(alt).not.toMatch(/240|51/);
  });
});

describe('the alternative text', () => {
  it('is the one of the author if there is one', () => {
    expect(altOf({ ...kpi, alt: 'Deux cent quarante' }, ready(single))).toBe('Deux cent quarante');
  });
  it('does not name a figure that is not there', () => {
    for (const data of [{ status: 'loading' }, { status: 'error', message: 'Refusé' }, null] as const)
      expect(altOf({ ...kpi, alt: 'Deux cent quarante' }, data)).toBeNull();
  });
});

describe('a shape', () => {
  const context = {
    ...{ rect: RECT, grid: gridOf('a4-portrait', 'standard'), theme: DEFAULT_THEME },
    ...{ data: null, measurer: fakeMeasurer().measurer },
  };
  const shape = (shape: BlockOf<'shape'>['shape'], paint: BlockOf<'shape'>['paint']): BlockOf<'shape'> => ({
    ...{ id: 's', type: 'shape', mode: 'locked', alt: null, shape, paint },
    placement: common.placement,
  });
  it('of one colour is drawn, in that of the theme without its own', async () => {
    expect(await contentOf(shape('line', { kind: 'solid', color: '#112233' }), context)).toEqual({
      ...{ kind: 'shape', shape: 'line', fill: '#112233' },
    });
    expect(await contentOf(shape('rectangle', { kind: 'solid', color: null }), context)).toEqual({
      ...{ kind: 'shape', shape: 'rectangle', fill: DEFAULT_THEME.colors.line },
    });
  });
  it('that nothing draws yet is a frame with its name, never another shape', async () => {
    for (const block of [
      shape('arrow', { kind: 'solid', color: null }),
      shape('frame', { kind: 'solid', color: null }),
      shape('rectangle', { kind: 'pattern', pattern: 'dots', color: null }),
    ]) {
      const content = await contentOf(block, context);
      if (content.kind !== 'drawing') throw new Error(content.kind);
      expect(textsOf(content.drawing)).toEqual([texts.editor.types.shape]);
    }
  });
});

describe('without a value', () => {
  it('says that it is loading, or what failed', async () => {
    for (const block of [kpi, chart]) {
      const loading = await drawn(block, { status: 'loading' });
      expect([loading.words, loading.drawing.children.length]).toEqual([texts.loading, 1]);
      const failed = await drawn(block, { status: 'error', message: 'Refusé' });
      expect([failed.words, failed.drawing.children.length]).toEqual(['Refusé', 1]);
      const { y, height } = failed.drawingRect;
      expect(y).toBeGreaterThanOrEqual(6);
      expect(y + height).toBeCloseTo(50);
    }
  });
  it('shows the last one paler, and says that it is being read again', async () => {
    const before = await drawn(kpi, ready(single));
    const loading: BlockData = { status: 'loading', previous: single };
    const now = await drawn(kpi, loading);
    expect(now.labels).toEqual(before.labels);
    expect(before.drawing.attributes.fill).toBe('#000000');
    expect(now.drawing.attributes.fill).toBe('#8c8c8c');
    const alt = `Mise à jour en cours. Dernière valeur : ${describeKpi('', single)}`;
    expect(altOf(kpi, loading)).toBe(alt);
    // Neither does the text of the author claim that it is current.
    expect(altOf({ ...kpi, alt: 'Deux cent quarante' }, loading)).toMatch(/^Mise à jour en cours\./);
  });
});
