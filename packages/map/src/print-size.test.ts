import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { isOfFormat, isWhole, type PrintFormat, pixelsOf, readable, sizeOf, unpacked } from './print-size.ts';

const bytes = (...parts: (string | Uint8Array)[]) =>
  new Uint8Array(Buffer.concat(parts.map((part) => Buffer.from(part))));
const stream = (text: string) =>
  ['1 0 obj\n<< /Length 9 >>\nstream\r\n', deflateSync(text), '\nendstream\nendobj\n'] as const;

test.each([
  [90, 300, 1063],
  [60, 300, 709],
  [25.4, 96, 96],
  [420, 600, 9921],
])('%d mm at %d dpi: %d pixels', (mm, dpi, pixels) => {
  expect(pixelsOf(mm, dpi)).toBe(pixels);
});

test.each<[string, PrintFormat, boolean]>([
  ['%PDF-1.7\n', 'pdf', true],
  ['<!DOCTYPE html><html><svg></svg>', 'svg', false],
  ['<html><body>%PDF-', 'pdf', false],
  ['{"error":{"code":500}}', 'svg', false],
  ['<svg width="1pt">', 'svg', true],
  ['<?xml version="1.0"?>\n<!-- a -->\n<!DOCTYPE svg PUBLIC "a" "b">\n<svg>', 'svg', true],
  ['', 'png', false],
])('%j as %s: %s', (text, format, good) => {
  expect(isOfFormat(text, format)).toBe(good);
});

test.each<[string, PrintFormat, boolean]>([
  ['%PDF-1.7\nstartxref\n9\n%%EOF\n', 'pdf', true],
  [`%PDF-1.7\n%%EOF${' '.repeat(3000)}more`, 'pdf', false],
  ['%PDF-1.7\n1 0 obj', 'pdf', false],
  ['<svg><g/></svg>\n<!-- end -->\n', 'svg', true],
  ['<svg width="1"/>', 'svg', true],
  ['<svg><g><path d="M0', 'svg', false],
  ['a IEND\u00aeB`\u0082', 'png', true],
  ['a IDAT1234', 'png', false],
])('%j as %s came whole: %s', (text, format, whole) => {
  expect(isWhole(text, format)).toBe(whole);
});

describe('the size', () => {
  test('of a PDF is that of its page, packed or not', async () => {
    const box = '/MediaBox [0 0 255.12 170.16]';
    expect(sizeOf([box], 'pdf', 300)?.widthMm).toBeCloseTo(90, 1);
    const parts = await unpacked(bytes('%PDF-1.7\n', ...stream(`<< ${box} >>`)));
    expect(sizeOf(parts ?? [], 'pdf', 300)?.heightMm).toBeCloseTo(60, 1);
    expect(sizeOf(['%PDF-1.7'], 'pdf', 300)).toBeNull();
  });
  test.each([
    ['<svg width="72pt" height="36pt">', { widthMm: 25.4, heightMm: 12.7 }],
    ['<svg height="96" width="192px">', { widthMm: 50.8, heightMm: 25.4 }],
    ["<svg stroke-width='3' width='90mm' height='6cm'>", { widthMm: 90, heightMm: 60 }],
    ['<svg width="100%" height="100%">', null],
    ['<svg viewBox="0 0 1 1">', null],
  ])('of %s', (text, size) => {
    const found = sizeOf([text], 'svg', 300);
    if (!size) expect(found).toBeNull();
    else {
      expect(found?.widthMm).toBeCloseTo(size.widthMm);
      expect(found?.heightMm).toBeCloseTo(size.heightMm);
    }
  });
  test('of a PNG comes from its pixels', () => {
    // 1063 × 709, whose bytes are not all those of a letter.
    const start = [
      0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 4, 0x27, 0, 0, 2, 0xc5,
    ];
    const text = readable(Uint8Array.from(start));
    expect(isOfFormat(text, 'png')).toBe(true);
    expect(sizeOf([text], 'png', 300)?.widthMm).toBeCloseTo(90, 1);
    expect(sizeOf([text], 'png', 300)?.heightMm).toBeCloseTo(60, 1);
  });
});

test('every part of a PDF is unpacked, a damaged one as far as it goes', async () => {
  const long = 'a secret '.repeat(50_000);
  const packed = deflateSync(long);
  const file = bytes(
    '%PDF-1.7\n',
    ...stream('first'),
    'stream\n',
    packed.subarray(0, packed.length - 6),
    'endstream',
    ...stream('last'),
  );
  const parts = await unpacked(file);
  expect(parts).toHaveLength(3);
  expect(parts?.[0]).toBe('first');
  expect(parts?.[1]).toContain('a secret');
  expect(parts?.[2]).toBe('last');
});
test('a PDF that unpacks without end is not read', async () => {
  expect(
    await unpacked(
      bytes(...stream('a'), 'stream\n', deflateSync(Buffer.alloc(130 * 1024 * 1024)), '\nendstream'),
    ),
  ).toBeNull();
});
