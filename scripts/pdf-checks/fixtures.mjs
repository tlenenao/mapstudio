// The reference documents, made by the page of tests `reference.html` in the Chromium of the job.
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { withMaps } from './overlay.mjs';

const configFile = resolve(import.meta.dirname, '../../packages/app/vite.config.ts');

/**
 * `raw`: what Chromium prints of the first one, before anything is corrected. `varied`: so many pages drawn at random,
 * the same for a seed. `report`: a document of three pages, whose map is on the second one. `guide`: that of the
 * application, as the page composes it. `composition`: what the service sends to have a page composed.
 */
export async function readReferences(browser, port, { seed, count }) {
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
    const pages = await page.evaluate((args) => window.variedPages(...args), [seed, count]);
    const report = await withMaps(await page.evaluate(() => window.report));
    const varied = await Promise.all(pages.map((document) => withMaps(document)));
    const example = async (id) => {
      await page.goto(`http://127.0.0.1:${port}/tests/pages/examples.html?id=${id}`);
      await page.waitForFunction(() => window.found !== undefined);
      return page.evaluate(() => window.found);
    };
    const { document: guide } = await example('guide');
    const { request: composition } = await example('key-figures');
    await page.goto(`http://127.0.0.1:${port}/render`);
    await page.waitForFunction(() => window.mapstudioRender !== undefined);
    await page.evaluate(async (document) => {
      window.mapstudioRender(document);
      await window.mapstudioReady;
    }, references.a4);
    const sheet = { width: '210mm', height: '297mm' };
    const raw = await page.pdf({ ...sheet, printBackground: true, tagged: true, outline: true });
    return { references, varied, raw, report, guide, composition };
  } finally {
    await server.close();
  }
}
