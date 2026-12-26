import type { Question } from '../charts/index.ts';
import type { Angle } from '../facts/index.ts';
import {
  blocksOfSlot,
  GRID_TEMPLATE,
  type Grid,
  gridOf,
  type PageShape,
  type Template,
  type Want,
} from '../layout/index.ts';
import {
  type Block,
  type Definition,
  type Density,
  type Page,
  type SlotId,
  slotIdSchema,
  type TextRole,
} from '../schema/index.ts';
import { cols, orderFrom, rows, type Shapes, slotsFrom } from './cut.ts';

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
/** Columns of a chart or of a table. */
type Widths = Record<PageShape, number>;
const TWO: Widths = { tall: 6, square: 6, wide: 4, strip: 2 };
const ONE: Widths = { tall: 12, square: 12, wide: 12, strip: 12 };
const template = (
  id: string,
  name: string,
  angle: Angle,
  [airy, standard, dense]: Most,
  shapes: Shapes,
  wants: Want[],
  widths: Widths = ONE,
  version = 1,
): Template => ({
  ref: `${id}@${version}`,
  ...{ name, angle, stacked: ['banner'], even: true },
  maxBlocks: { airy, standard, dense } satisfies Record<Density, number>,
  wants: [title, subtitle, ...wants, sources],
  slots: (format, isEmpty) => slotsFrom(shapes, format, isEmpty),
  order: (format, isEmpty) => orderFrom(shapes, format, isEmpty),
  preferred: (block, shape) => {
    // Narrow enough for three figures beside the hero.
    if (block.type === 'kpi') return { cols: shape === 'strip' ? 1.5 : 2.5, rows: 2 };
    const { cols, rows } = GRID_TEMPLATE.preferred(block, shape);
    const width = widths[shape];
    return {
      cols: block.type === 'text' ? Math.min(shape === 'strip' ? 2 : 5, width) : cols < 6 ? cols : width,
      rows,
    };
  },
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
const stripWithColumn = () => strip(0, 'main', 3, rows(1.6, 'hero', 0, 'side'));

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
    TWO,
  ),
  template(
    'change',
    'Évolution',
    'change',
    [6, 8, 10],
    {
      tall: () => under(2, rows(0, 'main', 3, figures(4))),
      square: () => under(2, rows(0, 'main', 3, figures(4))),
      wide: (isEmpty, count) => underLow(count, column(4, 2, false, isEmpty('side'))),
      strip: stripWithColumn,
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'over-time'),
      maybe('side', 'figure'),
      maybe('side', 'takeaways'),
    ],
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
      strip: () => strip(0, 'main', 2, 'hero', 3, 'side'),
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'against', 2),
      maybe('side', 'map', 'where'),
      maybe('side', 'takeaways'),
    ],
  ),
  template(
    'portrait',
    'Portrait',
    'portrait',
    [8, 10, 12],
    {
      tall: (isEmpty, count) =>
        under(2, rows(isEmpty('hero') ? 3 : count > 16 ? 7 : 6, figures(6), 0, 'main')),
      square: (isEmpty) => under(2, rows(isEmpty('hero') ? 3 : 5, figures(6), 0, 'main')),
      wide: () =>
        rows(
          ...[0, cols(4, rows(3, 'banner', 0, 'hero'), 0, rows(3, 'side', 0, 'main'))],
          ...[1, 'footer' as const],
        ),
      strip: () => strip(3, 'hero', 3, 'side', 0, 'main'),
    },
    [
      maybe('hero', 'image'),
      maybe('hero', 'map', 'where'),
      want('side', 'figure', null, 6),
      maybe('main', 'chart', 'who-leads', 2),
      maybe('main', 'takeaways'),
    ],
    { ...TWO, square: 4, strip: 1.5 },
  ),
  template(
    'figure',
    'Chiffre unique',
    'figure',
    [4, 5, 6],
    {
      tall: (_, count) => under(2, rows(count > 16 ? 12 : 9, 'hero', 0, cols(0, 'main', 4, 'side'))),
      square: () => under(2, rows(5, 'hero', 0, cols(0, 'main', 4, 'side'))),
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
      tall: (isEmpty, count) =>
        // Few bars would not fill a column of a very high page.
        under(2, count > 16 ? rows(3, 'hero', 0, 'main', 7, 'side') : column(5, 3, true, isEmpty('side'))),
      square: (isEmpty) => under(2, column(5, 3, true, isEmpty('side'))),
      wide: (isEmpty, count) => underLow(count, column(4, 2, true, isEmpty('side'))),
      strip: () => strip(0, 'main', 2, 'hero', 3, 'side'),
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'who-leads'),
      maybe('side', 'map', 'where'),
      maybe('side', 'takeaways'),
      maybe('footer', 'note'),
    ],
  ),
  template(
    'map',
    'Carte d’abord',
    'place',
    [5, 6, 8],
    {
      tall: (_, count) =>
        // A map has the height of its width: on a very high page, the rest is under it, over the whole width.
        under(2, count > 16 ? rows(0, 'main', 3, 'hero', 4, 'side') : rows(0, 'main', 3, figures(4))),
      square: () => under(2, rows(0, 'main', 3, figures(4))),
      wide: (_, count) =>
        rows(0, cols(4, rows(count > 8 ? 3 : 2, 'banner', 2, 'hero', 0, 'side'), 0, 'main'), 1, 'footer'),
      strip: stripWithColumn,
    },
    [
      want('main', 'map', 'where'),
      want('hero', 'figure'),
      maybe('side', 'figure'),
      maybe('side', 'takeaways'),
    ],
  ),
  template(
    'report',
    'Dossier',
    'reference',
    [8, 10, 14],
    {
      tall: () => under(2, rows(2, 'hero', 0, cols(0, 'main', 4, 'side'))),
      square: () => under(2, cols(0, 'main', 4, rows(3.5, 'hero', 0, 'side'))),
      wide: (_, count) => underLow(count, cols(3, 'hero', 0, 'main', 3, 'side')),
      strip: () => strip(2, 'hero', 0, 'main', 2, 'side'),
    },
    [
      want('hero', 'takeaways'),
      want('main', 'chart', 'what-share'),
      maybe('main', 'chart', 'over-time'),
      maybe('main', 'chart', 'who-leads'),
      maybe('main', 'table', 'who-leads'),
      maybe('side', 'figure', null, 3),
      maybe('footer', 'note'),
    ],
    { tall: 4, square: 4, wide: 3, strip: 2.5 },
  ),
];

