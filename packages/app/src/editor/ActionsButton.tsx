import { Button } from '@mapstudio/ui';
import { type ReactNode, useRef, useState } from 'react';
import { texts } from '../texts.ts';
import type { ActionProps, default as ActionsMenuComponent } from './ActionsMenu.tsx';
import styles from './editor.module.css';

/** All that the first load of the editor holds of the actions: the menu and each panel come on demand. */
export function ActionsButton(props: Omit<ActionProps, 'onClose'>): ReactNode {
  const trigger = useRef<HTMLButtonElement>(null);
  const [Menu, setMenu] = useState<typeof ActionsMenuComponent | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState('');
  const open = async () => {
    setMessage('');
    if (isOpen) return setIsOpen(false);
    try {
      // Awaited alone: Vite takes a `.then()` into what it wraps, which would not hear that a style failed.
      const loaded = await import('./ActionsMenu.tsx');
      setMenu(() => loaded.default);
      setIsOpen(true);
    } catch {
      setMessage(texts.editor.menuNotLoaded);
    }
  };
  return (
    <div className={styles.actions} data-commands="">
      <p role="status">{message}</p>
      <Button ref={trigger} aria-haspopup="menu" aria-expanded={isOpen} onPress={() => void open()}>
        {texts.editor.menu}
      </Button>
      {Menu && <Menu {...props} {...{ trigger, isOpen }} onOpenChange={setIsOpen} onMessage={setMessage} />}
    </div>
  );
}
