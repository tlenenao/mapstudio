// Stands for task 1.8 until it is in `main`: its interface, as written in the plan. To be deleted.
import {
  convert,
  type FontFamily,
  type FrozenLayout,
  type FrozenParagraph,
  type MeasureText,
  type PageTheme,
  type RichText,
} from '@mapstudio/core';

export type TextInput = {
  text: RichText;
  role: 'title' | 'subtitle' | 'body' | 'sources';
  width: number;
  theme: PageTheme;
  body: number;
};
export type Measurer = {
  freeze(input: TextInput): Promise<readonly FrozenParagraph[]>;
  measureText: MeasureText;
};
export const heightOf = (paragraphs: readonly FrozenParagraph[]): number => {
  const last = paragraphs.at(-1);
  return last ? last.y + last.height : 0;
};
export const missingGlyphs = (text: RichText, _family: FontFamily): string[] => [
  ...new Set(text.flatMap(({ runs }) => runs.flatMap((run) => run.text.match(/[\u2500-\u27ff]/gu) ?? []))),
];
export async function createMeasurer(_host: HTMLElement, _saved: FrozenLayout | null): Promise<Measurer> {
  await document.fonts.load('16px "Source Sans 3"');
  const pen = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  const measureText: MeasureText = (text, { family, size, weight }) => {
    pen.font = `${weight} 100px "${family}"`;
    return convert((pen.measureText(text).width * size) / 100, 'pt', 'mm');
  };
  return {
    measureText,
    async freeze({ text, width, theme, body }) {
      const style = {
        family: theme.fonts.body,
        size: body,
        lineHeight: 1.4,
        weight: 400,
        color: theme.colors.text,
      } as const;
      const step = convert(body * 1.4, 'pt', 'mm');
      let y = 0;
      return text.map(({ runs }) => {
        const lines = [''];
        for (const word of runs
          .map((run) => run.text)
          .join('')
          .split(' ')) {
          const longer = `${lines.at(-1)} ${word}`.trim();
          if (measureText(longer, style) <= width) lines[lines.length - 1] = longer;
          else lines.push(word);
        }
        const paragraph: FrozenParagraph = {
          tag: 'p',
          style,
          y,
          height: lines.length * step,
          lines: lines.map((line, i) => ({
            runs: [{ text: line || ' ' }],
            x: 0,
            width: measureText(line, style),
            baseline: (i + 0.75) * step,
            wordSpacing: 0,
          })),
          key: 'pending',
        };
        y += paragraph.height;
        return paragraph;
      });
    },
  };
}
