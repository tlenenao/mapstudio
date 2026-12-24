import { convert, type FrozenParagraph } from '@mapstudio/core';

// See pending.ts. To be deleted.
export function FrozenText({ paragraphs }: { paragraphs: readonly FrozenParagraph[]; printing?: boolean }) {
  return paragraphs.map(({ tag: Tag, style, y, lines }, i) => (
    <Tag key={i} style={{ margin: 0, fontSize: `${style.size}pt`, fontFamily: style.family, lineHeight: 0 }}>
      {lines.map((line, l) => (
        <span
          key={l}
          data-line
          style={{ position: 'absolute', whiteSpace: 'pre', top: convert(y + line.baseline, 'mm', 'px') }}
        >
          {line.runs.map(({ text }) => text).join('')}
        </span>
      ))}
    </Tag>
  ));
}
