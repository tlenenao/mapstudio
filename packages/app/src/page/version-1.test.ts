import { createHash } from 'node:crypto';
import { DEFAULT_THEME, pageOf, parseDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { byMonth, resultOf } from '../../../core/src/charts/testing/index.ts';
import { VERSION_1 } from '../../../core/src/schema/testing/version-1.ts';
import { isData } from '../data/bindings.ts';
import { typedOf } from '../data/typed.ts';
import { compose } from './compose.ts';
import { fakeMeasurer, ready } from './testing.ts';

// Recorded with the application of version 1. `every-type` since its pictogram, its image and its typed table are drawn, `settings` since its table is.
test('a page of version 1 is the same document, to the byte', async () => {
  const digests: string[] = [];
  for (const [name, saved] of Object.entries(VERSION_1)) {
    const definition = parseDefinition(saved);
    const result = name === 'every-type' ? byMonth([3, 5, 4, 8], { total: 20 }) : resultOf();
    const { document, problems } = await compose(
      {
        definition,
        theme: DEFAULT_THEME,
        results: new Map(
          pageOf(definition).blocks.map((block) => {
            const loaded = isData(block) ? typedOf(block, definition) : null;
            return [block.id, loaded ? { status: 'ready', loaded } : ready(result)];
          }),
        ),
        metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 },
        timeZone: 'Europe/Berlin',
      },
      fakeMeasurer().measurer,
      null,
    );
    // Without what version 1 of the computed document did not say.
    const { sources: _sources, dataDate: _date, ...metadata } = document.metadata;
    const pages = document.pages.map(({ title: _title, ...page }) => page);
    const then = { ...document, version: 1, pages, metadata };
    const digest = createHash('sha256').update(JSON.stringify([then, problems]));
    digests.push(`${name} ${document.pages[0]?.blocks.length} ${digest.digest('hex').slice(0, 16)}`);
  }
  expect(digests).toMatchInlineSnapshot(`
    [
      "empty 0 57c6f163214a08e3",
      "every-type 9 d908c15ba8e93b73",
      "editor 6 12c9a039223f7a63",
      "charts 7 a8e343c846da1537",
      "settings 1 8bde9abe9fb50bc7",
    ]
  `);
});
