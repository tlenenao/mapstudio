import { describe, expect, it } from 'vitest';
import { computedDocumentSchema, DEFAULT_THEME } from './index.ts';

const file = (id: string, type: string) => ({ id, type, base64: 'AAAA' });
const documentOf = (contents: object[], files: object[]) => ({
  ...{ version: 1, title: 'Bilan', language: 'fr', bleed: 3, theme: DEFAULT_THEME, files },
  pages: [
    {
      format: 'a4-portrait',
      blocks: contents.map((content, i) => ({
        ...{ id: `b${i}`, rect: { x: 0, y: 0, width: 40, height: 30 }, rotation: 0, alt: null, content },
      })),
    },
  ],
  metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 },
});
const image = (id: string) => ({ kind: 'image', file: id });
const isValid = (contents: object[], files: object[]) =>
  computedDocumentSchema.safeParse(documentOf(contents, files)).success;

describe('an image of the page', () => {
  it('names a PNG or a JPEG of the document', () => {
    expect(isValid([image('a')], [file('a', 'image/png')])).toBe(true);
    expect(isValid([image('a')], [file('a', 'image/jpeg')])).toBe(true);
    expect(isValid([image('b')], [file('a', 'image/png')])).toBe(false);
    // A drawing would come from outside, and could hold a script.
    expect(isValid([image('a')], [file('a', 'image/svg+xml')])).toBe(false);
    expect(isValid([image('a')], [file('a', 'image/gif')])).toBe(false);
  });
  it('may be on the page twice', () => {
    expect(isValid([image('a'), image('a')], [file('a', 'image/png')])).toBe(true);
  });
});
