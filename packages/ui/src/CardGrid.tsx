import type { ReactNode } from 'react';
import { Checkbox } from 'react-aria-components/Checkbox';
import { GridList, GridListItem } from 'react-aria-components/GridList';
import styles from './CardGrid.module.css';

export type Card = {
  id: string;
  /** Its whole name for who does not see it. */
  label: string;
  /** Without it, it is not one of those to choose. */
  isChoosable: boolean;
  content: ReactNode;
};
/**
 * The arrows go from one to the next, in both directions; Space or a press chooses it, Enter opens it, Tab reaches its
 * buttons.
 */
export function CardGrid({
  label,
  items,
  chosen,
  onChoose,
  onOpen,
}: {
  label: string;
  items: readonly Card[];
  chosen: ReadonlySet<string>;
  onChoose: (chosen: ReadonlySet<string>) => void;
  onOpen: (id: string) => void;
}): ReactNode {
  return (
    // Enter opens, also once some are chosen: by itself, the grid would then choose this one.
    <div
      role="presentation"
      onKeyDownCapture={(event) => {
        const { target, key } = event;
        const id = target instanceof HTMLElement && target.role === 'row' ? target.dataset.key : undefined;
        if (key !== 'Enter' || id === undefined) return;
        event.stopPropagation();
        onOpen(id);
      }}
    >
      <GridList
        aria-label={label}
        className={`${styles.grid}`}
        layout="grid"
        keyboardNavigationBehavior="tab"
        selectionMode="multiple"
        selectedKeys={chosen}
        disabledKeys={items.flatMap(({ id, isChoosable }) => (isChoosable ? [] : [id]))}
        disabledBehavior="selection"
        // The choice of thirty cards is not lost with one key.
        escapeKeyBehavior="none"
        onSelectionChange={(keys) =>
          onChoose(
            keys === 'all'
              ? new Set(items.flatMap(({ id, isChoosable }) => (isChoosable ? [id] : [])))
              : new Set([...keys].map(String)),
          )
        }
      >
        {items.map((item) => (
          <GridListItem key={item.id} id={item.id} textValue={item.label} className={`${styles.card}`}>
            {/* Not a stop of Tab: Space on the card does the same. */}
            {item.isChoosable && (
              <Checkbox slot="selection" className={`${styles.box}`} excludeFromTabOrder />
            )}
            {item.content}
          </GridListItem>
        ))}
      </GridList>
    </div>
  );
}