/**
 * For a map of the Portal, which needs 60 mm each way with its legend: those whose first version gives it less. The
 * others already hold one. No words beside it: long ones would take its height.
 */
export const MAP_TEMPLATES: readonly Template[] = [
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
      want('main', 'map', 'where'),
      want('main', 'chart', 'what-share'),
    ],
    TWO,
    2,
  ),
  template(
    'comparison',
    'Comparaison',
    'comparison',
    [6, 8, 10],
    {
      tall: (isEmpty) => under(2, column(6, 3, false, isEmpty('side'))),
      square: (isEmpty) => under(2, column(5, 3, false, isEmpty('side'))),
      wide: (isEmpty, count) => underLow(count, column(5, 2, false, isEmpty('side'))),
      strip: () => strip(0, 'main', 2, 'hero', 3, 'side'),
    },
    [want('hero', 'figure'), want('main', 'chart', 'against', 2), want('side', 'map', 'where')],
    ONE,
    2,
  ),
  template(
    'ranking',
    'Classement',
    'ranking',
    [5, 6, 8],
    {
      tall: (isEmpty, count) =>
        under(2, count > 16 ? rows(3, 'hero', 0, 'main', 7, 'side') : column(6, 3, true, isEmpty('side'))),
      square: (isEmpty) => under(2, column(5, 3, true, isEmpty('side'))),
      wide: (isEmpty, count) => underLow(count, column(5, 2, true, isEmpty('side'))),
      strip: () => strip(0, 'main', 2, 'hero', 3, 'side'),
    },
    [
      want('hero', 'figure'),
      want('main', 'chart', 'who-leads'),
      want('side', 'map', 'where'),
      maybe('main', 'takeaways'),
      maybe('footer', 'note'),
    ],
    ONE,
    2,
  ),
];
const REPORT_PAGES: Want[][] = [
  [
    ...[title, subtitle, maybe('banner', 'standfirst'), want('hero', 'figure', null, 3)],
    ...[maybe('main', 'chart', 'over-time'), want('side', 'takeaways'), want('side', 'summary')],
  ],
  [
    ...[title, subtitle, want('main', 'chart', 'who-leads'), maybe('main', 'map', 'where')],
    ...[maybe('main', 'chart', 'what-share'), maybe('main', 'chart', 'against')],
  ],
  [
    ...[title, subtitle, want('main', 'table', 'who-leads')],
    ...[maybe('main', 'table', 'what-share'), want('side', 'method'), sources],
  ],
];
const reportBody = (isEmpty: (slot: SlotId) => boolean): Body =>
  // Without a chart, the figures have the height of the page.
  isEmpty('main') ? rows(0, 'hero', 3, 'side') : rows(3, 'hero', 0, 'main', 3, 'side');
