import { type Browser, chromium } from 'playwright';
import { buildRender } from './app.ts';

const PRINT_TIMEOUT_MS = 10_000;

let browser: Promise<Browser> | undefined;
function openBrowser(): Promise<Browser> {
  // With chromiumSandbox, Chromium refuses to start rather than run without its sandbox.
  browser ??= chromium.launch({ chromiumSandbox: true, handleSIGTERM: false }).then(
    (opened) => {
      opened.on('disconnected', () => {
        browser = undefined;
      });
      return opened;
    },
    (error) => {
      browser = undefined;
      throw error;
    },
  );
  return browser;
}

async function print(): Promise<Uint8Array> {
  const opened = await openBrowser();
  // page.pdf() has no timeout of its own: closing the browser rejects it, and the next print opens a new one.
  const watchdog = setTimeout(() => void opened.close(), PRINT_TIMEOUT_MS);
  try {
    const page = await opened.newPage();
    try {
      await page.setContent('<p>MapStudio</p>');
      return await page.pdf();
    } finally {
      await page.close();
    }
  } finally {
    clearTimeout(watchdog);
  }
}

const app = buildRender({ print }, true);
process.once('SIGTERM', async () => {
  await app.close();
  await (await browser)?.close();
});
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 21001) });
