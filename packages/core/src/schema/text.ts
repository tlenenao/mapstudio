import { z } from './zod.ts';

export const textRunSchema = z.strictObject({
  text: z.string().min(1).max(5000),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  position: z.enum(['super', 'sub']).optional(),
});
export type TextRun = z.infer<typeof textRunSchema>;

export const paragraphSchema = z.strictObject({
  kind: z.enum(['body', 'heading', 'bullet']),
  align: z.enum(['left', 'center', 'right', 'justify']),
  runs: z.array(textRunSchema).max(200),
});
export type Paragraph = z.infer<typeof paragraphSchema>;

export const textRoleSchema = z.enum([
  'title',
  'subtitle',
  'body',
  'sources',
  'overline',
  'standfirst',
  'takeaways',
  'quote',
  'note',
  // Of a document of several pages. Always automatic: written by hand, they become `body`.
  'summary',
  'method',
]);
export type TextRole = z.infer<typeof textRoleSchema>;

export const richTextSchema = z.array(paragraphSchema).max(100);
export type RichText = z.infer<typeof richTextSchema>;
