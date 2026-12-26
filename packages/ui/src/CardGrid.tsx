import { memo, type ReactNode, useMemo } from 'react';
import { ButtonContext } from 'react-aria-components/Button';
import { CheckboxContext } from 'react-aria-components/Checkbox';
import { GridList, GridListItem } from 'react-aria-components/GridList';
import { useSlottedContext } from 'react-aria-components/slots';
import styles from './CardGrid.module.css';

/** Drawn again only when it is another object. */
export type Card = {
  id: string;
  /** Its whole name for who does not see it. */
  label: string;
  /** Without it, it is not one of those to choose. */
  isChoosable: boolean;
  content: ReactNode;
};
/**
 * At each focus and each choice, the list draws every card again: a box of the browser costs nothing then. A pointer goes
 * through it to the card, which chooses; this is for a screen reader. Not a stop of Tab: Space on the card does the same.
 */
function Box(): ReactNode {
  const given = useSlottedContext(CheckboxContext, 'selection');
  return (
    <input
      type="checkbox"
      className={styles.box}
      tabIndex={-1}
      id={given?.id}
      aria-label={given?.['aria-label']}
      aria-labelledby={given?.['aria-labelledby']}
      checked={given?.isSelected ?? false}
      disabled={given?.isDisabled}
      onChange={({ target }) => given?.onChange?.(target.checked)}
      // Otherwise the card would undo it.
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.key === ' ' && event.stopPropagation()}
    />
  );
}
/** Drawn again only when the item is another, whatever the list gives to its buttons. */
const Content = memo(function Content({ children }: { children: ReactNode }): ReactNode {
  return <ButtonContext value={null}>{children}</ButtonContext>;
});
// Outside, so that it stays the same: the list only draws again the cards that are others.
const drawn = (item: Card) => (
  <GridListItem id={item.id} textValue={item.label} className={`${styles.card}`}>
    {item.isChoosable && <Box />}
    <Content>{item.content}</Content>
  </GridListItem>
);

/**
 * The arrows go from one to the next, in both directions; Space or a press chooses it, Enter opens it, Tab reaches its
 * buttons. With the same properties, nothing is drawn again: whoever gives functions keeps them.
 */
export const CardGrid = memo(function CardGrid({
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
  const disabled = useMemo(() => items.flatMap(({ id, isChoosable }) => (isChoosable ? [] : [id])), [items]);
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
        items={items}
        disabledKeys={disabled}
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
        {drawn}
      </GridList>
    </div>
  );
});
