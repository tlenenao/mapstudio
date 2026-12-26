import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef } from 'react';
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
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(() => {});
  close.current = () => onOpenChange(false);
  useEffect(() => {
    const [element, source] = [menu.current, trigger.current];
    if (!isOpen || !element || !source) return;
    // Over everything, and placed from its button by the style sheet.
    element.showPopover({ source });
    (element.firstElementChild as HTMLElement | null)?.focus();
    // Its button closes it by itself.
    const press = ({ target }: Event) => {
      if (!element.contains(target as Node) && !source.contains(target as Node)) close.current();
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, [isOpen, trigger]);
  if (!isOpen) return null;

  const leave = () => {
    trigger.current?.focus();
    onOpenChange(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    // From its button, the focus goes on to the next field.
    if (key === 'Tab') return leave();
    const all = [...event.currentTarget.children] as HTMLElement[];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const letter = key.toLowerCase();
    const to = {
      ArrowDown: () => all[(at + 1) % all.length],
      ArrowUp: () => all.at(at - 1),
      Home: () => all[0],
      End: () => all.at(-1),
    }[key];
    const next = to
      ? to()
      : key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
        ? [...all.slice(at + 1), ...all].find((one) => one.textContent.toLowerCase().startsWith(letter))
        : undefined;
    if (key === 'Escape') leave();
    else if (!next) return;
    else next.focus();
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      ref={menu}
      popover="manual"
      role="menu"
      aria-label={label}
      className={styles.menu}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={styles.item}
          onClick={() => {
            leave();
            onAction(item.id);
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
