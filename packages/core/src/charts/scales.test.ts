import { expect, test } from 'vitest';
import { createPen } from './draw.ts';
import { axisOf, croppedDomain, domainOf } from './scales.ts';
import { contextOf } from './testing/index.ts';

test.each([
  [[51, 29], 1, { low: 0, high: 51 }],
  [[-5, 10], 1, { low: -5, high: 10 }],
  [[-5, -10], 1, { low: -10, high: 0 }],
  // Written "0" everywhere: full bars would show a difference that no figure tells.
  [[0.1, 0.2], 1, { low: 0, high: 1 }],
  [[-0.1, -0.2], 1, { low: -1, high: 0 }],
  [[0, 0], 0.1, { low: 0, high: 0.1 }],
])('domain of %j', (values, unit, domain) => expect(domainOf(values, unit)).toEqual(domain));
test('zero is left out only for close values that read differently', () => {
  expect(croppedDomain([100, 104], 1)).toEqual({ low: 100, high: 104 });
  expect(croppedDomain([40, 100], 1)).toBeNull();
  expect(croppedDomain([100, 101], 1)).toBeNull();
  expect(croppedDomain([100, 100], 1)).toBeNull();
  expect(croppedDomain([-4, 100], 1)).toBeNull();
  expect(croppedDomain([1e16, 1.5e16], 1)).toBeNull();
});
test('ticks are round, all different once written, and fewer in a low frame', () => {
  const pen = createPen(contextOf(60, 40), 10);
  const ticks = (high: number, unit: number, height: number) =>
    axisOf(pen, { low: 0, high }, unit, height, (value) => value.toFixed(unit < 1 ? 1 : 0))?.ticks.map(
      ({ text }) => text,
    );
  expect(ticks(51, 1, 60)).toEqual(['0', '10', '20', '30', '40', '50', '60']);
  expect(ticks(51, 1, 20)).toEqual(['0', '20', '40', '60']);
  // Never "0, 0, 1, 1" for a count.
  expect(ticks(2, 1, 60)).toEqual(['0', '1', '2']);
  expect(ticks(0.5, 0.1, 60)).toEqual(['0.0', '0.1', '0.2', '0.3', '0.4', '0.5']);
  expect(ticks(51, 1, 3)).toBeUndefined();
});
