import type { ReactNode } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from 'react-aria-components/Modal';
import styles from './Dialog.module.css';

export function Dialog({
  title,
  isOpen,
  isWide = false,
  onClose,
  children,
  actions,
}: {
  title: string;
  isOpen: boolean;
  /** For what has columns. `full`: nearly the whole window. */
  isWide?: boolean | 'full';
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
}): ReactNode {
  return (
    <ModalOverlay
      className={`${styles.overlay}`}
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal
        className={`${styles.modal} ${isWide ? styles.wide : ''} ${isWide === 'full' ? styles.full : ''}`}
      >
        <AriaDialog className={`${styles.dialog}`}>
          <Heading slot="title" className={`${styles.title}`}>
            {title}
          </Heading>
          <div>{children}</div>
          <div className={styles.actions}>{actions}</div>
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
