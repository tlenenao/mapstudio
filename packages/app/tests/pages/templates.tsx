import {
  type Block,
  blocksOfSlot,
  type ChartKind,
  changeTemplate,
  type DataPoint,
  type DataResult,
  type Definition,
  type Density,
  type FormatId,
  neutralOptions,
  neutralRequest,
  newDefinition,
  newMapBlock,
  pageOf,
  type SlotId,
  type TextRole,
  templateOf,
  type Want,
} from '@mapstudio/core';
import { createRoot } from 'react-dom/client';
import { byMonth, resultOf } from '../../../core/src/charts/testing/index.ts';
import { codeOf, NAMES, TERRITORY } from '../../../core/src/charts/testing/zones.ts';
import { type BlockData, compose } from '../../src/page/compose.ts';
import { PageView } from '../../src/page/PageView.tsx';
import { ready } from '../../src/page/testing.ts';
import { createMeasurer } from '../../src/text/freeze.ts';
import { pageThemeOf, ranked } from '../../src/theme.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

// An imaginary workshop, with what a person really puts together. `sparse`: a title, a figure and a chart.
// `typical`: all that the template expects. `long`: the same with long names, more text and protected values.
export type Content = 'sparse' | 'typical' | 'long';
export type Shown = {
  template: string;
  format: FormatId;
  density: Density | 'auto';
  skin: string;
  content: Content;
  // On a grid, which expects nothing: the first blocks that a person adds, one after the other.
  added?: { order: keyof typeof ORDERS; count: number };
};
type Added = [Want['block'] | 'webmap', Want['question']?];
export const ORDERS = {
  map: [
    ['title'],
    ['figure'],
    ['sources'],
    ['webmap'],
    ['chart', 'who-leads'],
    ['table'],
    ['takeaways'],
    ['figure'],
  ],
  charts: [
    ['title'],
    ['chart', 'who-leads'],
    ['sources'],
    ['figure'],
    ['figure'],
    ['figure'],
    ['chart', 'over-time'],
    ['chart', 'what-share'],
  ],
  many: [['title'], ['sources'], ...Array.from({ length: 16 }, (): Added => ['chart', 'who-leads'])],
  mixed: [
    ...(['title', 'sources', 'chart', 'figure', 'figure', 'figure', 'figure', 'figure'] as const),
    ...(['takeaways', 'table', 'webmap', 'chart'] as const),
  ].map((kind): Added => [kind]),
} satisfies Record<string, Added[]>;
// Where the editor adds them.
const OWN_SLOT: Partial<Record<Added[0], SlotId>> = {
  ...{ title: 'banner', subtitle: 'banner', figure: 'hero', takeaways: 'side', sources: 'footer' },
};

/** `isProtected`: one zone in four has too few rows, and shares the number of the one before, as the data give it. */
const zones = (values: number[], isProtected = false): DataPoint[] => {
  const points = values.map((value, i): DataPoint => ({ key: codeOf(i), label: NAMES[i] as string, value }));
  if (!isProtected) return points;
  return points.flatMap((point, i) => {
    const next = points[i + 1];
    if (i % 4 === 3) return [];
    if (i % 4 !== 2 || !next) return [point];
    return {
      ...{
        key: point.key,
        label: `${point.label} et ${next.label} ensemble`,
        members: [point.key, next.key],
      },
      value: (point.value ?? 0) + (next.value ?? 0),
    };
  });
};
const FIGURES: [short: string, long: string, total: number, unit: string, decimals: number][] = [
  ['Réparations', 'Réparations terminées et rendues à leur propriétaire', 12_480, '', 0],
  ['Délai moyen', 'Délai moyen entre le dépôt et le retour de l’objet', 4.2, 'j', 1],
  ['Taux de réussite', 'Part des objets réparés sans nouvelle panne sous un an', 87.5, '%', 1],
  ['Visites', 'Visites dans tous les ateliers, sans les visites annulées', 33_105, '', 0],
  ['Pièces changées', 'Pièces changées, dont les pièces imprimées sur place', 6420, '', 0],
  ['Coût moyen', 'Coût moyen d’une réparation, pièces comprises', 38, '€', 0],
];
const SENTENCE =
  'Les ateliers rendent plus d’objets qu’il y a un an, et plus vite. Trois zones font la moitié du total. ';
const words: Partial<Record<TextRole, [string, string]>> = {
  title: [
    'Les ateliers réparent plus vite',
    'Les ateliers réparent plus d’objets, plus vite, et dans toutes les zones',
  ],
  subtitle: [
    'Bilan de l’année 2024',
    'Bilan de l’année 2024 dans les douze zones, et comparaison avec l’année d’avant',
  ],
  sources: [
    'Source : registre des ateliers, 2024',
    'Sources : registre des ateliers, 2024 ; enquête auprès des visiteurs, 2024',
  ],
  note: [
    'Une réparation compte le jour où l’objet est rendu.',
    'Une réparation compte le jour où l’objet est rendu. Les valeurs de moins de cinq objets sont protégées. Le délai ne compte pas les jours de fermeture.',
  ],
};
const text = (id: string, role: TextRole, isLong: boolean): Block => {
  const run = (words: string) => [{ text: words }];
  const base = { id, mode: 'locked', alt: null, group: null, type: 'text', role } as const;
  const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
  if (role !== 'takeaways')
    return {
      ...base,
      placement,
      text: [{ kind: 'body', align: 'left', runs: run(words[role]?.[isLong ? 1 : 0] ?? SENTENCE) }],
    };
  const points = [
    '12 480 objets réparés, 8 % de plus en un an.',
    'Trois zones font la moitié du total.',
    'Le délai passe sous cinq jours.',
  ];
  return {
    ...base,
    placement,
    text: [
      { kind: 'heading', align: 'left', runs: run('À retenir') },
      ...(isLong ? [{ kind: 'body', align: 'left', runs: run(SENTENCE) } as const] : []),
      ...points.map((point) => ({ kind: 'bullet', align: 'left', runs: run(point) }) as const),
    ],
  };
};

