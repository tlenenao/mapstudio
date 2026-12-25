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
  'aria-haspopup'?: 'menu';
  'aria-expanded'?: boolean;
  ref?: Ref<HTMLButtonElement>;
}): ReactNode {
  return <AriaButton {...props} className={`${styles.button} ${styles[variant]}`} />;
}
