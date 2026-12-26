import type { Definition, PageLayout } from '@mapstudio/core';
import { expect, it } from 'vitest';
import type { Composition } from '../page/compose.ts';
import { definitionOf, textBlock } from './testing.ts';
import { warningsOf } from './warnings.ts';

it('the warnings of the page shown come first, and the others say their page', () => {
  const definition: Definition = {
    ...definitionOf(),
    pages: [
      { id: 'p1', grid: null, blocks: [textBlock('a', 'main', 0)] },
      { id: 'p2', grid: null, blocks: [textBlock('b', 'main', 0)] },
    ],
  };
  const layout = (overflowing: string[]) =>
    ({ rects: {}, spans: {}, unplaced: [], overflowing, crowded: false }) as Partial<PageLayout>;
  const composition = {
    ...{ definition, layouts: [layout(['a']), layout(['b'])] },
    problems: [{ block: 'b', kind: 'missing-alt', detail: '', page: 2 }],
  } as unknown as Composition;
  const [alt, long, other] = warningsOf(composition, 1, []);
  expect(alt).toContain('Texte b');
  expect(long).toContain('Texte b');
  expect(other).toMatch(/^Page 1\. .*Texte a/);
  expect(warningsOf(composition, 0, [])[0]).toMatch(/^Bloc Texte a/);
});
