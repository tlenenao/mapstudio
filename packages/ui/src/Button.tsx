import type { ReactNode, Ref } from 'react';
import { Button as AriaButton, type ButtonProps } from 'react-aria-components/Button';
import styles from './Button.module.css';

export function Button({
  variant = 'plain',
  ...props
}: {
  children: ReactNode;
  /** Without one, `type` sends the form around. */
  onPress?: () => void;
  type?: 'submit';
  variant?: 'primary' | 'plain' | 'danger';
  isDisabled?: boolean;
  'aria-label'?: string;
  'aria-haspopup'?: 'menu';
  'aria-expanded'?: boolean;
  'aria-pressed'?: boolean;
  ref?: Ref<HTMLButtonElement>;
} & Pick<
  // For its tooltip.
  ButtonProps,
  'aria-describedby' | 'onHoverStart' | 'onHoverEnd' | 'onPressStart' | 'onFocus' | 'onBlur'
>): ReactNode {
  return <AriaButton {...props} className={`${styles.button} ${styles[variant]}`} />;
}
