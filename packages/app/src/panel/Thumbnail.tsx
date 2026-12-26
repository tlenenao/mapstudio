import type { PageTheme } from '@mapstudio/core';
import type { ReactNode } from 'react';
import styles from './panel.module.css';

/** A page in small, in the colours, the fonts and the panels of the skin. */
export function Thumbnail({ theme }: { theme: PageTheme }): ReactNode {
  const { colors, fonts, panel, radius, strokes, titleWeight } = theme;
  const isSolid = panel === 'solid';
  const block = (x: number, width: number) => (
    <>
      {panel !== 'none' && <rect x={x} y="21" width={width} height="28" rx={radius} fill={colors.surface} />}
      <rect
        {...{ x, width }}
        y="21"
        height={isSolid ? 6 : strokes.accent * 2}
        fill={isSolid ? colors.primary : panel === 'none' ? colors.text : 'none'}
      />
    </>
  );
  return (
    <svg viewBox="0 0 80 54" aria-hidden="true" className={styles.thumbnail}>
      <rect width="80" height="54" fill={colors.background} />
      <text
        {...{ x: 5, y: 15, fontSize: 13, fontFamily: `'${fonts.title}'`, fontWeight: titleWeight }}
        fill={isSolid ? colors.primary : colors.text}
      >
        Titre
      </text>
      {block(5, 40)}
      {block(49, 26)}
      {[17, 12, 8, 14].map((height, i) => (
        <rect key={height} x={9 + 9 * i} y={46 - height} width="6" height={height} fill={theme.series[0]} />
      ))}
      {[16, 10, 13].map((width, i) => (
        <rect key={width} x="53" y={31 + 5 * i} width={width} height="2.5" fill={theme.series[1]} />
      ))}
    </svg>
  );
}
