import type { ComputedDocument } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { expect, test } from './fixtures.ts';

// As the renderer does.
const draw = async (page: Page, document: ComputedDocument) => {
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(async (document) => {
    window.mapstudioRender?.(document);
    await window.mapstudioReady;
  }, document);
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
