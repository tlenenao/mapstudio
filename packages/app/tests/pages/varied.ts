import {
  type Block,
  type ChartKind,
  type ComputedBlock,
  type ComputedDocument,
  chartKindSchema,
  computedDocumentSchema,
  type DataResult,
  FORMATS,
  type FormatId,
  neutralOptions,
  neutralRequest,
  newDefinition,
  newMapBlock,
  type Paragraph,
  parseDefinition,
  SKINS,
  themeOf,
} from '@mapstudio/core';
import { byMonth, resultOf } from '../../../core/src/charts/testing/index.ts';
import { codeOf, NAMES, TERRITORY } from '../../../core/src/charts/testing/zones.ts';
import type { BlockData } from '../../src/data/bindings.ts';
import { preflight } from '../../src/export/preflight.ts';
import { compose } from '../../src/page/compose.ts';
import type { Measurer } from '../../src/text/freeze.ts';

// Pages drawn at random, always the same for a seed, and laid out as in the editor: every format, every look, every
// form of chart. The reference pages are always the same four, and an export can fail on one page in a hundred.

const WORDS =
  'atelier l’outil réparé cœur naïf anticonstitutionnellement œuvre d’accompagnement été « prêt » 12,5 % 1 234 567 € 98 km² où des à la bénévoles réorganisation (dont 4) Ł ő ž … − × ½ sans-rendez-vous ; soit : maïs AVAT'.split(
    ' ',
  );
const FORMAT_IDS = Object.keys(FORMATS) as FormatId[];
const LOOKS = ['default@1', ...SKINS.map(({ id, version }) => `${id}@${version}`)];
const KINDS = chartKindSchema.options;
const FIGURES = ['figure', 'sparkline', 'gauge', 'progress'] as const;
// Of the texts under the title.
const ALIGNS = ['left', 'justify', 'center', 'right'] as const;

/** Mulberry32: numbers from 0 to 1, the same for a seed. */
function drawing(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  const one = <T>(list: readonly T[]) => list[int(0, list.length - 1)] as T;
  const words = (count: number) => Array.from({ length: count }, () => one(WORDS)).join(' ');
  return { int, one, words };
}
type Draw = ReturnType<typeof drawing>;

function paragraph({ int, one, words }: Draw, kind: Paragraph['kind'], count: number): Paragraph {
  const styles = [{}, { bold: true }, { italic: true }, { bold: true, italic: true }];
  return {
    ...{ kind, align: one(ALIGNS) },
    runs: [
      { text: words(count) },
      ...Array.from({ length: int(0, 3) }, () => ({ text: ` ${words(int(1, count))}`, ...one(styles) })),
      ...(int(0, 1) ? [{ text: `${int(1, 9)}`, position: one(['super', 'sub'] as const) }] : []),
    ],
  };
}

