import { luminance } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { cutOf, densityOf, toneOf } from './pixels.ts';

const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

describe('the pixels sent', () => {
  it('are those of 300 dots per inch, whole', () => {
    expect(cutOf({ width: 4000, height: 3000 }, WHOLE, { width: 100, height: 75 })).toEqual({
      from: { x: 0, y: 0, width: 4000, height: 3000 },
      to: { width: 1181, height: 886 },
    });
  });
  it('are never more than those of the image', () => {
    expect(cutOf({ width: 600, height: 400 }, WHOLE, { width: 150, height: 100 }).to).toEqual({
      ...{ width: 600, height: 400 },
    });
  });
  it('are cut to the pixel', () => {
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    expect(cutOf({ width: 400, height: 200 }, crop, { width: 200, height: 100 }).from).toEqual({
      ...{ x: 100, y: 50, width: 200, height: 100 },
    });
    // The thinnest one is still an image, inside the whole.
    const thin = { x: 0.999, y: 0, width: 0.001, height: 1 };
    expect(cutOf({ width: 10, height: 10 }, thin, { width: 1, height: 1 }).from).toEqual({
      ...{ x: 9, y: 0, width: 1, height: 10 },
    });
  });
  it('are 101 to an inch for 600 over 150 mm', () => {
    expect(Math.floor(densityOf({ width: 600, height: 400 }, { width: 150, height: 100 }))).toBe(101);
    // The whole of it is shown: the narrower side of the frame decides.
    expect(Math.floor(densityOf({ width: 600, height: 400 }, { width: 150, height: 50 }))).toBe(203);
  });
});
describe('one tint', () => {
  it('keeps how light each colour is, from black to white', () => {
    const tone = toneOf('#1f5a96');
    expect([tone('#000000'), tone('#ffffff')]).toEqual(['#000000', '#ffffff']);
    // The primary colour itself does not move by more than a step.
    for (const color of ['#c81e1e', '#1f5a96', '#777777', '#e8d9a0', '#123456'])
      expect(Math.abs(luminance(tone(color)) - luminance(color))).toBeLessThan(0.006);
    expect(tone('#c81e1e')).not.toBe(toneOf('#b4470f')('#c81e1e'));
  });
});
