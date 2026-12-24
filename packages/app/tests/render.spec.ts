import type { ComputedBlock, ComputedDocument } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { expect, test } from './fixtures.ts';

// As the renderer does.
const draw = async (page: Page, document: ComputedDocument, layer?: 'below' | 'above') => {
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(
    async ({ document, layer }) => {
      window.mapstudioRender?.(document, layer);
      await window.mapstudioReady;
    },
    { document, layer },
  );
};
const said = (text: string) => textOf(paragraphOf({ lines: [lineOf({ runs: [{ text }] })] }));

test.beforeEach(({ page }) => page.goto('/render'));

test('draws the page at its real size, from the corner, with its fonts', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Été'))]));
  const drawn = await page.evaluate(() => {
    const box = (selector: string) => {
      const { x, y, width, height } = (document.querySelector(selector) as Element).getBoundingClientRect();
      return [x, y, width, height].map((px) => Math.round(((px * 25.4) / 96) * 100) / 100);
    };
    return {
      page: box('main > div'),
      block: box('[data-block]'),
      fonts: [...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family),
      waiting: [...document.fonts].filter(({ status }) => status === 'loading').length,
      height: (document.documentElement.scrollHeight * 25.4) / 96,
    };
  });
  expect(drawn).toMatchObject({ page: [0, 0, 210, 297], block: [10, 20, 100, 50], waiting: 0 });
  expect(drawn.fonts.join()).toContain('Source Sans 3');
  // One sheet.
  expect(drawn.height).toBeLessThan(297.5);
  // Once: the copy for assistive technologies would be in the PDF too.
  await expect(page.locator('body')).toHaveText('Été');
});
test('leaves the sheet to the renderer, which may want it transparent', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Été'))]));
  const painted = await page.evaluate(() =>
    [document.documentElement, document.body, ...document.querySelectorAll('body *')]
      .map((element) => getComputedStyle(element).backgroundColor)
      .filter((color) => color !== 'rgba(0, 0, 0, 0)'),
  );
  expect(painted).toEqual([]);
});
test('draws one layer at a time, each block in one of them, and paints nothing else above', async ({
  page,
}) => {
  const map = (id: string, pdf: string | null, x: number): ComputedBlock =>
    blockOf(
      { kind: 'map', files: { pdf, svg: null }, background: '#dfe7ec' },
      { id, rect: { x, y: 20, width: 60, height: 50 } },
    );
  const text = (id: string, x: number) =>
    blockOf(said(id), { id, rect: { x, y: 25, width: 20, height: 10 } });
  const files = [{ id: 'file', type: 'application/pdf' as const, base64: 'AAAA' }];
  // The second map has no file: an ordinary block.
  const blocks = [map('m1', 'file', 10), text('over', 20), map('m2', null, 100), text('beside', 110)];
  const shown = async (layer?: 'below' | 'above') => {
    await draw(page, documentOf(blocks, { files }), layer);
    return page.evaluate(() => ({
      blocks: [...document.querySelectorAll<HTMLElement>('[data-block]')].map(({ dataset }) => dataset.block),
      painted: [document.documentElement, document.body, ...document.querySelectorAll('body *')].filter(
        (element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
      ).length,
    }));
  };
  expect(await shown('below')).toEqual({ blocks: ['m1', 'm2', 'beside'], painted: 2 });
  expect(await shown('above')).toEqual({ blocks: ['over'], painted: 0 });
  expect(await shown()).toEqual({ blocks: ['m1', 'over', 'm2', 'beside'], painted: 2 });
});
test('draws no layer of a page with a block between two maps, which would lose it without a word', async ({
  page,
}) => {
  const map = (id: string, x: number): ComputedBlock =>
    blockOf(
      { kind: 'map', files: { pdf: id, svg: null }, background: '#dfe7ec' },
      { id, rect: { x, y: 20, width: 60, height: 50 } },
    );
  const between = blockOf(said('Titre'), { id: 'between', rect: { x: 50, y: 25, width: 60, height: 10 } });
  const files = ['m1', 'm2'].map((id) => ({ id, type: 'application/pdf' as const, base64: 'AAAA' }));
  const document = documentOf([map('m1', 10), between, map('m2', 90)], { files });
  for (const layer of ['below', 'above'] as const)
    await expect(draw(page, document, layer)).rejects.toThrow('Between two maps: between');
  await draw(page, document);
  await expect(page.locator('[data-block]')).toHaveCount(3);
});
test('draws another document in place of the first one', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Avant'))]));
  await draw(page, documentOf([blockOf(said('Après'))]));
  await expect(page.locator('body')).toHaveText('Après');
});
test('says that it cannot draw, then draws the next document', async ({ page }) => {
  const document = documentOf([blockOf(said('Après'))]);
  const broken = { ...document, pages: [{ format: 'unknown', blocks: [] }] } as unknown as ComputedDocument;
  await expect(draw(page, broken)).rejects.toThrow('width');
  await draw(page, document);
  await expect(page.locator('body')).toHaveText('Après');
});