// The forms that show periods, and the most groups or periods that some accept.
const IN_TIME: readonly ChartKind[] = ['line', 'area', 'stacked-area', 'slope', 'timeline', 'histogram'];
const MOST: Partial<Record<ChartKind, number>> = { slope: 2, donut: 5, waffle: 5, 'stacked-bar-100': 5 };
// They show one group.
const CHOSEN: readonly ChartKind[] = ['pictograms', 'locator-map'];
/** All that a form of chart may ask for: each one takes what it needs. */
function dataOf({ int, one }: Draw, kind: ChartKind): BlockData {
  const isTime = IN_TIME.includes(kind);
  const most = MOST[kind] ?? 12;
  const count = int(Math.min(3, most), most);
  const values = () => Array.from({ length: count }, () => int(20, one([90, 4000, 1_500_000])));
  const written = { decimals: int(0, 2), unit: one(['', '%', 'km²']) };
  const labelOf = (i: number) => (kind === 'pyramid' ? `${10 * i}–${10 * i + 9} ans` : (NAMES[i] as string));
  const base: DataResult = isTime
    ? byMonth(values(), written)
    : resultOf({
        points: values().map((value, i) => ({ key: codeOf(i), label: labelOf(i), value })),
        ...written,
      });
  const vary = ({ value }: { value: number | null }) => Math.round(((value ?? 0) * int(60, 140)) / 100);
  const total = base.points.reduce((sum, { value }) => sum + (value ?? 0), 0);
  const result: DataResult = {
    ...{ ...base, total, compare: 'previous-year', previousTotal: Math.round(total * 0.9) },
    points: base.points.map((point) => {
      const median = point.value ?? 0;
      const [low, q1, q3, high] = [0.5, 0.8, 1.2, 1.6].map((part) => part * median) as [
        ...[number, number, number, number],
      ];
      return { ...point, previous: vary(point), spread: { low, q1, median, q3, high } };
    }),
    split: { kind: 'dimension', dimension: 'kind', name: 'Sorte' },
    series: ['Vélos', 'Meubles'].map((label, i) => ({
      ...{ key: `S${i}`, label },
      points: base.points.map((point) => ({
        ...point,
        value: Math.round((point.value ?? 0) * (0.6 - 0.2 * i)),
      })),
    })),
  };
  const others = ['visits@1', 'hours@1'].map((indicator, i) => ({
    ...{ ...base, indicator, name: ['Visites', 'Heures'][i] as string, total },
    points: base.points.map((point) => ({ ...point, value: vary(point) })),
  }));
  const reference = { ...base, name: 'Son secteur', total: Math.round(total * 0.8) };
  return { status: 'ready', loaded: { result, others, reference, shapes: TERRITORY }, rank: int(0, 5) };
}

