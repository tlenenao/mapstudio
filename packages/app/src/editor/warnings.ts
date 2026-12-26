import { type ChartProblem, type PageLayout, pageOf } from '@mapstudio/core';
import { isUncited } from '../blocks/SidePanel.tsx';
import type { Composition } from '../page/compose.ts';
import { texts } from '../texts.ts';
import { blockOf, nameOf } from './announce.ts';
import { reducedOf } from './placement.ts';

const MAX_WARNINGS = 3;

// The problems, then what the author asked for and the layout could not give.
export function warningsOf(composition: Composition, page: number, ofMaps: string[]): string[] {
  const { definition, layouts, problems } = composition;
  const { reduced, unplaced, tooLong, crowded, others, problem, missingGlyphs, missingAlt, missingSources } =
    texts.editor;
  const ofPage = (rank: number, layout: PageLayout): string[] => {
    const own = problems.filter((problem) => (problem.page ?? 1) === rank + 1);
    return [
      ...own.flatMap(({ block: id, kind, detail }) => {
        const block = blockOf(definition, id);
        const say = (text: string) => (block ? [problem(nameOf(block), text)] : []);
        switch (kind) {
          case 'error':
          case 'partial':
          case 'annotation':
          case 'map-legend':
            return say(detail);
          case 'no-data':
            return say(`${texts.blocks.problems['no-data']}.`);
          case 'chart':
            return say(`${texts.blocks.problems[detail as ChartProblem]}.`);
          case 'missing-glyph':
            return say(missingGlyphs(detail));
          case 'missing-alt':
            return say(missingAlt);
          default:
            return [];
        }
      }),
      ...(rank === page ? ofMaps : []),
      ...(own.some(isUncited) ? [missingSources] : []),
      ...layout.unplaced.flatMap((id) => {
        const block = blockOf(definition, id);
        return block?.placement.mode === 'grid' ? [unplaced(nameOf(block), block.placement.slot)] : [];
      }),
      ...layout.overflowing.flatMap((id) => {
        const block = blockOf(definition, id);
        return block ? [tooLong(nameOf(block))] : [];
      }),
      ...reducedOf(pageOf(definition, rank), layout).flatMap(({ id, wanted, obtained }) => {
        const block = blockOf(definition, id);
        return block ? [reduced(nameOf(block), wanted, obtained)] : [];
      }),
      ...(layout.crowded ? [crowded] : []),
    ];
  };
  // The page shown first: the others are not under the eyes.
  const all = [
    ...layouts.flatMap((layout, i) => (i === page ? ofPage(i, layout) : [])),
    ...layouts.flatMap((layout, i) =>
      i === page ? [] : ofPage(i, layout).map((warning) => texts.export.onPage(i + 1, warning)),
    ),
  ];
  const left = all.length - MAX_WARNINGS;
  return left > 0 ? [...all.slice(0, MAX_WARNINGS), others(left)] : all;
}
