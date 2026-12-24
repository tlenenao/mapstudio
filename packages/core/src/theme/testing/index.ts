// Charters that a person could enter: a colour that is hard to read, or greys that are not greys.
import { type Charter, DEFAULT_CHARTER } from '../index.ts';

export const HARD_COLORS = ['#ffff00', '#ffffff', '#000000', '#7f7f7f', '#e30613'];
const NEUTRALS = [
  DEFAULT_CHARTER.colors.neutrals,
  DEFAULT_CHARTER.colors.neutrals.toReversed(),
  ...['#ffffff', '#000000', '#7f7f7f', '#ffe600'].map((color) => Array(6).fill(color)),
];
export const HARD_CHARTERS: Charter[] = NEUTRALS.flatMap((neutrals) =>
  HARD_COLORS.map((color) => ({
    ...DEFAULT_CHARTER,
    colors: { primary: color, accent: color, good: color, bad: color, neutrals },
    series: Array(8).fill(color),
  })),
);
