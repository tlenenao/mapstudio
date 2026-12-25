import type { DataResult, FrozenParagraph } from '@mapstudio/core';
import type { BlockData, Loaded } from '../data/bindings.ts';
import type { Measurer } from '../text/freeze.ts';

/** A value, and what is beside it. */
export const ready = (result: DataResult, more: Partial<Loaded> = {}): BlockData => ({
  status: 'ready',
  loaded: { result, others: [], reference: null, ...more },
});

// A paragraph is as many millimetres high as it has characters. Nothing is cached: every object is new.
export function fakeMeasurer() {
  const frozen: string[] = [];
  const measurer: Measurer = {
    async freeze({ text, width, body, theme }) {
      frozen.push(`${text[0]?.runs[0]?.text} ${body}`);
      await null;
      let y = 0;
      return text.map(({ runs }): FrozenParagraph => {
        const height = runs.reduce((sum, run) => sum + run.text.length, 0);
        const paragraph: FrozenParagraph = {
          tag: 'p',
          style: {
            family: theme.fonts.body,
            size: body,
            lineHeight: 1.4,
            weight: 400,
            color: theme.colors.text,
          },
          y,
          height,
          lines: runs.length > 0 ? [{ runs: [...runs], x: 0, width, baseline: 1, wordSpacing: 0 }] : [],
          key: 'k',
        };
        y += height;
        return paragraph;
      });
    },
    measureText: (text) => text.length,
  };
  return { measurer, frozen };
}
