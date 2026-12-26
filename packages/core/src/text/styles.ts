import type { FrozenParagraph, PageTheme, Paragraph, TextRole, TextStyle } from '../schema/index.ts';
import { readable } from '../theme/colors.ts';

// Readable once printed.
const MIN_SIZE = 7;
// Sizes as a share of the body text.
const ROLES = {
  title: { size: 2.6, lineHeight: 1.15 },
  subtitle: { size: 1.4, lineHeight: 1.25 },
  body: { size: 1, lineHeight: 1.4 },
  sources: { size: 0.8, lineHeight: 1.35 },
  overline: { size: 0.9, lineHeight: 1.25 },
  standfirst: { size: 1.2, lineHeight: 1.4 },
  takeaways: { size: 1.05, lineHeight: 1.4 },
  quote: { size: 1.3, lineHeight: 1.35 },
  note: { size: 0.8, lineHeight: 1.35 },
  summary: { size: 1, lineHeight: 1.4 },
  method: { size: 0.8, lineHeight: 1.35 },
} satisfies Record<TextRole, { size: number; lineHeight: number }>;
const MUTED = new Set<TextRole>(['subtitle', 'sources', 'overline', 'note']);
const HEADING = { size: 1.3, lineHeight: 1.25 };

/** Written as a title: its words are not cut at the end of a line. */
export const isHeading = (role: TextRole, kind: Paragraph['kind']): boolean =>
  role === 'title' || ((role === 'body' || role === 'summary') && kind === 'heading');

export function styleOf(
  role: TextRole,
  kind: Paragraph['kind'],
  theme: PageTheme,
  body: number,
): { tag: FrozenParagraph['tag']; style: TextStyle } {
  const heading = isHeading(role, kind);
  const { colors, titleWeight, panel } = theme;
  let color = MUTED.has(role) ? colors.muted : colors.text;
  // The same colour as the bands of the panels, dark enough for a text.
  if (heading && panel === 'solid') color = readable(colors.primary, colors.background, 4.5);
  const { size, lineHeight } = heading && role !== 'title' ? HEADING : ROLES[role];
  const small = role === 'sources' || role === 'note';
  let tag: FrozenParagraph['tag'] = 'p';
  if (kind === 'bullet') tag = 'li';
  else if (role === 'title') tag = 'h1';
  else if (kind === 'heading' && !small) tag = 'h2';
  return {
    tag,
    style: {
      family: heading || role === 'quote' ? theme.fonts.title : theme.fonts.body,
      size: small ? Math.max(MIN_SIZE, size * body) : size * body,
      lineHeight,
      weight: heading ? titleWeight : role === 'overline' ? 700 : 400,
      color,
    },
  };
}
