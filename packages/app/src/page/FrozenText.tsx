import {
  drawnRuns,
  type FrozenLine,
  type FrozenParagraph,
  readableText,
  type TextRun,
} from '@mapstudio/core';
import type { CSSProperties, ReactNode } from 'react';
import styles from './frozen-text.module.css';

export const runClass = ({ bold, italic, position }: TextRun): string =>
  [bold && styles.bold, italic && styles.italic, position && styles[position]].filter(Boolean).join(' ');

function Line({ line: { runs, x, width, baseline, wordSpacing } }: { line: FrozenLine }) {
  const style: CSSProperties = {
    left: `${x}mm`,
    top: `calc(${baseline}mm - 1em)`,
    width: `${width}mm`,
    wordSpacing: `${wordSpacing}mm`,
  };
  return (
    <span className={styles.line} style={style} data-line="">
      {drawnRuns(runs).map((run, i) => (
        <span key={i} className={runClass(run)}>
          {run.text}
        </span>
      ))}
    </span>
  );
}

function Paragraph({ paragraph, printing }: { paragraph: FrozenParagraph; printing: boolean }) {
  const { tag: Tag, style, y, height, lines } = paragraph;
  const drawn = lines.map((line, i) => <Line key={i} line={line} />);
  return (
    <Tag
      className={styles.paragraph}
      style={{
        top: `${y}mm`,
        height: `${height}mm`,
        fontFamily: `'${style.family}'`,
        fontSize: `${style.size}pt`,
        fontWeight: style.weight,
        color: style.color,
      }}
      data-paragraph=""
    >
      {printing ? (
        drawn
      ) : (
        <>
          <span className={styles.copy} data-copy="">
            {readableText(paragraph)}
          </span>
          <span aria-hidden="true">{drawn}</span>
        </>
      )}
    </Tag>
  );
}

// Draws the lines where they were frozen: the browser neither breaks nor justifies anything.
// `printing`: in /render and in the preview of a printer sheet, without the hidden copy for assistive technologies.
export function FrozenText({
  paragraphs,
  printing = false,
}: {
  paragraphs: readonly FrozenParagraph[];
  printing?: boolean;
}): ReactNode {
  const groups: { list: boolean; items: ReactNode[] }[] = [];
  paragraphs.forEach((paragraph, i) => {
    const list = paragraph.tag === 'li';
    if (groups.at(-1)?.list !== list) groups.push({ list, items: [] });
    groups.at(-1)?.items.push(<Paragraph key={i} paragraph={paragraph} printing={printing} />);
  });
  return (
    <div className={`${styles.type} ${styles.text}`}>
      {groups.map(({ list, items }, i) =>
        list ? (
          <ul key={i} className={styles.list}>
            {items}
          </ul>
        ) : (
          items
        ),
      )}
    </div>
  );
}
