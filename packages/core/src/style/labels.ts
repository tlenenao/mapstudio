import type { LayerFacts } from '../map/layer.ts';
import type { Label } from '../schema/style.ts';
import { rgbOf } from './palette.ts';

/** On 100 cm² of paper: with more of them, nobody reads the map. */
export const MAX_LABELS = 60;
/** How many labels there would be on 100 cm², for as many features in a frame in millimetres. */
export const labelDensity = (features: number, widthMm: number, heightMm: number): number =>
  (features * 10_000) / (widthMm * heightMm);

/**
 * The functions of a label. None reads something else than what it is given, answers otherwise at another moment, or
 * writes a text many times: one inside another, they would fill the memory.
 */
export const LABEL_FUNCTIONS = [
  ...['Text', 'Round', 'Concatenate', 'IIf', 'When', 'Decode', 'IsEmpty', 'DefaultValue', 'Number'],
  ...['Upper', 'Lower', 'Proper', 'Trim', 'Left', 'Right', 'Mid', 'Abs', 'Ceil', 'Floor'],
];
const CALLED = new Set(LABEL_FUNCTIONS.map((name) => name.toLowerCase()));
const STRING = /"(?:[^"\\\n\r]|\\["'\\nrt])*"|'(?:[^'\\\n\r]|\\["'\\nrt])*'/.source;
// In this order: a field, a text, a number, a word, then a sign.
const TOKEN = new RegExp(
  `\\s*(?:(\\$feature(?:\\.[a-z_]\\w*|\\[(?:${STRING})\\])|${STRING}|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?\\b)|([a-z]\\w*)|(&&|\\|\\||[=!<>]=|[-+*/%<>!(),]))`,
  'iy',
);
/**
 * Whether an expression is one of the small part of Arcade that a label may have: the fields of its feature, texts,
 * numbers, comparisons and `LABEL_FUNCTIONS`. No loop, no function of its own, nothing of the view: always the same
 * text, at once, on the screen and on paper.
 */
export function isLabelExpression(expression: string): boolean {
  const tokens: { value?: string | undefined; word?: string | undefined; sign?: string | undefined }[] = [];
  const text = expression.trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const found = TOKEN.exec(text);
    if (!found) return false;
    tokens.push({ value: found[1], word: found[2]?.toLowerCase(), sign: found[3] });
  }
  let at = 0;
  const takes = (...signs: string[]) => signs.includes(tokens[at]?.sign ?? '') && ++at > 0;
  const isOperand = (): boolean => {
    while (takes('!', '-', '+'));
    if (takes('(')) return isWhole() && takes(')');
    const { value, word = '' } = tokens[at++] ?? {};
    if (value !== undefined || ['true', 'false', 'null'].includes(word)) return true;
    if (!CALLED.has(word) || !takes('(')) return false;
    do if (!isWhole()) return false;
    while (takes(','));
    return takes(')');
  };
  const isWhole = (): boolean => {
    do if (!isOperand()) return false;
    while (takes('+', '-', '*', '/', '%', '==', '!=', '<', '>', '<=', '>=', '&&', '||'));
    return true;
  };
  return isWhole() && at === tokens.length;
}

const PLACES = {
  point: {
    auto: 'esriServerPointLabelPlacementAboveRight',
    above: 'esriServerPointLabelPlacementAboveCenter',
    center: 'esriServerPointLabelPlacementCenterCenter',
    below: 'esriServerPointLabelPlacementBelowCenter',
    right: 'esriServerPointLabelPlacementCenterRight',
  },
  line: {
    auto: 'esriServerLinePlacementAboveAlong',
    above: 'esriServerLinePlacementAboveAlong',
    center: 'esriServerLinePlacementCenterAlong',
    below: 'esriServerLinePlacementBelowAlong',
  },
  polygon: { auto: 'esriServerPolygonPlacementAlwaysHorizontal' },
} satisfies Record<string, Partial<Record<Label['placement'], string>>>;
/** Where a label can be on this shape. */
export const placementsOf = (geometry: NonNullable<LayerFacts['geometry']>) =>
  Object.keys(PLACES[geometry]) as Label['placement'][];

/**
 * `drawingInfo.labelingInfo` of the ArcGIS REST API. `ratio`: from a scale on paper to that of a view, 1 for a print
 * and 2 where the page is seen at half its size. The text then keeps its size against the map.
 */
export function labelingInfoOf(
  { text, font, bold, size, color, halo, placement, scales, once }: Label,
  geometry: LayerFacts['geometry'],
  ratio = 1,
): unknown[] {
  if (geometry === null || (text.from === 'arcade' && !isLabelExpression(text.expression))) return [];
  const places: Partial<Record<Label['placement'], string>> = PLACES[geometry];
  const rgba = (hex: string) => [...rgbOf(hex), 255];
  return [
    {
      labelExpressionInfo: {
        expression: text.from === 'field' ? `$feature[${JSON.stringify(text.field)}]` : text.expression,
      },
      labelPlacement: places[placement] ?? PLACES[geometry].auto,
      repeatLabel: !once,
      // There, the smallest scale is the farthest. Zero: no limit.
      minScale: (scales.max ?? 0) * ratio,
      maxScale: (scales.min ?? 0) * ratio,
      symbol: {
        ...{ type: 'esriTS', color: rgba(color) },
        ...(halo && { haloColor: rgba(halo.color), haloSize: halo.width / ratio }),
        font: { family: font, size: size / ratio, style: 'normal', weight: bold ? 'bold' : 'normal' },
      },
    },
  ];
}
