import { type ReactNode, useMemo, useState } from 'react';
import {
  ComboBox as AriaComboBox,
  Button,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Text,
} from 'react-aria-components/ComboBox';
import styles from './ComboBox.module.css';

// More rows would hold the page at each letter, and nobody reads them.
const MAX_ROWS = 100;
// « emeraude » finds « Émeraude ».
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A list too long for a `Select`: what is typed filters it. */
export function ComboBox({
  label,
  value,
  options,
  onChange,
  none,
  more,
}: {
  label: string;
  // Null: nothing is chosen yet.
  value: string | null;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  /** Shown instead of an empty list. */
  none: string;
  /** Under the field, when the list is longer than what it shows. */
  more: (shown: number, count: number) => string;
}): ReactNode {
  // Null: the name of what is chosen.
  const [typed, setTyped] = useState<string | null>(null);
  const [isFocused, setFocused] = useState(false);
  const known = useMemo(
    () => options.map((option) => ({ ...option, plain: plain(option.label) })),
    [options],
  );
  const chosen = known.find((option) => option.value === value);
  const found = useMemo(() => {
    const words = plain(typed ?? '').trim();
    if (words) return known.filter((option) => option.plain.includes(words));
    // First, to be found again in a list that is cut.
    return chosen ? [chosen, ...known.filter((option) => option !== chosen)] : known;
  }, [known, chosen, typed]);
  const shown = found.slice(0, MAX_ROWS);
  return (
    <AriaComboBox
      className={`${styles.field}`}
      items={shown.map(({ value, label }) => ({ id: value, label }))}
      value={value}
      onChange={(key) => {
        // Null: its name is erased, to write another one.
        if (key === null) return;
        // The list closes when what is around it scrolls, by the click that brought the field into view for example.
        // What is being typed stays, and the list opens again.
        if (window.event?.type === 'scroll') return;
        setTyped(null);
        if (key !== value) onChange(`${key}`);
      }}
      inputValue={(isFocused ? typed : null) ?? chosen?.label ?? ''}
      onInputChange={(text) => setTyped(text === chosen?.label ? null : text)}
      // Left half written, the field says again what is chosen. Called again at some keys, while it keeps the focus.
      onFocusChange={(isFocused) => {
        setFocused(isFocused);
        if (!isFocused) setTyped(null);
      }}
      allowsEmptyCollection
    >
      <Label className={`${styles.label}`}>{label}</Label>
      <div className={`${styles.box}`}>
        <Input className={`${styles.input}`} />
        <Button className={`${styles.button}`}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4.5 6 8l3.5-3.5" />
          </svg>
        </Button>
      </div>
      <Text slot="description" className={`${styles.description}`}>
        {found.length > MAX_ROWS ? more(MAX_ROWS, found.length) : ''}
      </Text>
      <Popover className={`${styles.popover}`}>
        <ListBox
          className={`${styles.list}`}
          renderEmptyState={() => <div className={`${styles.none}`}>{none}</div>}
        >
          {({ label }: { label: string }) => (
            <ListBoxItem textValue={label} className={`${styles.option}`}>
              {label}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaComboBox>
  );
}
