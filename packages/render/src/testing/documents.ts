// Imaginary documents, shared by the tests.
import {
  type ComputedBlock,
  type ComputedDocument,
  computedDocumentSchema,
  DEFAULT_THEME,
} from '@mapstudio/core';

type Content = ComputedBlock['content'];
type Paragraph = Extract<Content, { kind: 'text' }>['paragraphs'][number];

export const lineOf = (changes: Partial<Paragraph['lines'][number]> = {}): Paragraph['lines'][number] => ({
  runs: [{ text: 'Été à l’atelier' }],
  x: 0,
  width: 30,
  baseline: 4,
  wordSpacing: 0,
  ...changes,
});
export const paragraphOf = (changes: Partial<Paragraph> = {}): Paragraph => ({
  tag: 'p',
  style: { family: 'Source Sans 3', size: 10, lineHeight: 1.4, weight: 400, color: '#112233' },
  y: 0,
  height: 5,
  lines: [lineOf()],
  key: 'k',
  ...changes,
});
export const textOf = (...paragraphs: Paragraph[]): Content => ({ kind: 'text', paragraphs });
export const blockOf = (content: Content, changes: Partial<ComputedBlock> = {}): ComputedBlock => ({
  id: 'one',
  rect: { x: 10, y: 20, width: 100, height: 50 },
  rotation: 0,
  alt: null,
  content,
  ...changes,
});
// Parsed, so that no test works with a document that the service would refuse.
export const documentOf = (
  blocks: ComputedBlock[] = [],
  {
    format = 'a4-portrait',
    ...changes
  }: Partial<ComputedDocument> & { format?: ComputedDocument['pages'][0]['format'] } = {},
): ComputedDocument =>
  computedDocumentSchema.parse({
    version: 1,
    title: 'Été (1) <à l’atelier> & \\ co',
    language: 'fr',
    bleed: 0,
    theme: DEFAULT_THEME,
    pages: [{ title: 'Page 1', format, blocks }],
    files: [],
    metadata: {
      ...{ author: 'Zoé (Exemple) <équipe>', date: '2025-01-15T10:20:30.000Z', revision: 7 },
      ...{ sources: [], dataDate: null },
    },
    ...changes,
  });
// Not parsed: some tests give an identifier twice.
export const documentOfPages = (...pages: ComputedBlock[][]): ComputedDocument => ({
  ...documentOf(),
  pages: pages.flatMap((blocks, i) =>
    documentOf(blocks).pages.map((page) => ({ ...page, title: `Page ${i + 1}` })),
  ),
});
