import type { ExportWarning } from '@mapstudio/core';
import type { ReactNode } from 'react';
import { printerWarnings } from '../texts/printer.ts';
import styles from './changed.module.css';

/** What the conversion for a printer changed in the file of a job. */
export default function Changed({ warnings }: { warnings: readonly ExportWarning[] }): ReactNode {
  return (
    <ul className={styles.warnings}>
      {warnings.map((warning) => (
        <li key={warning}>{printerWarnings[warning]}</li>
      ))}
    </ul>
  );
}
