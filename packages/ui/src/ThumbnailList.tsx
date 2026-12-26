import type { ReactNode } from 'react';
import { ListBox, ListBoxItem } from 'react-aria-components/ListBox';
import styles from './ThumbnailList.module.css';

/** One of them is always chosen, with the arrows too. */
export function ThumbnailList({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  // `label` is its whole name, `mark` what is seen of it: neither the mark nor the picture is read.
  items: readonly { value: string; label: string; mark: string; picture: ReactNode }[];
  onChange: (value: string) => void;
}): ReactNode {
  return (
    <ListBox
      aria-label={label}
      className={`${styles.list}`}
      orientation="horizontal"
      selectionMode="single"
      selectionBehavior="replace"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const [key] = keys;
        if (key !== undefined) onChange(`${key}`);
      }}
    >
      {items.map((item) => (
        <ListBoxItem key={item.value} id={item.value} textValue={item.label} className={`${styles.item}`}>
          <div aria-hidden="true" inert>
            {item.picture}
            {item.mark}
          </div>
          <span className={`${styles.name}`}>{item.label}</span>
        </ListBoxItem>
      ))}
    </ListBox>
  );
}
