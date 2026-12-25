import type { Question } from '../charts/index.ts';
import type { Angle } from '../facts/index.ts';
import {
  blocksOfSlot,
  GRID_TEMPLATE,
  type Preferred,
  preferredOf,
  type Template,
  type Want,
} from '../layout/index.ts';
import {
  type Block,
  type BlockType,
  type Definition,
  type Density,
  pageOf,
  type SlotId,
  slotIdSchema,
} from '../schema/index.ts';
import { cols, rows, type Shapes, slotsFrom } from './cut.ts';

const want = (slot: SlotId, block: Want['block'], question: Question | null = null, count = 1): Want => ({
  ...{ slot, block, question, count },
  optional: false,
});
const maybe = (...from: Parameters<typeof want>): Want => ({ ...want(...from), optional: true });
const [title, subtitle, sources] = [
  want('banner', 'title'),
  maybe('banner', 'subtitle'),
  want('footer', 'sources'),
];

type Most = [airy: number, standard: number, dense: number];
type Sizes = Partial<Record<BlockType, Preferred>>;
const template = (
  id: string,
  name: string,
  angle: Angle,
  [airy, standard, dense]: Most,
  shapes: Shapes,
  wants: Want[],
  sizes: Sizes = {},
): Template => ({
  ref: `${id}@1`,
  ...{ name, angle, stacked: ['banner'], even: true },
  maxBlocks: { airy, standard, dense } satisfies Record<Density, number>,
  wants: [title, subtitle, ...wants, sources],
  slots: (format, isEmpty) => slotsFrom(shapes, format, isEmpty),
  // Narrow enough for three figures beside the hero.
  preferred: ({ type }, shape) =>
    sizes[type] ??
    (type === 'kpi' ? { cols: shape === 'strip' ? 2 : 2.5, rows: 2 } : preferredOf({ type }, shape)),
});

type Body = Parameters<typeof rows>[number];
/** The title over the body, the sources under it. */
const under = (head: number, body: Body) => rows(head, 'banner', 0, body, 1, 'footer');
// A low page of nine rows is made of paper: two rows for its title, where the higher one of a screen is enough.
const underLow = (count: number, body: Body) => under(count > 8 ? 2 : 1, body);
/** The hero then the side, in a column. Alone, the hero is a band over the main slot instead. */
const column = (width: number, hero: number, isLeft: boolean, isAlone: boolean) => {
  if (isAlone) return rows(hero, 'hero', 0, 'main');
  const beside = rows(hero, 'hero', 0, 'side');
  return isLeft ? cols(width, beside, 0, 'main') : cols(0, 'main', width, beside);
};
const figures = (hero: number) => cols(hero, 'hero', 0, 'side');
/** Too low for a title over the rest. */
const strip = (...body: Body[]) => cols(3, rows(0, 'banner', 1, 'footer'), ...body);
const stripWithColumn = () => strip(0, 'main', 4, rows(2, 'hero', 0, 'side'));

