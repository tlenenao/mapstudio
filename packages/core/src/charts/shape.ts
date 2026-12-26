import type { ChartKind, ChartOptions, DataResult, SvgNode, TypedTable } from '../schema/index.ts';
import type { Pen } from './draw.ts';

export type Question =
  'how-much' | 'over-time' | 'who-leads' | 'what-share' | 'how-spread' | 'related' | 'where' | 'against';

// Without a capital: the application also says them in the middle of a sentence. Here, where nothing else would be
// loaded with them.
export const PROBLEMS = {
  'needs-series': 'il faut un second regroupement',
  'needs-two-measures': 'il faut un second indicateur',
  'needs-three-measures': 'il faut un deuxième et un troisième indicateur',
  'needs-reference': 'il faut une valeur de référence',
  'needs-target': 'il faut un objectif',
  'needs-spread': 'il faut la dispersion des valeurs',
  'needs-zones': 'il faut le contour des zones',
  'codes-differ': 'aucune donnée n’a le code d’une zone de la carte',
  'needs-entity': 'il faut choisir l’entité à montrer',
  'too-many-points': 'trop de valeurs pour cette forme de graphique',
  'too-many-groups': 'trop de groupes pour cette forme de graphique',
  'too-large': 'valeur trop grande pour être dessinée',
  'too-many-zones': 'il faut un découpage en zones moins nombreuses',
  'too-many-maps': 'il faut moins de petites cartes, ou des zones moins nombreuses',
  'unread-slices': 'un nom de groupe n’est pas une tranche lisible, comme « 5–9 ans »',
  'mixed-slices': 'les tranches n’ont pas toutes la même unité',
  'not-two-periods': 'il faut deux périodes',
  'not-enough-points': 'pas assez de valeurs pour cette forme de graphique',
  'axis-too-short': 'les bornes choisies pour l’axe laissent moins de deux valeurs',
  'not-a-share': 'ces valeurs ne sont pas les parts d’un tout',
  'masked-values': 'des valeurs protégées empêchent ce graphique',
  'annotation-hidden': 'un repère ne peut pas être affiché',
  'values-outside': 'des valeurs sont hors de l’axe',
  'axis-ignored': 'cette forme ne suit pas les réglages choisis pour l’axe',
  // Its file did not come: another try may bring it.
  'not-loaded': 'ce graphique n’a pas pu être chargé',
  // Not delivered yet.
  unavailable: 'ce graphique n’est pas encore disponible',
};
export type ChartProblem =
  | 'no-data'
  | 'all-masked'
  | 'too-many-slices'
  | 'no-comparison'
  | 'not-additive'
  | 'negative-values'
  | 'not-ordered'
  | keyof typeof PROBLEMS;

// Drawn in a square of `size`.
export type Icon = { id: string; size: number; nodes: readonly SvgNode[] };
export type ZoneShapes = {
  zoning: string;
  zones: readonly {
    code: string;
    name: string;
    rings: readonly (readonly [number, number])[][];
  }[];
};
export type ChartInput = {
  result: DataResult;
  // Of the other indicators asked, in their order.
  others: readonly DataResult[];
  reference: DataResult | null;
  shapes: ZoneShapes | null;
  icon: Icon | null;
  options: ChartOptions;
  // What a table shows instead of `result`: the cells typed on the page.
  typed?: TypedCells;
};
/** `shown`: the ranks of the columns, in their order. */
export type TypedCells = Pick<TypedTable, 'columns' | 'rows'> & { shown: readonly number[] };

export type Box = { x: number; y: number; width: number; height: number };
export type Drawn = {
  nodes: SvgNode[];
  // Where the marks are: for the annotations.
  plot?: Box;
  anchors?: ReadonlyMap<string, { x: number; y: number }>;
  // Place on the axis of the values, and the direction of that axis.
  valueAt?: (value: number) => number;
  along?: 'x' | 'y';
  // For the forms whose marks are areas: the key of the one drawn there.
  keyAt?: (point: { x: number; y: number }) => string | null;
};
export type Shape = {
  // For the text alternative: « Graphique en barres ».
  name: string;
  question: Question;
  // Of this form only: the lack of data and what is protected are checked before. Never one of `isAdvice`.
  problems(input: ChartInput): ChartProblem[];
  // From 0, not advised, to 1, the best.
  score(input: ChartInput): number;
  // Null: the frame is too small at this size.
  draw(input: ChartInput): (pen: Pen) => Drawn | null;
  // Of the codes that differ: what follows the sentence, or nothing. Never a protected group.
  example?(input: ChartInput): string;
  // How many of its values are out of the axis that the author chose.
  outside?(input: ChartInput): number;
  // What its marks say, in sentences, when the highest and the lowest do not tell it. Never a protected value.
  describe?(input: ChartInput): string;
};
export type Family = Partial<Record<ChartKind, Shape>>;
