import type { ComputedBlock, ComputedDocument } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { exportPdf } from '../../render/src/export-pdf.ts';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { mapSvg } from '../../render/src/testing/map-svg.ts';
import { expect, test } from './fixtures.ts';

// What Chromium really prints, whose tags are then read: the unit tests of the renderer only imitate it.
const signal = new AbortController().signal;
const accessible = (page: Page, document: ComputedDocument) =>
  exportPdf({ signal, open: (use) => use(page) }, document, 'accessible');

const title = blockOf(textOf(paragraphOf({ tag: 'h1' })), { id: 'title' });
const written = (tag: ReturnType<typeof paragraphOf>['tag'], ...lines: string[][]) =>
  blockOf(
    textOf(
      paragraphOf({
        ...{ tag, height: 5 * lines.length },
        lines: lines.map((runs, i) =>
          // Neighbours with the same marks would be one run.
          lineOf({ runs: runs.map((text, j) => ({ text, bold: j % 2 === 1 })), baseline: 4 + 5 * i }),
        ),
      }),
    ),
    { id: 'text', rect: { x: 10, y: 100, width: 100, height: 50 } },
  );
const FRAME = { width: 90, height: 60 };
const map = (svg: string, alt: string | null = 'Ateliers ouverts') => {
  const content: ComputedBlock['content'] = {
    ...{ kind: 'map', files: { pdf: null, svg: 'drawing' }, background: '#dfe7ec' },
  };
  const file = { id: 'drawing', type: 'image/svg+xml' as const, base64: Buffer.from(svg).toString('base64') };
  return documentOf([title, blockOf(content, { id: '4f', alt, rect: { x: 20, y: 30, ...FRAME } })], {
    files: [file],
  });
};

test.beforeEach(({ page }) => page.goto('/render'));

test('a map is a described figure, and its file does nothing', async ({ page }) => {
  // The guard of the tests refuses the other requests. The file itself is an address of the page.
  await expect(accessible(page, map(mapSvg(FRAME)))).resolves.toBeDefined();
  await expect(page.getByRole('img', { name: 'Ateliers ouverts' })).toBeVisible();
  const seen = await page.evaluate(() => ({
    ran: 'ran' in window,
    // Nothing of the map is in the page.
    inside: document.querySelectorAll('script:not([src]), iframe, a, [data-block] style').length,
  }));
  expect(seen).toEqual({ ran: false, inside: 0 });
});
test('a map that only decorates has no figure', async ({ page }) => {
  await expect(accessible(page, map(mapSvg(FRAME), null))).resolves.toBeDefined();
});
test('two pages in a row do not mix their maps', async ({ page }) => {
  await accessible(page, map(mapSvg(FRAME)));
  await expect(accessible(page, map('nothing'))).rejects.toMatchObject({ statusCode: 422, block: '4f' });
  await expect(accessible(page, map(mapSvg(FRAME)))).resolves.toBeDefined();
});
for (const [label, svg] of [
  ['is not a drawing', '%PDF-1.7'],
  ['is cut', mapSvg(FRAME).slice(0, -20)],
  ['holds an unknown character', mapSvg(FRAME).replace('</g>', '&nothing;</g>')],
  ['is of another kind', '<html xmlns="http://www.w3.org/1999/xhtml"/>'],
] as const)
  test(`a map whose file ${label} stops the export, with its block`, async ({ page }) => {
    await expect(accessible(page, map(svg))).rejects.toMatchObject({ statusCode: 422, block: '4f' });
  });

for (const [label, tag, lines] of [
  ['line breaks', 'p', [['Un', '\n'], ['\n'], ['Deux\n'], ['Trois']]],
  ['a title with a line break', 'h2', [['Un', '\n'], ['Deux']]],
  ['words cut at the end of a line', 'p', [['Une au', '-'], ['tre ligne']]],
  ['runs made of spaces', 'p', [['Un', ' ', 'deux', '\u00a0', 'trois', '\u202f', 'quatre']]],
  ['lines made of spaces', 'p', [['Un'], [' '], ['\u00a0'], ['Deux']]],
  ['only spaces', 'p', [[' ', '\u00a0']]],
  ['only narrow spaces', 'p', [['\u202f\u2009']]],
  ['a list', 'li', [['•'], ['Un', ' point'], ['long']]],
  ['ligatures and accents', 'p', [['fin e\u0301te\u0301', ' œuvre', ' 45 000 €', ' −½']]],
  ['many runs', 'p', [0, 1, 2, 3].map(() => Array.from({ length: 20 }, (_, i) => `${i} `))],
  ['a soft hyphen and a joiner', 'p', [['aug\u00admentation', '\u2060ici']]],
] as const)
  test(`a correct text is never refused: ${label}`, async ({ page }) => {
    const text = written(tag, ...lines.map((runs) => [...runs]));
    await expect(accessible(page, documentOf([title, text]))).resolves.toBeDefined();
  });
test('a text that loses a line is refused', async ({ page }) => {
  // The end of the block hides what goes beyond.
  const { rect, ...text } = written('p', ['Une'], ['deux'], ['trois']);
  const document = documentOf([title, { ...text, rect: { ...rect, y: 287, height: 10 } }]);
  await expect(accessible(page, document)).rejects.toThrow('pieces');
});
