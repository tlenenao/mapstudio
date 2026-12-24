import type { ReactNode } from 'react';
import { Toolbar as AriaToolbar } from 'react-aria-components/Toolbar';
import styles from './Toolbar.module.css';

export function Toolbar({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <AriaToolbar aria-label={label} className={`${styles.toolbar}`}>
      {children}
    </AriaToolbar>
  );
}
