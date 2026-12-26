import type { Reply } from '@mapstudio/core';
import { open as openPage, openPanel, panel, settled, tell, test } from './assistant.ts';
import { expect } from './fixtures.ts';
import { listen, note, slowDown } from './scenarios/measure.ts';

// The clock of the tests replaces the images by a timer.
test.use({ fixedClock: false });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What a model may take before its first word, then between two pieces. That of a real one is measured apart. */
const FIRST_MS = 500;
const PIECE_MS = 40;
const SAY = 'Je trie les barres de la plus grande à la plus petite, sur une page carrée.';
const REPLY: Reply = {
  say: SAY,
  result: {
    ...{ kind: 'act', again: false },
    actions: [
      { do: 'set-chart', block: 'main-1', kind: 'lollipop' },
      { do: 'set-format', format: 'square' },
    ],
  },
};

test('on a slow computer, the first words then the preview come soon', async ({ page, portal }) => {
  test.setTimeout(60_000);
  portal.before = () => wait(300);
  await listen(page);
  // A route of the tests gives a whole answer at once: this one comes in pieces.
  await page.addInitScript(
    ({ reply, say, first, between }) => {
      const real = window.fetch;
      const line = (event: object) => new TextEncoder().encode(`${JSON.stringify(event)}\n`);
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      window.fetch = async (input, init) => {
        const address = input instanceof Request ? input.url : String(input);
        if (!address.endsWith('/api/assistant/turns')) return real(input, init);
        const body = new ReadableStream({
          async start(pieces) {
            pieces.enqueue(line({ say: '' }));
            await wait(first);
            for (const word of say.split(/(?<= )/)) {
              pieces.enqueue(line({ say: word }));
              await wait(between);
            }
            pieces.enqueue(line({ text: reply }));
            pieces.close();
          },
        });
        return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } });
      };
    },
    { reply: JSON.stringify(REPLY), say: SAY, first: FIRST_MS, between: PIECE_MS },
  );
  await openPage(page);
  await openPanel(page);
  await slowDown(page);
  await page.evaluate(() => {
    const { seen } = window as unknown as { seen: { tasks: number[] } };
    const times: { first?: number; preview?: number } = {};
    let start = Number.NaN;
    addEventListener(
      'keydown',
      ({ key, timeStamp }) => {
        if (key !== 'Enter') return;
        start = timeStamp;
        seen.tasks = [];
      },
      { capture: true },
    );
    const look = () => {
      const spent = performance.now() - start;
      const side = document.querySelector('aside[data-panel]')?.textContent ?? '';
      if (spent > 0 && side.includes('Je trie')) times.first ??= spent;
      if (spent > 0 && document.querySelector('section[aria-busy="false"] [data-block]'))
        times.preview ??= spent;
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { times });
  });
  await tell(page, 'des sucettes triées, sur une page carrée');
  await settled(page);
  await expect(panel(page)).toContainText('Format : Carré');
  const read = () =>
    page.evaluate(() => {
      const { times, seen } = window as unknown as {
        times: { first?: number; preview?: number };
        seen: { tasks: number[] };
      };
      return { ...times, tasks: seen.tasks };
    });
  await expect.poll(async () => (await read()).preview).toBeDefined();
  const { first = Number.NaN, preview = Number.NaN, tasks } = await read();
  // The limits of the phase. Told everywhere, and applied by the report, on a machine of our own (ADR-62).
  const long = { longTasks: tasks.length, longestTask: Math.max(0, ...tasks) };
  note({ name: 'Assistant, first words', budget: 2000, figures: { duration: first, ...long } });
  note({ name: 'Assistant, preview', budget: 10_000, figures: { duration: preview, ...long } });
  // Seen as they come, not with the end.
  expect(first).toBeGreaterThan(FIRST_MS);
  expect(preview).toBeGreaterThan(first);
});
