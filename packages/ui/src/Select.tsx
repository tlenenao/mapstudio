import type { ReactNode } from 'react';
import {
  Select as AriaSelect,
  Button,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  SelectValue,
  Text,
} from 'react-aria-components/Select';
import styles from './Select.module.css';

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  description,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; isDisabled?: boolean }[];
  onChange: (value: T) => void;
  // Why some options are disabled: they cannot be reached to say it. Empty when it may come later.
  description?: string;
}): ReactNode {
  return (
    <AriaSelect className={`${styles.field}`} value={value} onChange={(key) => onChange(key as T)}>
      <Label className={`${styles.label}`}>{label}</Label>
      <Button className={`${styles.button}`}>
        <SelectValue />
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" />
        </svg>
      </Button>
      {description !== undefined && (
        <Text slot="description" className={`${styles.description}`}>
          {description}
        </Text>
      )}
      <Popover className={`${styles.popover}`}>
        <ListBox className={`${styles.list}`}>
          {options.map((option) => (
            <ListBoxItem
              key={option.value}
              id={option.value}
              isDisabled={option.isDisabled ?? false}
              className={`${styles.option}`}
            >
              {option.label}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}