const dossier = template(
  'dossier',
  'Dossier de plusieurs pages',
  'reference',
  [5, 6, 8],
  {
    tall: (isEmpty) => under(isEmpty('hero') ? 2 : 3, reportBody(isEmpty)),
    square: (isEmpty) => under(2, reportBody(isEmpty)),
    wide: () => under(2, cols(0, rows(2, 'hero', 0, 'main'), 3, 'side')),
    strip: stripWithColumn,
  },
  [],
  TWO,
);
/** Three pages: what matters, the detail, then the values and the method. An empty slot leaves its place, so one cut does for all. */
export const DOSSIER_TEMPLATE: Template = {
  ...dossier,
  // Two short tables are one above the other: beside each other, they would leave half of a page empty.
  preferred: (block, shape) =>
    block.type === 'table' && shape === 'tall' ? { cols: 12, rows: 4 } : dossier.preferred(block, shape),
  wants: REPORT_PAGES.flat(),
  pages: REPORT_PAGES,
  formats: ['a4-portrait', 'a4-landscape'],
};
const evenGrid = template(
  'grid',
  'Grille équilibrée',
  'overview',
  [Infinity, Infinity, Infinity],
  {
    // Side by side over the main slot, which keeps the whole width.
    tall: () => under(2, rows(3, figures(7), 0, 'main')),
    square: () => under(2, rows(3, figures(7), 0, 'main')),
    // A low page has no height to give: the figures are under the title, beside the rest.
    wide: (isEmpty, count) => {
      const body = rows(0, 'main', 2, 'side');
      if (isEmpty('hero')) return underLow(count, body);
      return rows(0, cols(4, rows(count > 8 ? 3 : 2, 'banner', 0, 'hero'), 0, body), 1, 'footer');
    },
    strip: () => strip(4, rows(2.4, 'hero', 0, 'side'), 0, 'main'),
  },
  [],
  TWO,
);
/** The grid of the new pages. Those of `grid@1` keep it, and nothing moves on them. */
export const EVEN_GRID: Template = {
  ...evenGrid,
  ref: 'grid@2',
  // It expects nothing: a block goes to the slot of its type.
  wants: [],
  preferred: (block, shape) =>
    // On a high page, a map leads the rest over the whole width.
    block.type === 'map' && shape === 'tall' ? { cols: 12, rows: 6 } : evenGrid.preferred(block, shape),
  least: (block, shape) => {
    const isStrip = shape === 'strip';
    if (block.type === 'kpi') return { cols: isStrip ? 1 : 2, rows: shape === 'wide' ? 1.6 : 1 };
    const { cols } = evenGrid.preferred(block, shape);
    return isStrip && block.type !== 'text' ? { cols, rows: 2 } : { cols: Math.ceil(cols / 2), rows: 1 };
  },
};

