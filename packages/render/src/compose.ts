import type { ComposeRequest, ComposeResponse } from '@mapstudio/core';
import type { Page } from 'playwright';
import type { Browsers } from './browsers.ts';
import { formatOf } from './export-pdf.ts';

// As `mapstudioRender`: it exists as soon as the page can draw.
declare global {
  interface Window {
    mapstudioCompose?: (request: ComposeRequest) => Promise<Omit<ComposeResponse, 'thumbnail'>>;
  }
}

const TIMEOUT_MS = 20_000;
const THUMBNAIL_WIDTH = 480;

/** The page composed by the code of the editor, then drawn once for its thumbnail. */
export async function composeIn(page: Page, request: string): Promise<ComposeResponse> {
  await page.waitForFunction(() => window.mapstudioCompose !== undefined);
  // Texts both ways: Playwright makes several objects of each number that it carries.
  const answer = await page.evaluate(async (request) => {
    const composed = await window.mapstudioCompose?.(JSON.parse(request));
    if (!composed) throw new Error('Nothing composed');
    window.mapstudioRender?.(composed.document);
    await window.mapstudioReady;
    window.document.documentElement.style.background = composed.document.theme.colors.background;
    // Such a font is replaced without a word, and the lines would be those of another one.
    if ([...window.document.fonts].some(({ status }) => status === 'error'))
      throw new Error('A font is missing');
    return JSON.stringify(composed);
  }, request);
  const composed: Omit<ComposeResponse, 'thumbnail'> = JSON.parse(answer);
  // In pixels of CSS.
  const [width, height] = [formatOf(composed.document).width, formatOf(composed.document).height].map(
    (size) => (size * 96) / 25.4,
  ) as [number, number];
  const session = await page.context().newCDPSession(page);
  // Playwright takes no picture at another scale than that of its context.
  const { data } = await session.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: THUMBNAIL_WIDTH / width },
  });
  return { ...composed, thumbnail: data };
}

/** In the same places as the exports. `request`: a `ComposeRequest`, in JSON. */
export const composePage = (
  browsers: Browsers,
  request: string,
  signal?: AbortSignal,
): Promise<ComposeResponse> =>
  browsers.make(({ open }) => open((page) => composeIn(page, request)), { timeoutMs: TIMEOUT_MS, signal });
