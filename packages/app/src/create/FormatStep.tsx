import { FORMATS, type FormatId, formatIdSchema } from '@mapstudio/core';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { createTexts as say } from '../texts/create.ts';
import { texts } from '../texts.ts';
import styles from './create.module.css';
import { addressOf, type Flow } from './flow.ts';

// Sheets are at the same scale: an A3 is larger than an A4. A screen has the size of whoever looks at it.
const sideOf = (format: FormatId) => {
  const { width, height } = FORMATS[/^a\d/.test(format) ? 'a3-portrait' : format];
  return 1.02 * Math.max(width, height);
};

export function FormatStep({ flow }: { flow: Flow }): ReactNode {
  const to = (format: Flow['format']) => addressOf({ ...flow, format, back: null });
  return (
    <>
      <ul className={styles.formats}>
        {formatIdSchema.options.map((format) => {
          const { width, height } = FORMATS[format];
          const side = sideOf(format);
          const [name, size] = texts.library.formats[format].split(', ');
          return (
            <li key={format}>
              <Link
                href={to(format)}
                aria-current={format === flow.format || undefined}
                className={`${styles.card} ${styles.format}`}
              >
                <svg viewBox={`0 0 ${side} ${side}`} aria-hidden="true">
                  <rect x={(side - width) / 2} y={(side - height) / 2} {...{ width, height }} />
                </svg>
                <span className={styles.name}>{name}</span>
                {size && <span className={styles.note}>{size}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      <Link href={to(flow.format ?? 'a4-portrait')} className={styles.next}>
        {say.next}
      </Link>
    </>
  );
}