// Published: a change makes `overview@2`, and the first one stays for the pages that use it.
export const TEMPLATES: readonly Template[] = [
  template(
    'overview',
    'Panorama',
    'overview',
    [8, 10, 12],
    {
      tall: () => under(2, rows(3, figures(4), 0, 'main')),
      square: () => under(2, rows(3, figures(4), 0, 'main')),
      wide: () => rows(0, cols(4, rows(3, 'banner', 0, 'hero'), 0, rows(2, 'side', 0, 'main')), 1, 'footer'),
      strip: stripWithColumn,
    },
    [
      want('hero', 'figure'),
      maybe('side', 'figure', null, 3),
      maybe('main', 'map', 'where'),
      want('main', 'chart', 'what-share'),
      maybe('main', 'chart', 'over-time'),
      maybe('main', 'takeaways'),
    ],
  ),
  template(
    'change',
    'Évolution',
    'change',
    [6, 8, 10],
    {
      tall: (_, count) => under(2, rows(0, 'main', count > 16 ? 6 : 4, figures(4))),
      square: () => under(2, rows(0, 'main', 3, figures(4))),
      wide: (isEmpty, count) => underLow(count, column(3, 3, false, isEmpty('side'))),
      strip: stripWithColumn,
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'over-time'),
      maybe('side', 'figure'),
      maybe('side', 'takeaways'),
    ],
    { chart: { cols: 12, rows: 6 } },
  ),
  template(
    'comparison',
    'Comparaison',
    'comparison',
    [6, 8, 10],
    {
      tall: (isEmpty) => under(2, column(4, 3, false, isEmpty('side'))),
      square: (isEmpty) => under(2, column(4, 3, false, isEmpty('side'))),
      wide: (isEmpty, count) => underLow(count, column(4, 2, false, isEmpty('side'))),
      strip: stripWithColumn,
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'against', 2),
      maybe('side', 'map', 'where'),
      maybe('side', 'takeaways'),
    ],
    { chart: { cols: 8, rows: 4 } },
  ),
  template(
    'portrait',
    'Portrait',
    'portrait',
    [8, 10, 12],
    {
      tall: (_, count) => under(2, rows(count > 16 ? 7 : 6, figures(6), 0, 'main')),
      square: () => under(2, rows(5, figures(6), 0, 'main')),
      wide: (_, count) =>
        rows(
          ...[0, cols(4, rows(3, 'banner', 0, 'hero'), 0, rows(count > 8 ? 4 : 3, 'side', 0, 'main'))],
          ...[1, 'footer' as const],
        ),
      strip: () => strip(3, 'hero', 0, rows(2, 'side', 0, 'main')),
    },
    [
      maybe('hero', 'image'),
      maybe('hero', 'map', 'where'),
      want('side', 'figure', null, 6),
      maybe('main', 'chart', 'who-leads', 2),
      maybe('main', 'takeaways'),
    ],
  ),
  template(
    'figure',
    'Chiffre unique',
    'figure',
    [4, 5, 6],
    {
      tall: (_, count) => under(2, rows(0, 'hero', count > 16 ? 6 : 5, cols(0, 'main', 4, 'side'))),
      square: () => under(2, rows(0, 'hero', 4, cols(0, 'main', 4, 'side'))),
      wide: (_, count) => underLow(count, cols(7, 'hero', 0, rows(0, 'main', 2, 'side'))),
      strip: () => strip(5, 'hero', 0, rows(0, 'main', 2, 'side')),
    },
    [want('hero', 'figure'), maybe('side', 'pictogram'), want('main', 'takeaways')],
  ),
  template(
    'ranking',
    'Classement',
    'ranking',
    [5, 6, 8],
    {
      tall: (isEmpty) => under(2, column(5, 3, true, isEmpty('side'))),
      square: (isEmpty) => under(2, column(5, 3, true, isEmpty('side'))),
      wide: (isEmpty, count) => underLow(count, column(4, 2, true, isEmpty('side'))),
      strip: () => strip(0, 'main', 2, 'hero', 3, 'side'),
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'who-leads'),
      maybe('side', 'map', 'where'),
      maybe('side', 'takeaways'),
      maybe('side', 'note'),
    ],
    { chart: { cols: 12, rows: 6 } },
  ),
  template(
    'map',
    'Carte d’abord',
    'place',
    [5, 6, 8],
    {
      tall: () => under(2, rows(0, 'main', 3, figures(6))),
      square: () => under(2, rows(0, 'main', 3, figures(6))),
      wide: () => rows(0, cols(4, rows(3, 'banner', 2, 'hero', 0, 'side'), 0, 'main'), 1, 'footer'),
      strip: stripWithColumn,
    },
    [
      want('main', 'map', 'where'),
      want('hero', 'figure'),
      maybe('side', 'figure'),
      maybe('side', 'takeaways'),
    ],
    { chart: { cols: 12, rows: 6 }, map: { cols: 12, rows: 6 } },
  ),
  template(
    'report',
    'Dossier',
    'reference',
    [8, 10, 14],
    {
      tall: () => under(2, rows(2, 'hero', 0, cols(0, 'main', 4, 'side'))),
      square: () => under(2, rows(2, 'hero', 0, cols(0, 'main', 4, 'side'))),
      wide: (_, count) => underLow(count, cols(3, 'hero', 0, 'main', 3, 'side')),
      strip: () => strip(3, 'hero', 0, 'main', 2, 'side'),
    },
    [
      want('hero', 'takeaways'),
      want('main', 'chart', 'what-share'),
      maybe('main', 'chart', 'over-time'),
      maybe('main', 'chart', 'who-leads'),
      maybe('main', 'table', 'who-leads'),
      maybe('side', 'figure', null, 3),
      maybe('side', 'note'),
    ],
    { chart: { cols: 4, rows: 3 }, table: { cols: 4, rows: 3 } },
  ),
];

export const templateOf = (ref: string): Template | null =>
  [...TEMPLATES, GRID_TEMPLATE].find((one) => one.ref === ref) ?? null;
/** One that is gone is shown in the grid. The definition keeps its name. */
export const templateIn = ({ template: { ref } }: Definition): Template => templateOf(ref) ?? GRID_TEMPLATE;

/** What a template calls it. */
function kindOf(block: Block): Want['block'] | null {
  switch (block.type) {
    case 'kpi':
      return 'figure';
    case 'chart':
      return block.kind.endsWith('-map') ? 'map' : 'chart';
    case 'text':
      return ['title', 'subtitle', 'note', 'sources'].includes(block.role)
        ? (block.role as 'note')
        : 'takeaways';
    case 'shape':
    case 'qr':
      return 'pictogram';
    default:
      return block.type;
  }
}

/** Where a template expects this block, beside those already there. */
export function slotFor({ wants }: Template, block: Block, there: readonly Block[]): SlotId {
  const kind = kindOf(block);
  const fits = wants.filter((one) => one.block === kind);
  const taken = (slot: SlotId) =>
    there.filter(
      ({ placement }, i) =>
        placement.mode === 'grid' && placement.slot === slot && kindOf(there[i] as Block) === kind,
    ).length;
  const free = fits.find(({ slot, count }) => taken(slot) < count);
  // One figure stands out, not two.
  return (free ?? fits.findLast(({ slot }) => slot !== 'hero'))?.slot ?? 'main';
}

/** Keeps every block, each where the new template expects it. The sizes chosen for the old one are forgotten. */
export function changeTemplate(draft: Definition, ref: string): void {
  const template = templateOf(ref);
  if (!template || draft.template.ref === ref) return;
  draft.template.ref = ref;
  const page = pageOf(draft);
  const all = slotIdSchema.options.flatMap((slot) => blocksOfSlot(page, slot));
  const there: Block[] = [];
  for (const block of all) {
    // The grid expects nothing.
    if (template.wants.length > 0) block.placement.slot = slotFor(template, block, there);
    block.placement.span = null;
    there.push(block);
  }
  const rankOf = (block: Block) => {
    const rank = template.wants.findIndex((one) => one.block === kindOf(block));
    return rank < 0 ? template.wants.length : rank;
  };
  for (const slot of slotIdSchema.options)
    all
      .filter(({ placement }) => placement.slot === slot)
      .toSorted((a, b) => rankOf(a) - rankOf(b))
      .forEach(({ placement }, order) => {
        placement.order = order;
      });
}
