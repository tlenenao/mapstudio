import type { ReactNode } from 'react';
import styles from './themes.module.css';

/** The colour of the theme, when there is one, then the one of the page. Their codes say the same without colour. */
export function Swatch({ from, to }: { from: string; to: string }): ReactNode {
  const color = (value: string) => (
    <span className={styles.color}>
      <span className={styles.swatch} style={{ background: value }} />
      {value}
    </span>
  );
  return (
    <>
      {from && <>{color(from)} → </>}
      {color(to)}
    </>
  );
}
