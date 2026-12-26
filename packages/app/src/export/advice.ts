import type { ChartProblem } from '@mapstudio/core';
import type { BlockProblem } from '../page/compose.ts';
import { exportTexts } from '../texts/export.ts';
import { texts } from '../texts.ts';

const say = exportTexts;
// For the causes that another reading does not solve.
const ADVICE: Partial<Record<string, string>> = {
  [texts.data.unknownIndicator]: say.problems.unknownIndicator,
  [texts.data.errors.token]: say.problems.token,
  [texts.data.errors.denied]: say.problems.denied,
  [texts.data.refusals['unknown-entity']]: say.problems.unknownEntity,
};

/** What is wrong, and what to do about it. Said after the name of the block, or alone when it is of the page. */
export function adviceOf({ kind, detail, isLasting }: BlockProblem): string {
  switch (kind) {
    case 'too-long':
      return say.problems.tooLong;
    case 'unplaced':
      return say.problems.unplaced;
    case 'missing-glyph':
      return say.problems.missingGlyph(texts.editor.missingGlyphs(detail));
    case 'chart':
      if (detail === 'not-loaded') return say.problems.notLoaded;
      return detail === 'no-comparison'
        ? say.problems.noComparison
        : say.problems.chart(texts.blocks.problems[detail as ChartProblem]);
    case 'annotation':
    case 'map-source':
    case 'map-fields':
    case 'map-legend':
    case 'map-print':
    case 'map-image':
      return detail;
    case 'loading':
      return say.problems.loading;
    case 'error':
      return say.problems.error(detail, ADVICE[detail] ?? (isLasting && say.problems.lasting));
    case 'partial':
      return say.problems.partial(detail, isLasting);
    case 'missing-source':
      return say.problems.missingSource(detail);
    case 'missing-map':
      return say.problems.missingMap;
    case 'heavy-map':
      return say.problems.heavyMap;
    case 'remote-picture':
      return say.problems.remotePicture;
    case 'map-overlap':
      return detail || say.problems.mapOverlap;
    case 'no-data':
      return say.problems.noData;
    case 'no-bleed':
      return say.problems.noBleed;
    case 'missing-alt':
      return say.problems.missingAlt;
    case 'nothing-to-read':
      return say.problems.nothingToRead;
    case 'no-title':
      return say.problems.noTitle;
    case 'empty-drawing':
      return say.problems.emptyDrawing;
    case 'off-sheet':
      return detail === 'text' ? say.problems.textOffSheet : say.problems.offSheet;
    case 'title-order':
      return say.problems.titleOrder;
    case 'blank-title':
      return say.problems.blankTitle;
  }
}
