import { TextField } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { decimal, numberIn } from '../numbers.ts';
import { panelTexts } from '../texts/map-panel.ts';

/** Written once the person leaves the field or presses Enter: each letter would draw the map again. */
export function Committed({
  label,
  value,
  check,
  onCommit,
  description,
}: {
  label: string;
  value: string;
  /** Why this is refused, or null. */
  check: (text: string) => string | null;
  onCommit: (text: string) => void;
  description?: string;
}): ReactNode {
  const [over, setOver] = useState(value);
  const [typed, setTyped] = useState<string | null>(null);
  // Once the value changes, here or by an undo, that one is shown.
  if (over !== value) {
    setOver(value);
    setTyped(null);
  }
  const text = typed ?? value;
  const error = text === value ? null : check(text);
  return (
    <TextField
      label={label}
      value={text}
      error={error}
      {...(description !== undefined && { description })}
      onChange={setTyped}
      {...(text !== value && { onCancel: () => setTyped(null) })}
      onCommit={() => {
        if (text !== value && error === null) onCommit(text);
      }}
    />
  );
}

/** `says`: when it is out of its limits. Both are included, unless `isInside` says otherwise. */
export function NumberField({
  label,
  value,
  min,
  max,
  onCommit,
  says = panelTexts.settings.number,
  isInside = (number) => number >= min && number <= max,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  says?: (min: string, max: string) => string;
  isInside?: (value: number) => boolean;
}): ReactNode {
  return (
    <Committed
      label={label}
      value={decimal(value)}
      check={(text) => {
        const number = numberIn(text);
        return number !== null && isInside(number) ? null : says(decimal(min), decimal(max));
      }}
      onCommit={(text) => onCommit(numberIn(text) as number)}
    />
  );
}
