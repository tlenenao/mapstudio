import {
  type BlockOf,
  computedBlockSchema,
  contrastRatio,
  type DataResult,
  DEFAULT_THEME,
  describeKpi,
  gridOf,
  loadFigures,
  loadTable,
  neutralOptions,
  neutralRequest,
  type PageTheme,
  prepareCharts,
  type Rect,
  SKINS,
  type SvgNode,
  themeOf,
} from '@mapstudio/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { resultOf, textsOf } from '../../../core/src/charts/testing/index.ts';
import { texts } from '../texts.ts';
import { altOf, type BlockData, contentOf } from './content.ts';
import { fakeMeasurer, ready } from './testing.ts';

beforeAll(() => prepareCharts(['bar']));

const common = {
  mode: 'auto',
  alt: null,
  group: null,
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
const RECT = { x: 10, y: 20, width: 80, height: 50 };

/** Always one that the schema of the document accepts. */
async function drawn(
  block: BlockOf<'kpi' | 'chart' | 'table'>,
  data: BlockData,
  rect: Rect = RECT,
  theme: PageTheme = DEFAULT_THEME,
) {
  const content = await contentOf(block, {
    rect,
    grid: gridOf('a4-portrait', 'standard'),
    theme,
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

// Before the others: what is not loaded yet is only seen once.
describe('a table and a key figure with its drawing', () => {
  const table: BlockOf<'table'> = {
    ...common,
    ...{ id: 't', type: 'table', title: null },
    decor: { bars: true, arrows: false, heat: false, sparkline: false },
  };
  const progress: BlockOf<'kpi'> = { ...kpi, kind: 'progress', target: { value: 300, label: 'Objectif' } };
  it('say that their file did not come, then draw', async () => {
    expect((await drawn(table, ready(resultOf()))).labels.join(' ')).toContain('n’a pas pu être chargé');
    expect(altOf(table, ready(resultOf()))).toContain('n’a pas pu être chargé');
    expect((await drawn(progress, ready(single))).labels.join(' ')).toContain('n’a pas pu être chargé');
    await Promise.all([loadTable(), loadFigures()]);
    const { labels, words } = await drawn(table, ready(resultOf()));
    expect(words).toBe('Réparations par zone');
    expect(labels).toEqual(expect.arrayContaining(['Indigo', '51']));
    expect(altOf(table, ready(resultOf()))).toMatch(/^Tableau « Réparations par zone ».*Indigo/);
    expect((await drawn(progress, ready(single))).labels.join(' ')).toMatch(/240.*Objectif/);
    expect(altOf(progress, ready(single))).toMatch(/^Réparations : 240.*Objectif/);
  });
  it('a protected total is said', async () => {
    const result = resultOf({ points: [], total: null, totalMasked: true });
    const { labels } = await drawn(table, ready(result));
    expect(labels.join(' ')).toContain('Donnée protégée');
    expect(altOf(table, ready(result))).toContain('Donnée protégée');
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
});

describe('beside a value', () => {
  const sector = resultOf({ grouping: { kind: 'none' }, points: [], name: 'Son secteur', total: 1200 });
  it('a key figure names its reference and gives it, under its title', async () => {
    const { words, drawingRect } = await drawn(kpi, ready(single, { reference: sector }));
    expect(words).toBe('Son secteur : 1\u202f200');
    expect(drawingRect.y).toBeGreaterThan(words.length);
    expect(drawingRect.y + drawingRect.height).toBeCloseTo(50);
  });
  it('a chart does not write the value of its reference, which could give a hidden group away', async () => {
    const { words } = await drawn(chart, ready(resultOf(), { reference: sector }));
    expect(words).toBe('Par zone');
  });
  it('says once that some of the data are provisional, whichever they are', async () => {
    const provisional: DataResult = { ...sector, provisional: true };
    for (const more of [{ others: [provisional] }, { reference: provisional }, {}]) {
      const main: DataResult = Object.keys(more).length === 0 ? { ...single, provisional: true } : single;
      const { words } = await drawn(chart, ready(main, more));
      expect(words).toBe('Par zoneDonnées provisoires');
    }
  });
  it('says how many zones without a code are left out, but not on a map, which draws them', async () => {
    const left: DataResult = { ...single, uncodedZones: 2 };
    const said = 'Par zone2 zones sans code ne sont pas affichées';
    expect((await drawn(chart, ready(left))).words).toBe(said);
    expect((await drawn(chart, ready(single, { others: [left] }))).words).toBe(said);
    const shapes = { zones: [] } as never;
    expect((await drawn(chart, ready(left, { shapes }))).words).toBe('Par zone');
  });
  it('a chart that compares draws the reference', async () => {
    await prepareCharts(['reference-bar']);
    const bars: BlockOf<'chart'> = { ...chart, kind: 'reference-bar' };
    const { labels } = await drawn(
      bars,
      ready(resultOf({ additivity: 'none' }), { reference: { ...sector, total: 40 } }),
    );
    expect(labels.join(' ')).toContain('Son secteur');
  });
});

describe('the alternative text', () => {
  it('is the one of the author if there is one', () => {
    expect(altOf({ ...kpi, alt: 'Deux cent quarante' }, ready(single))).toBe('Deux cent quarante');
  });
  it('always says a filter and a statistic of the author, whoever wrote it', () => {
    const filtered = ready({ ...single, name: 'Réparations (Issue : réparé)', filter: 'Issue : réparé' });
    const told = 'Chiffres filtrés : Réparations (Issue : réparé).';
    expect(altOf({ ...kpi, alt: 'Deux cent quarante.' }, filtered)).toBe(`Deux cent quarante. ${told}`);
    expect(altOf({ ...kpi, label: 'Réparations' }, filtered)).toContain(told);
    // Its name says it already.
    expect(altOf(kpi, filtered)).not.toContain(told);
    const long = altOf(
      { ...kpi, alt: 'a'.repeat(1000) },
      ready({ ...single, name: 'n'.repeat(2000), filter: 'x' }),
    );
    expect(long).toHaveLength(2000);
    expect(altOf(kpi, ready({ ...single, indicator: 'own.k@1' }))).toContain(
      'Statistique propre à cette infographie : Réparations.',
    );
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
    ...{ id: 's', type: 'shape', mode: 'locked', alt: null, group: null, shape, paint },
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
    const loading: BlockData = {
      status: 'loading',
      previous: { result: single, others: [], reference: null },
    };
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

describe('a skin', () => {
  const themes = SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme);
  const themed = (id: string) => themes.find(({ ref }) => ref === `${id}@1`) as PageTheme;
  const all = (node: SvgNode): SvgNode[] => [
    node,
    ...node.children.flatMap((child) => (typeof child === 'string' ? [] : all(child))),
  ];
  const paintsOf = (node: SvgNode) => new Set(all(node).flatMap(({ attributes: a }) => [a.fill, a.stroke]));
  const at = (id: string, block: BlockOf<'kpi' | 'chart'>, data: BlockData, rect = RECT) =>
    drawn(block, data, rect, themed(id));

  it('puts a panel behind the figures, or a line above them', async () => {
    for (const block of [kpi, chart]) {
      const data = ready(block === kpi ? single : resultOf());
      const [editorial, institutional, sober] = await Promise.all(
        ['editorial', 'institutional', 'sober'].map((id) => at(id, block, data)),
      );
      expect(paintsOf(editorial?.drawing as SvgNode)).not.toContain(themed('editorial').colors.surface);
      for (const [id, shown] of [
        ['institutional', institutional],
        ['sober', sober],
      ] as const)
        expect(shown?.drawing.children[0]).toMatchObject({
          attributes: { fill: themed(id).colors.surface },
        });
      expect(paintsOf(institutional?.drawing as SvgNode)).toContain(themed('institutional').colors.primary);
    }
  });
  it('writes a title that is read on its band', async () => {
    const { caption, drawingRect } = await at('institutional', chart, ready(resultOf()));
    const { primary, onPrimary } = themed('institutional').colors;
    expect(caption[0]?.style.color).toBe(onPrimary);
    expect(contrastRatio(onPrimary, primary)).toBeGreaterThanOrEqual(4.5);
    // Inside its panel, on both sides.
    const [line] = caption[0]?.lines ?? [];
    expect(line?.x).toBeGreaterThan(1);
    expect((line?.x ?? 0) + (line?.width ?? 0)).toBeLessThan(RECT.width - 1);
    expect(drawingRect).toEqual({ x: 0, y: 0, width: RECT.width, height: RECT.height });
  });
  it('gives an indicator its colour, by its rank on the page', async () => {
    for (const { ref, series } of themes) {
      const [id = ''] = ref.split('@');
      for (const rank of [0, 1, 8]) {
        const { drawing } = await at(id, chart, { ...ready(resultOf()), rank });
        const own = series[rank % 8] as string;
        // Without its panel, which has the colour of the page.
        const paints = paintsOf(drawing.children.at(-1) as SvgNode);
        expect(paints).toContain(own);
        for (const other of series.filter((color) => color !== own)) expect(paints).not.toContain(other);
      }
    }
  });
  it('keeps a figure of the grid in the middle of a high frame, and near the top in the templates', async () => {
    const theme = themeOf('institutional@1', SKINS) as PageTheme;
    const shifts = await Promise.all(
      [{}, { isHero: false, isPoster: false }].map(async (more) => {
        const content = await contentOf(kpi, {
          ...{ rect: { ...RECT, height: 120 }, grid: gridOf('a4-portrait', 'standard'), theme, ...more },
          ...{ data: ready(single), measurer: fakeMeasurer().measurer },
        });
        const all = [...JSON.stringify(content).matchAll(/translate\(0 ([\d.]+)\)/g)];
        return Number(all.at(-1)?.[1]);
      }),
    );
    expect(shifts[0]).toBeGreaterThan(3 * (shifts[1] as number));
  });
  it('writes a figure in the colour of its indicator, still read when it is pale', async () => {
    for (const { ref, titleWeight, panel, colors } of themes)
      for (const data of [
        ready(single),
        { status: 'loading', previous: { result: single, others: [], reference: null } } as const,
      ]) {
        const { drawing } = await at(ref.split('@')[0] as string, kpi, { ...data, rank: 1 });
        const figure = all(drawing).find(({ children }) => children[0] === '240');
        expect(figure?.attributes['font-weight']).toBe(titleWeight);
        // What is really behind it: its panel, or the page.
        const behind = panel === 'none' ? colors.background : colors.surface;
        if (panel !== 'none') expect(paintsOf(drawing)).toContain(behind);
        expect(contrastRatio(figure?.attributes.fill ?? '', behind)).toBeGreaterThanOrEqual(4.5);
      }
  });
  it('writes only the figure in the font of the titles, and measures it so', async () => {
    const { title, body } = themed('editorial').fonts;
    expect(title).not.toBe(body);
    const compared = resultOf({
      grouping: { kind: 'none' },
      points: [],
      compare: 'previous-year',
      previousTotal: 200,
    });
    const { measurer } = fakeMeasurer();
    const measured = new Map<string, string>();
    const content = await contentOf(kpi, {
      ...{ rect: RECT, grid: gridOf('a4-portrait', 'standard'), theme: themed('editorial') },
      data: ready(compared),
      measurer: {
        ...measurer,
        measureText: (text, font) => {
          measured.set(text, font.family);
          return measurer.measureText(text, font);
        },
      },
    });
    if (content.kind !== 'drawing') throw new Error(content.kind);
    expect(content.drawing.attributes['font-family']).toBe(`'${body}'`);
    const written = all(content.drawing).filter(({ tag }) => tag === 'text');
    // The figure, its label and its change.
    expect(written.length).toBeGreaterThan(2);
    for (const { attributes, children } of written) {
      const text = String(children[0]);
      expect(attributes['font-family']).toBe(text === '240' ? `'${title}'` : undefined);
      expect(measured.get(text)).toBe(text === '240' ? title : body);
    }
  });
  it('stays valid in any frame', async () => {
    for (const { ref } of themes)
      for (const [width, height] of [
        [80, 5],
        [4, 60],
        [1, 1],
      ] as const)
        for (const block of [kpi, chart])
          for (const data of [ready(single), { status: 'loading' }, { status: 'error', message: 'Refusé' }])
            await at(ref.split('@')[0] as string, block, data as BlockData, { ...RECT, width, height });
  });
  it('pales every colour of a drawing that is being read again, but not its panel', async () => {
    const now = await at('sober', kpi, {
      status: 'loading',
      previous: { result: single, others: [], reference: null },
    });
    expect(now.drawing.children[0]).toMatchObject({ attributes: { fill: themed('sober').colors.surface } });
    expect(now.drawing.attributes.fill).not.toBe('#000000');
  });
});
