import type { ReactNode, RefObject } from 'react';
import { Menu as AriaMenu, MenuItem, Popover } from 'react-aria-components/Menu';
import styles from './Menu.module.css';

/** Opened by a button of the page, which can then load it on demand: `trigger`. It gives the focus back to it. */
export function Menu<T extends string>({
  label,
  trigger,
  isOpen,
  onOpenChange,
  items,
  onAction,
}: {
  label: string;
  trigger: RefObject<HTMLElement | null>;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  items: readonly { id: T; label: string }[];
  onAction: (id: T) => void;
}): ReactNode {
  return (
    <Popover
      triggerRef={trigger}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      placement="bottom end"
      className={`${styles.popover}`}
    >
      <AriaMenu
        aria-label={label}
        autoFocus="first"
        className={`${styles.menu}`}
        onAction={(key) => onAction(key as T)}
        onClose={() => onOpenChange(false)}
      >
        {items.map((item) => (
          <MenuItem key={item.id} id={item.id} className={`${styles.item}`}>
            {item.label}
          </MenuItem>
        ))}
      </AriaMenu>
    </Popover>
  );
}
