import type { ReactNode } from 'react';
import styles from './Banner.module.css';

export function Banner({
  tone,
  children,
  action,
}: {
  tone: 'info' | 'warning' | 'error';
  children: ReactNode;
  action?: ReactNode;
}): ReactNode {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`${styles.banner} ${styles[tone]}`}>
      <div>{children}</div>
      {action}
    </div>
  );
}
