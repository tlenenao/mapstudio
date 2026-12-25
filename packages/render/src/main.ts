import { resolve } from 'node:path';
import { buildRender } from './app.ts';
import { createBrowsers } from './browsers.ts';
import { launch } from './chromium.ts';

const STOP_TIMEOUT_MS = 8000;

const port = Number(process.env.PORT ?? 21001);
const browsers = createBrowsers({ launch, appUrl: `http://127.0.0.1:${port}/render` });
const app = buildRender(
  browsers,
  resolve(import.meta.dirname, '../../app/dist'),
  true,
  process.env.PRINTER_ICC_FILE || undefined,
);
process.once('SIGTERM', async () => {
  // Docker kills the container after 10 s. A browser that starts can take longer; exiting kills it.
  setTimeout(() => process.exit(1), STOP_TIMEOUT_MS).unref();
  // Together: the application waits for the requests in progress, which end with their browsers.
  await Promise.all([app.close(), browsers.close()]);
});
await app.listen({ host: '0.0.0.0', port });
