import { createServer } from 'node:http';
import { chromium, test } from '@playwright/test';

test('measure the release of the lock', async () => {
  test.setTimeout(240_000);
  const html = `<!doctype html><title>t</title><script>
const id = sessionStorage.id ??= crypto.randomUUID();
const start = performance.now();
window.waited = new Promise((resolve, reject) => navigator.locks.request('s' + id, { signal: AbortSignal.timeout(20000) }, () => {
  resolve(performance.now() - start); return new Promise(() => {});
}).catch(reject));
</script>`;
  const server = createServer((_, r) => r.setHeader('content-type', 'text/html').end(html)).listen(
    21089,
    '127.0.0.1',
  );
  const url = 'http://127.0.0.1:21089/';
  for (const bfcache of [false, true]) {
    const browser = await chromium.launch(
      bfcache ? { ignoreDefaultArgs: ['--disable-back-forward-cache'] } : {},
    );
    for (const rate of [1, 6])
      for (const kind of ['reload', 'navigate', 'away-and-back']) {
        const page = await (await browser.newContext()).newPage();
        await page.goto(url);
        await page.evaluate(() => (window as unknown as { waited: Promise<number> }).waited);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        const times: number[] = [];
        for (let i = 0; i < 30; i++) {
          if (kind === 'reload') await page.reload();
          else if (kind === 'navigate') await page.goto(`${url}?${i}`);
          else {
            await page.goto('about:blank');
            await page.goto(`${url}?${i}`);
          }
          times.push(await page.evaluate(() => (window as unknown as { waited: Promise<number> }).waited));
        }
        times.sort((a, b) => a - b);
        console.log('LOCK', JSON.stringify({ bfcache, rate, kind, median: times[15], max: times[29] }));
        await page.context().close();
      }
    await browser.close();
  }
  server.close();
});
