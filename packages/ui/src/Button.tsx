import type { ReactNode, Ref } from 'react';
import { Button as AriaButton } from 'react-aria-components/Button';
import styles from './Button.module.css';

export function Button({
  variant = 'plain',
  ...props
}: {
  children: ReactNode;
  onPress: () => void;
  variant?: 'primary' | 'plain' | 'danger';
  isDisabled?: boolean;
  'aria-label'?: string;
  ref?: Ref<HTMLButtonElement>;
}): ReactNode {
  return <AriaButton {...props} className={`${styles.button} ${styles[variant]}`} />;
}
