import type { ComposeRequest } from '@mapstudio/core';
import type { Page } from 'playwright';
import { afterEach, expect, test, vi } from 'vitest';
import type { Browsers } from './browsers.ts';
import { composePage } from './compose.ts';
import { documentOf } from './testing/documents.ts';

afterEach(() => void vi.unstubAllGlobals());

const asked = { timeZone: 'UTC' } as ComposeRequest;
const request = JSON.stringify(asked);
const document = documentOf();

// Stands for Chromium and for the page of the application, as in `export-pdf.test.ts`.
function setUp({ fonts = ['loaded'], ready = async (): Promise<void> => {} } = {}) {
  const style = { background: '' };
  const seen: unknown[] = [];
  const window: Record<string, unknown> = {
    document: { documentElement: { style }, fonts: new Set(fonts.map((status) => ({ status }))) },
    mapstudioRender: (drawn: unknown) => {
      window.mapstudioReady = ready().then(() => void seen.push(['drawn', drawn]));
    },
  };
  setTimeout(() => {
    window.mapstudioCompose = async (asked: unknown) => {
      seen.push(['asked', asked]);
      return { document, problems: [] };
    };
  }, 5);
  vi.stubGlobal('window', window);
  const inPage = (script: unknown, argument?: unknown) =>
    new Function('argument', `return (${script})(argument)`)(structuredClone(argument));
  const send = vi.fn(async (..._call: unknown[]) => {
    seen.push(['picture', style.background]);
    return { data: 'AAAA' };
  });
  const page = {
    waitForFunction: async (script: unknown) => {
      while (!inPage(script)) await new Promise((resolve) => setTimeout(resolve, 5));
    },
    evaluate: async (script: unknown, argument: unknown) => inPage(script, argument),
    context: () => ({ newCDPSession: async () => ({ send }) }),
  } as unknown as Page;
  const make = vi.fn(async (file: Parameters<Browsers['make']>[0], _limits: object) =>
    file({ signal: new AbortController().signal, open: (use) => use(page) }),
  );
  return { browsers: { make } as unknown as Browsers, make, seen, send };
}

test('composes, draws the page on its background, then takes its picture 480 pixels wide', async () => {
  const { browsers, make, seen, send } = setUp();
  const { signal } = new AbortController();
  expect(await composePage(browsers, request, signal)).toEqual({ document, problems: [], thumbnail: 'AAAA' });
  expect(seen).toEqual([
    ['asked', asked],
    ['drawn', document],
    ['picture', document.theme.colors.background],
  ]);
  const [, options] = send.mock.lastCall as [string, { clip: { width: number; scale: number } }];
  expect(options.clip.width * options.clip.scale).toBeCloseTo(480, 6);
  expect(make).toHaveBeenCalledWith(expect.anything(), { timeoutMs: 20_000, signal });
});
test('fails when a font is missing: the lines would be those of another one', async () => {
  const { browsers, send } = setUp({ fonts: ['loaded', 'error'] });
  await expect(composePage(browsers, request)).rejects.toThrow('A font is missing');
  expect(send).not.toHaveBeenCalled();
});
test('fails when the page cannot be drawn', async () => {
  const { browsers } = setUp({ ready: () => Promise.reject(new Error('width')) });
  await expect(composePage(browsers, request)).rejects.toThrow('width');
});