function contentOf({ template, content, added }: Shown): {
  blocks: Block[];
  results: Map<string, BlockData>;
} {
  const wants = templateOf(template)?.wants ?? [];
  const isLong = content === 'long';
  const results = new Map<string, BlockData>();
  const blocks: Block[] = [];
  const counts = new Map<string, number>();
  const add = (kind: Added[0], question: Want['question'] = null) => {
    const rank = counts.get(kind) ?? 0;
    counts.set(kind, rank + 1);
    const id = `${kind}-${rank + 1}`;
    const base = { id, mode: 'auto', alt: null, group: null } as const;
    const slot = (added && OWN_SLOT[kind]) ?? 'main';
    const placement = { mode: 'grid', slot, order: blocks.length, span: null } as const;
    const data = (indicator: string) =>
      ({
        from: 'catalogue',
        request: {
          ...neutralRequest(),
          indicator: `${indicator}@1`,
          groupBy: { kind: 'none' },
          compare: 'none',
        },
      }) as const;
    const give = (result: DataResult, more = {}) => results.set(id, ready(result, more));
    const [short, long, total, unit, decimals] = FIGURES[rank % FIGURES.length] as (typeof FIGURES)[number];
    const name = isLong ? long : short;
    if (kind === 'figure') {
      give(
        resultOf({
          ...{ name, total, unit, decimals, points: [], grouping: { kind: 'none' }, direction: 'up-is-good' },
          ...{ compare: 'previous-year', previousTotal: total * 0.92 },
        }),
      );
      blocks.push({
        ...base,
        placement,
        type: 'kpi',
        kind: 'figure',
        target: null,
        label: null,
        data: data(`i${rank}`),
      });
    } else if (kind === 'chart' || kind === 'map') {
      const values = [512, 455, 371, 342, 318, 290, 244, 201, 187, 140, 96, 61];
      const forms: Partial<Record<NonNullable<Want['question']>, ChartKind>> = {
        ...{
          'over-time': 'line',
          'what-share': 'donut',
          where: 'schematic-map',
          against: 'bar',
          'who-leads': 'bar',
        },
      };
      const form = forms[question ?? 'who-leads'] ?? 'bar';
      const points = zones(
        form === 'donut' ? values.slice(0, 5) : form === 'bar' && !isLong ? values.slice(0, 8) : values,
        isLong,
      );
      const grouping = { kind: 'dimension', dimension: 'area', name: 'Zone' } as const;
      if (form === 'line')
        give(
          byMonth(
            Array.from({ length: 24 }, (_, i) => 800 + 14 * i + 90 * Math.sin(i / 1.9)),
            { name },
          ),
        );
      else
        give(
          resultOf({ name, points, grouping, total: null }),
          form === 'schematic-map' ? { shapes: TERRITORY } : {},
        );
      const title = isLong ? `${long}, par zone et par ordre d’importance` : null;
      blocks.push({
        ...base,
        placement,
        type: 'chart',
        kind: form,
        title,
        options: neutralOptions(),
        data: data(`i${rank}`),
      });
    } else if (kind === 'table') {
      give(
        resultOf({
          name,
          points: zones([512, 455, 371, 342, 318, 290]),
          grouping: { kind: 'dimension', dimension: 'area', name: 'Zone' },
        }),
      );
      const decor = { bars: true, arrows: false, heat: false, sparkline: false };
      blocks.push({ ...base, placement, type: 'table', title: null, data: data('i0'), decor });
    } else if (kind === 'webmap') blocks.push({ ...newMapBlock(id, placement), alt: 'La carte' });
    else if (kind !== 'image' && kind !== 'pictogram') blocks.push({ ...text(id, kind, isLong), placement });
  };
  if (added) for (const one of ORDERS[added.order].slice(0, added.count)) add(...(one as Added));
  else if (content === 'sparse')
    for (const kind of ['title', 'figure', 'chart', 'sources'] as const) add(kind, 'who-leads');
  else for (const { block, question, count } of wants) for (let i = 0; i < count; i++) add(block, question);
  return { blocks, results };
}

const root = createRoot(document.getElementById('root') as HTMLElement);
// Not an `await` of the module: with one, the build of the tests cuts the SDK of the maps in hundreds of files.
const measurer = createMeasurer(document.body, null);
const metadata = { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 };
async function show(shown: Shown) {
  const { blocks, results } = contentOf(shown);
  const definition: Definition = newDefinition('page-1', shown.format);
  definition.parameters.theme = shown.skin;
  definition.template.density = shown.density;
  pageOf(definition).blocks = blocks;
  if (shown.added) definition.template.ref = shown.template;
  else changeTemplate(definition, shown.template);
  const { theme } = pageThemeOf(definition);
  const { document, layout, problems } = await compose(
    { definition, theme, results: ranked(definition, results), metadata, timeZone: 'Europe/Berlin' },
    await measurer,
    null,
  );
  const [page] = document.pages;
  if (page) root.render(<PageView page={page} document={document} edges="trim" />);
  const slots = Object.keys(layout.slots) as (keyof typeof layout.slots)[];
  return {
    ...{
      density: layout.density,
      crowded: layout.crowded,
      problems,
      rects: layout.rects,
      slots: layout.slots,
    },
    ids: Object.fromEntries(
      slots.map((slot) => [slot, blocksOfSlot(pageOf(definition), slot).map(({ id }) => id)]),
    ),
  };
}
export type Told = Awaited<ReturnType<typeof show>>;
Object.assign(window, { show });
