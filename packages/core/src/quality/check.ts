import type { PageLayout, Template } from '../layout/index.ts';
import type { ComputedDocument, DataResult, Definition } from '../schema/index.ts';
import { RULES } from './rules.ts';
import { sceneOf } from './scene.ts';

export type RuleId =
  | 'contrast'
  | 'small-text'
  | 'text-outside'
  | 'overlap'
  | 'too-many-colors'
  | 'crowded'
  | 'low-resolution'
  | 'off-palette'
  | 'masked'
  | 'too-close'
  | 'safe-zone'
  | 'two-heroes'
  | 'missing-alt'
  | 'units'
  | 'long-table'
  | 'provisional';
export type Finding = {
  rule: RuleId;
  level: 'blocking' | 'warning' | 'info';
  // Null: the whole page.
  block: string | null;
  // The other blocks concerned.
  others: readonly string[];
  // The values that the sentence of the application needs. Lengths in millimetres, sizes of text in points.
  detail: Readonly<Record<string, string | number>>;
};
export type CheckInput = {
  definition: Definition;
  document: ComputedDocument;
  // The rank of the page to check, which `layout` is of. Without it, the first one.
  page?: number;
  layout: PageLayout;
  // The one that laid the page out.
  template: Template;
  // What the page shows, by block. The drawing of a block without any, which loads or failed, is not judged.
  results: ReadonlyMap<string, DataResult>;
  // Pixels of the whole image, by asset.
  images: ReadonlyMap<string, { width: number; height: number }>;
};

export const LEVELS: readonly Finding['level'][] = ['blocking', 'warning', 'info'];

/** What stops the export first, then in reading order; what concerns the whole page comes last in its level. */
export function checkPage(input: CheckInput): Finding[] {
  const scene = sceneOf(input);
  const place = (block: string | null) => (block === null ? Infinity : (scene.ranks.get(block) ?? Infinity));
  return RULES.flatMap((rule) => rule(scene)).sort(
    (a, b) =>
      LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
      // Not a subtraction: infinity minus itself is not a number.
      Number(place(a.block) > place(b.block)) - Number(place(a.block) < place(b.block)),
  );
}
