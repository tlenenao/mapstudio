import type { FrozenParagraph, PageTheme, Paragraph, TextStyle } from '../schema/index.ts';

export type TextRole = 'title' | 'subtitle' | 'body' | 'sources';

const MIN_SOURCES = 7;
// Sizes as a share of the body text.
const ROLES = {
  title: { size: 2.6, lineHeight: 1.15 },
  subtitle: { size: 1.4, lineHeight: 1.25 },
  body: { size: 1, lineHeight: 1.4 },
  sources: { size: 0.8, lineHeight: 1.35 },
};
const HEADING = { size: 1.3, lineHeight: 1.25 };

export function styleOf(
  role: TextRole,
  kind: Paragraph['kind'],
  theme: PageTheme,
  body: number,
): { tag: FrozenParagraph['tag']; style: TextStyle } {
  const heading = role === 'title' || (role === 'body' && kind === 'heading');
  const { size, lineHeight } = role === 'body' && heading ? HEADING : ROLES[role];
  let tag: FrozenParagraph['tag'] = 'p';
  if (kind === 'bullet') tag = 'li';
  else if (role === 'title') tag = 'h1';
  else if (kind === 'heading' && role !== 'sources') tag = 'h2';
  return {
    tag,
    style: {
      family: heading ? theme.fonts.title : theme.fonts.body,
      size: role === 'sources' ? Math.max(MIN_SOURCES, size * body) : size * body,
      lineHeight,
      weight: heading ? 700 : 400,
      color: role === 'title' || role === 'body' ? theme.colors.text : theme.colors.muted,
    },
  };
}
