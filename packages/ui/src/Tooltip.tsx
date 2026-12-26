import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import type { Button } from './Button.tsx';
import styles from './Tooltip.module.css';

// In milliseconds. The first one waits under the pointer, and the next ones come at once.
const WAIT = 1500;
const STAY = 500;
let isWarmUntil = 0;
// One at a time.
let closeCurrent: (() => void) | null = null;
// A button that comes under a still pointer, while the person works with the keyboard, is not pointed at.
let isPointing = true;
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => (isPointing = false), true);
  for (const type of ['pointerdown', 'pointermove'])
    document.addEventListener(type, () => (isPointing = true), true);
}

// Not the one of React Aria, as heavy as the rest of the bar: the browser places this one itself, above everything. It
// comes and goes as the other did.
export function Tooltip({
  text,
  shortcut,
  children,
}: {
  text: string;
  shortcut?: string;
  children: ReactElement<ComponentProps<typeof Button>>;
}): ReactNode {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<Element>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [{ open, close, enter, leave }] = useState(() => {
    const later = (act: () => void, delay: number) => {
      clearTimeout(timer.current);
      timer.current = window.setTimeout(act, delay);
    };
    const close = () => {
      clearTimeout(timer.current);
      setIsOpen(false);
      if (closeCurrent !== close) return;
      closeCurrent = null;
      isWarmUntil = Date.now() + STAY;
    };
    const open = () => {
      clearTimeout(timer.current);
      if (closeCurrent !== close) closeCurrent?.();
      closeCurrent = close;
      setIsOpen(true);
    };
    const enter = () => {
      if (closeCurrent || Date.now() < isWarmUntil) open();
      else later(open, WAIT);
    };
    // The pointer has the time to go over the text.
    const leave = () => later(close, STAY);
    return { open, close, enter, leave };
  });
  useEffect(() => close, [close]);
  useLayoutEffect(() => {
    if (!isOpen) return;
    bubble.current?.showPopover({ source: button.current as HTMLElement });
    const onKeyDown = (event: KeyboardEvent) => {
      const isEscape = event.key === 'Escape';
      // Only this closes, and not what is behind.
      if (isEscape) event.stopPropagation();
      if (isEscape || button.current?.contains(event.target as Node)) close();
    };
    const onScroll = ({ target }: Event) => (target as Node).contains(button.current) && close();
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen, close]);
  return (
    <>
      {cloneElement(children, {
        ...(isOpen && { 'aria-describedby': id }),
        onHoverStart: ({ target }) => {
          if (!isPointing) return;
          button.current = target;
          enter();
        },
        onHoverEnd: leave,
        onPressStart: close,
        onFocus: ({ target }) => {
          if (!target.matches(':focus-visible')) return;
          button.current = target;
          open();
        },
        onBlur: close,
      })}
      {isOpen &&
        createPortal(
          <div
            ref={bubble}
            id={id}
            role="tooltip"
            popover="manual"
            className={styles.tooltip}
            onPointerEnter={open}
            onPointerLeave={leave}
          >
            {text}
            {shortcut && (
              <>
                {' '}
                <kbd className={styles.shortcut}>{shortcut}</kbd>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