// Large enough beside a figure that takes half of the page.
const LARGER = 1.5;
/** The size of a text, which this template may write larger. */
export function bodyOf(definition: Definition, id: string, { body }: Grid): number {
  const { template, parameters, pages } = definition;
  const block = pages.flatMap(({ blocks }) => blocks).find((one) => one.id === id);
  const placement = block?.placement;
  const density = placement?.mode === 'free' && template.density === 'auto' ? placement.density : null;
  const own = density ? gridOf(parameters.format, density).body : body;
  return template.ref === 'figure@1' && block?.type === 'text' && placement?.slot === 'main'
    ? LARGER * own
    : own;
}

/** How a text is written: here, the title of the key points is that of a block, as beside them. */
export const roleOf = (definition: Definition, role: TextRole): TextRole =>
  role === 'takeaways' && templateIn(definition).even ? 'body' : role;

export const templateOf = (ref: string): Template | null =>
  [...TEMPLATES, ...MAP_TEMPLATES, DOSSIER_TEMPLATE, EVEN_GRID, GRID_TEMPLATE].find(
    (one) => one.ref === ref,
  ) ?? null;
/** One that is gone is shown in the grid. The definition keeps its name. */
export const templateIn = ({ template: { ref } }: Definition): Template => templateOf(ref) ?? GRID_TEMPLATE;

/** Those to choose from, one for each angle and that of several pages: the one that the page has, or the one made for what it shows. */
export function templatesFor(definition: Definition): Template[] {
  // The pages have one template for all of them.
  const hasMap = definition.pages.some(({ blocks }) => blocks.some(({ type }) => type === 'map'));
  const { ref } = definition.template;
  const single = TEMPLATES.map((first) => {
    const next = MAP_TEMPLATES.find(({ angle }) => angle === first.angle);
    return next && (next.ref === ref || (hasMap && first.ref !== ref)) ? next : first;
  });
  const isOffered =
    DOSSIER_TEMPLATE.ref === ref || DOSSIER_TEMPLATE.formats?.includes(definition.parameters.format);
  return isOffered ? [...single, DOSSIER_TEMPLATE] : single;
}

/** What a template calls it. */
function kindOf(block: Block, { wants }: Template): Want['block'] | null {
  switch (block.type) {
    case 'kpi':
      return 'figure';
    case 'chart':
      return block.kind.endsWith('-map') ? 'map' : 'chart';
    case 'text':
      return ['title', 'subtitle', 'note', 'sources'].includes(block.role) ||
        wants.some(({ block: kind }) => kind === block.role)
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
export function slotFor(template: Template, block: Block, there: readonly Block[]): SlotId {
  const kind = kindOf(block, template);
  const fits = template.wants.filter((one) => one.block === kind);
  const taken = (slot: SlotId) =>
    there.filter(
      ({ placement }, i) =>
        placement.mode === 'grid' && placement.slot === slot && kindOf(there[i] as Block, template) === kind,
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
  for (const page of draft.pages) rearrange(page, template);
}
function rearrange(page: Page, template: Template): void {
  const all = slotIdSchema.options.flatMap((slot) => blocksOfSlot(page, slot));
  const there: Block[] = [];
  for (const block of all) {
    // The grid expects nothing.
    if (template.wants.length > 0) block.placement.slot = slotFor(template, block, there);
    block.placement.span = null;
    there.push(block);
  }
  const rankOf = (block: Block) => {
    const rank = template.wants.findIndex((one) => one.block === kindOf(block, template));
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