/** Null for a page that the application does not export. */
async function pageOf(
  seed: number,
  rank: number,
  attempt: number,
  measurer: Measurer,
): Promise<ComputedDocument | null> {
  const draw = drawing(1000 * (1000 * seed + rank) + attempt);
  const { int, one, words } = draw;
  const format = FORMAT_IDS[rank % FORMAT_IDS.length] as FormatId;
  const theme = themeOf(LOOKS[(rank + Math.floor(rank / FORMAT_IDS.length)) % LOOKS.length] as string, SKINS);
  if (!theme) throw new Error('Unknown look');
  const { width, height } = FORMATS[format];
  const results = new Map<string, BlockData>();
  const blocks: Block[] = [];
  const grid = (slot: 'banner' | 'hero' | 'main' | 'side' | 'footer') => ({
    placement: { mode: 'grid' as const, slot, order: blocks.length, span: null },
  });
  const common = (id: string) => ({ id, mode: 'locked' as const, alt: null, group: null });
  const catalogue = {
    ...{ from: 'catalogue' as const },
    request: {
      ...{ ...neutralRequest(), indicator: 'repairs@1', compare: 'previous-year' as const },
      groupBy: { kind: 'none' as const },
    },
  };
  const text = (id: string, role: 'title' | 'body' | 'takeaways' | 'sources', paragraphs: Paragraph[]) =>
    blocks.push({
      ...{ ...common(id), type: 'text', role, text: paragraphs },
      ...grid(role === 'title' ? 'banner' : role === 'sources' ? 'footer' : one(['main', 'side'])),
    });
  text('title', 'title', [{ kind: 'body', align: 'left', runs: [{ text: `Bilan ${rank} : ${words(3)}` }] }]);
  text('text', 'body', [
    paragraph(draw, 'heading', 3),
    paragraph(draw, 'body', int(8, 25)),
    paragraph(draw, 'bullet', int(3, 12)),
  ]);
  for (const i of [0, 1]) {
    results.set(`kpi-${i}`, dataOf(draw, 'line'));
    blocks.push({
      ...{ ...common(`kpi-${i}`), type: 'kpi', data: catalogue, label: one([null, 'Réparés']) },
      ...{
        kind: FIGURES[(rank + i) % FIGURES.length] ?? 'figure',
        target: { value: 5000, label: 'Objectif' },
      },
      ...grid('hero'),
    });
  }
  for (const i of [0, 1]) {
    const kind = KINDS[(2 * rank + i) % KINDS.length] ?? 'bar';
    results.set(`chart-${i}`, dataOf(draw, kind));
    blocks.push({
      ...{ ...common(`chart-${i}`), type: 'chart', kind, data: catalogue, title: `${words(2)} (${kind})` },
      options: {
        ...neutralOptions(),
        target: { value: 50, label: 'Objectif' },
        highlight: CHOSEN.includes(kind) ? 'Z02' : one([null, 'Z02']),
        annotations: [
          { kind: 'event', key: '2020-02', label: 'Ouverture' },
          { kind: 'line', at: 'mean', label: 'Moyenne' },
        ],
      },
      ...grid('main'),
    });
  }
  if (rank % 2 === 0) {
    results.set('table', dataOf(draw, 'bar'));
    blocks.push({
      ...{ ...common('table'), type: 'table', title: null, data: catalogue },
      decor: { bars: true, arrows: rank % 4 === 0, heat: rank % 4 !== 0, sparkline: false },
      ...grid('side'),
    });
  }
  text('sources', 'sources', [{ kind: 'body', align: 'left', runs: [{ text: `Atelier, ${words(4)}` }] }]);
  const hex = () => `#${int(0, 0xffffff).toString(16).padStart(6, '0')}`;
  const free = (z: number, side: number, rotation: number) => ({
    placement: {
      ...{ mode: 'free' as const, slot: null, density: null, rotation, z },
      // Some of them touch the edge, or go beyond it.
      rect: { x: int(-5, width - side), y: int(0, height - side), width: side, height: side },
    },
  });
  for (const i of [0, 1])
    blocks.push({
      ...{ ...common(`shape-${i}`), type: 'shape', shape: i === 0 ? 'rectangle' : 'line' },
      ...{ paint: { kind: 'solid', color: hex() }, ...free(i, int(5, 30), i === 0 ? int(-180, 180) : 0) },
    });
  const alt = words(4);
  blocks.push({ ...newMapBlock('map', free(5, int(30, 60), one([0, 30, 90])).placement), alt });
  const page = newDefinition('page-1', format);
  const composition = await compose(
    {
      ...{
        definition: parseDefinition({ ...page, pages: [{ id: 'page-1', grid: null, blocks }] }),
        theme,
        results,
      },
      ...{ metadata: { author: 'Zoé Exemple', date: '2025-01-15T10:20:30.000Z', revision: 1 } },
      timeZone: 'Europe/Berlin',
    },
    measurer,
    null,
  );
  // A chart that says why it is not drawn would be one form less.
  const refused = composition.problems.filter(({ kind }) =>
    ['chart', 'no-data', 'missing-glyph'].includes(kind),
  );
  if (refused.length > 0) throw new Error(`Page ${rank}: ${JSON.stringify(refused)}`);
  // Nothing draws a map on the page yet: the job gives it its files.
  const { blocking } = preflight(composition, 'pdf-accessible');
  if (blocking.some(({ kind }) => kind !== 'missing-map')) return null;
  const { document } = composition;
  return computedDocumentSchema.parse({
    ...document,
    pages: document.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block): ComputedBlock => {
        if (block.id !== 'map') return block;
        return { ...block, content: { kind: 'map', files: { pdf: null, svg: null }, background: '#dfe7ec' } };
      }),
    })),
  });
}

export async function variedPages(seed: number, count: number, measurer: Measurer) {
  const pages: ComputedDocument[] = [];
  for (let rank = 0; rank < count; rank++) {
    let page: ComputedDocument | null = null;
    for (let attempt = 0; !page; attempt++) {
      if (attempt === 50) throw new Error(`Page ${rank}: nothing that can be exported`);
      page = await pageOf(seed, rank, attempt, measurer);
    }
    pages.push(page);
  }
  return pages;
}
