import type { ReactElement, ReactNode } from 'react';
import { Tooltip as AriaTooltip, TooltipTrigger } from 'react-aria-components/Tooltip';
import styles from './Tooltip.module.css';

export function Tooltip({
  text,
  shortcut,
  children,
}: {
  text: string;
  shortcut?: string;
  children: ReactElement;
}): ReactNode {
  return (
    <TooltipTrigger>
      {children}
      <AriaTooltip className={`${styles.tooltip}`} offset={6}>
        {text}
        {shortcut && (
          <>
            {' '}
            <kbd className={styles.shortcut}>{shortcut}</kbd>
          </>
        )}
      </AriaTooltip>
    </TooltipTrigger>
  );
}
