// Imaginary results, and a reader of drawings that finds what a person would see as a fault.
import { type DataPoint, type DataResult, DEFAULT_THEME, type SvgNode } from '../../schema/index.ts';
import type { DrawContext, MeasureText } from '../draw.ts';

const zone = (key: string, label: string, value: number | null): DataPoint => ({ key, label, value });
export const ZONES: DataPoint[] = [
  zone('Z04', 'Indigo', 51),
  zone('Z02', 'Cobalt', 45),
  zone('Z03', 'Émeraude', 37),
  zone('Z05', 'Ochre', 37),
  zone('Z06', 'Slate', 35),
  zone('Z01', 'Amber', 29),
  zone('__none__', 'Non renseigné', 6),
];
export const resultOf = (changes: Partial<DataResult> = {}): DataResult => ({
  indicator: 'repairs@1',
  name: 'Réparations',
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  period: { from: '2024-01-01', to: '2024-12-31' },
  grouping: { kind: 'dimension', dimension: 'zone', name: 'Zone' },
  compare: 'none',
  points: ZONES,
  total: 240,
  source: { label: 'Atelier', updatedAt: null, queriedAt: '2025-01-15T10:00:00Z' },
  ...changes,
});
export const groups = (...values: (number | null)[]): DataPoint[] =>
  values.map((value, i) => zone(`G${i}`, `Zone ${i}`, value));
export const masked = (key: string): DataPoint => ({ key, label: `Zone ${key}`, value: null, masked: true });
export const byMonth = (values: (number | null)[], changes: Partial<DataResult> = {}): DataResult =>
  resultOf({
    grouping: { kind: 'time', unit: 'month' },
    points: values.map((value, i) => {
      const key = `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
      return { key, label: key, value };
    }),
    ...changes,
  });

export const measureText: MeasureText = (text, { size }) => text.length * size * 0.18;
export const contextOf = (width: number, height: number, body = 10): DrawContext => ({
  size: { width, height },
  theme: DEFAULT_THEME,
  body,
  measureText,
});

export type TextBox = { text: string; left: number; right: number; top: number; bottom: number };
export type Reading = {
  texts: TextBox[];
  points: [number, number][];
  numbers: number[];
  values: number;
  depth: number;
};
const MM_PER_POINT = 25.4 / 72;

// Position of everything drawn, with what is inherited and moved by the groups.
export function read(root: SvgNode, measure: MeasureText = measureText): Reading {
  const result: Reading = { texts: [], points: [], numbers: [], values: 0, depth: 0 };
  const visit = (node: SvgNode, size: number, dx: number, dy: number, depth: number) => {
    const { attributes: a, children, tag } = node;
    result.depth = Math.max(result.depth, depth);
    result.values += 3 + Object.keys(a).length + children.length;
    const own = a['font-size'] ?? size;
    for (const value of Object.values(a)) {
      if (typeof value === 'number') result.numbers.push(value);
      else if (value && /^[-\dMt]/.test(value)) result.numbers.push(...numbersIn(value));
    }
    const move = /^translate\((\S+) (\S+)\)$/.exec(a.transform ?? '');
    const [x, y] = [dx + Number(move?.[1] ?? 0), dy + Number(move?.[2] ?? 0)];
    const at = (px: number, py: number) => result.points.push([x + px, y + py]);
    if (tag === 'rect') {
      const half = a.stroke && a.stroke !== '#ffffff' ? (a['stroke-width'] ?? 0) / 2 : 0;
      at((a.x ?? 0) - half, (a.y ?? 0) - half);
      at((a.x ?? 0) + (a.width ?? 0) + half, (a.y ?? 0) + (a.height ?? 0) + half);
    }
    if (tag === 'path') for (const [px, py] of pathPoints(a.d ?? '')) at(px, py);
    if (tag === 'text') {
      const text = children.join('');
      const font = {
        family: 'Source Sans 3',
        size: own / MM_PER_POINT,
        weight: a['font-weight'] ?? 400,
      } as const;
      const width = measure(text, font);
      const shift = { start: 0, middle: width / 2, end: width }[a['text-anchor'] ?? 'start'];
      const left = x + (a.x ?? 0) - shift;
      const baseline = y + (a.y ?? 0);
      result.texts.push({
        text,
        left,
        right: left + width,
        top: baseline - 0.9 * own,
        bottom: baseline + 0.25 * own,
      });
    }
    for (const child of children) if (typeof child !== 'string') visit(child, own, x, y, depth + 1);
  };
  visit(root, 0, 0, 0, 1);
  return result;
}
const numbersIn = (text: string) =>
  [...text.matchAll(/NaN|Infinity|-?\d*\.?\d+(?:e[-+]?\d+)?/g)].map(([number]) => Number(number));

export function pathPoints(d: string): [number, number][] {
  const points: [number, number][] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  for (const [, command = '', rest = ''] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = numbersIn(rest);
    const last = n.length;
    if (command === 'M' || command === 'L' || command === 'A')
      [x, y] = [n[last - 2] as number, n[last - 1] as number];
    else if (command === 'H') x = n[0] as number;
    else if (command === 'V') y = n[0] as number;
    else if (command === 'h') x += n[0] as number;
    else if (command === 'v') y += n[0] as number;
    else if (command === 'Z') [x, y] = [startX, startY];
    else throw new Error(`unknown command ${command}`);
    if (command === 'M') [startX, startY] = [x, y];
    // A line drawn through more than one point.
    if (command === 'L' || command === 'M')
      for (let i = 0; i < last; i += 2) points.push([n[i] as number, n[i + 1] as number]);
    points.push([x, y]);
  }
  return points;
}

// What is wrong in a drawing, in words. Empty: nothing.
export function faults(root: SvgNode, width: number, height: number, measure = measureText): string[] {
  const { texts, points, numbers, depth } = read(root, measure);
  const found: string[] = [];
  const near = 0.01;
  if (texts.length === 0) found.push('no text');
  if (depth > 16) found.push('too deep');
  for (const n of numbers) {
    if (!Number.isFinite(n)) found.push(`not finite: ${n}`);
    else if (Math.abs(n * 1000 - Math.round(n * 1000)) > 1e-4) found.push(`not rounded: ${n}`);
  }
  for (const [x, y] of points) {
    if (!(x >= -near && x <= width + near && y >= -near && y <= height + near))
      found.push(`outside: ${x} ${y}`);
  }
  for (const [i, a] of texts.entries()) {
    if (a.left < -near || a.right > width + near || a.top < -near || a.bottom > height + near)
      found.push(`text outside: ${a.text}`);
    if (a.text.trim() === '') found.push('empty text');
    for (const b of texts.slice(i + 1)) {
      if (
        a.left < b.right - near &&
        b.left < a.right - near &&
        a.top < b.bottom - near &&
        b.top < a.bottom - near
      )
        found.push(`overlap: ${a.text} | ${b.text}`);
    }
  }
  return found;
}
export const textsOf = (root: SvgNode): string[] => read(root).texts.map(({ text }) => text);
export const nodesOf = (root: SvgNode, tag: SvgNode['tag']): SvgNode[] =>
  root.children.flatMap((child) =>
    typeof child === 'string' ? [] : [...(child.tag === tag ? [child] : []), ...nodesOf(child, tag)],
  );
