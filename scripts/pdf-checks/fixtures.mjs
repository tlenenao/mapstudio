// The reference documents, made by the page of tests `reference.html` in the Chromium of the job.
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { withMaps } from './overlay.mjs';

const configFile = resolve(import.meta.dirname, '../../packages/app/vite.config.ts');

export async function readReferences(browser, port) {
  const config = { configFile, mode: 'test', logLevel: 'warn' };
  await build(config);
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port, strictPort: true } });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.log(error));
    await page.goto(`http://127.0.0.1:${port}/tests/pages/reference.html`);
    await page.waitForFunction(() => window.references !== undefined);
    const references = await page.evaluate(() => window.references);
    for (const name of Object.keys(references)) references[name] = await withMaps(references[name]);
    return references;
  } finally {
    await server.close();
  }
}
