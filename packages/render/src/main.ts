import { buildRender } from './app.ts';
import { type Chromium, launch } from './chromium.ts';

const PRINT_TIMEOUT_MS = 5000;
const STOP_TIMEOUT_MS = 8000;

let current: Promise<Chromium> | undefined;
function openChromium(): Promise<Chromium> {
  current ??= launch(() => {
    current = undefined;
  }).catch((error) => {
    current = undefined;
    throw error;
  });
  return current;
}

async function print(): Promise<Uint8Array> {
  const { server, browser } = await openChromium();
  // page.pdf() has no timeout of its own: killing the browser rejects it, and the next print starts a new one.
  const watchdog = setTimeout(() => void server.kill(), PRINT_TIMEOUT_MS);
  try {
    const page = await browser.newPage();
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
  // Docker kills the container after 10 s. Closing a hung browser takes up to 30 s; exiting kills it.
  setTimeout(() => process.exit(1), STOP_TIMEOUT_MS).unref();
  await app.close();
  // A launch that fails has nothing to close.
  const chromium = await current?.catch(() => undefined);
  await chromium?.server.close();
});
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 21001) });
