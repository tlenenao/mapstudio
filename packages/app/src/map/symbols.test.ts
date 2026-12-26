import type { Renderer } from '@mapstudio/core';
import { rendererSchema } from '@mapstudio/core';
import { expect, test } from 'vitest';
import {
  fade,
  follows,
  outlineOf,
  paint,
  resize,
  setOutline,
  sizeOf,
  symbolsOf,
  transparencyOf,
} from './symbols.ts';

const area = { type: 'esriSFS', style: 'esriSFSSolid', color: [1, 2, 3, 128] } as const;
const circle = { type: 'esriSMS', style: 'esriSMSCircle', color: [1, 2, 3, 255], size: 8 } as const;
const line = { type: 'esriSLS', style: 'esriSLSSolid', color: [1, 2, 3, 255], width: 2 } as const;
const drawing = (json: object) => rendererSchema.parse(structuredClone(json));
const classes = () =>
  drawing({
    ...{ type: 'classBreaks', field: 'repairs', defaultSymbol: area, defaultLabel: 'No value' },
    classBreakInfos: [
      { classMaxValue: 5, label: 'Few', symbol: area },
      { classMaxValue: 9, symbol: area },
    ],
  });
const symbolIn = (renderer: Renderer, i = 0) => {
  const symbol = symbolsOf(renderer)[i]?.symbol;
  if (!symbol) throw new Error('No symbol');
  return symbol;
};

test('one symbol for each class, and that of the others: a change stays in it, and the drawing is still valid', () => {
  const renderer = classes();
  expect(symbolsOf(renderer).map(({ label }) => label)).toEqual(['Few', '9', 'No value']);
  const symbol = symbolIn(renderer, 1);
  paint(symbol, '#ff8000');
  fade(symbol, 20);
  setOutline(symbol, { color: '#000000', width: 1 });
  expect(rendererSchema.parse(renderer)).toEqual({
    ...classes(),
    classBreakInfos: [
      { classMaxValue: 5, label: 'Few', symbol: area },
      {
        classMaxValue: 9,
        symbol: {
          ...{ type: 'esriSFS', style: 'esriSFSSolid', color: [255, 128, 0, 204] },
          outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [0, 0, 0, 255], width: 1 },
        },
      },
    ],
  });
  expect(transparencyOf(symbol)).toBe(20);
  setOutline(symbol, null);
  expect(outlineOf(symbol)).toBeNull();
});
test('a new colour keeps the transparency; what had none is seen', () => {
  const symbol = symbolIn(classes());
  paint(symbol, '#0000ff');
  expect(symbol.color).toEqual([0, 0, 255, 128]);
  symbol.color = null;
  expect(transparencyOf(symbol)).toBe(100);
  paint(symbol, '#0000ff');
  expect(symbol.color).toEqual([0, 0, 255, 255]);
});
test('the size of a circle, the width of a line, none for an area', () => {
  for (const [symbol, size] of [
    [circle, 8],
    [line, 2],
    [area, null],
  ] as const) {
    const one = symbolIn(drawing({ type: 'simple', symbol }));
    expect(sizeOf(one)).toBe(size);
    resize(one, 5);
    expect(sizeOf(one)).toBe(size && 5);
  }
});
test('what follows a value is not in the symbols, and a heat map has none', () => {
  const stops = [
    { value: 0, size: 2 },
    { value: 9, size: 20 },
  ];
  const visualVariables = [{ type: 'sizeInfo', field: 'repairs', stops }];
  const renderer = drawing({ type: 'simple', symbol: circle, visualVariables });
  expect(follows(renderer, 'sizeInfo')).toBe(true);
  expect(follows(renderer, 'colorInfo')).toBe(false);
  const colorStops = [
    { ratio: 0, color: [0, 0, 0, 0] },
    { ratio: 1, color: [255, 0, 0, 255] },
  ];
  expect(
    symbolsOf(drawing({ type: 'heatmap', radius: 10, minDensity: 0, maxDensity: 1, colorStops })),
  ).toEqual([]);
});
