import { type ReactNode, useRef } from 'react';
import { TextField as AriaTextField, FieldError, Input, Label, Text } from 'react-aria-components/TextField';
import styles from './TextField.module.css';

export function TextField({
  label,
  value,
  onChange,
  onCommit,
  error,
  description,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
  error?: string | null;
  description?: string;
}): ReactNode {
  // At the focus, then at each commit.
  const committed = useRef(value);
  const commit = () => {
    if (value === committed.current) return;
    committed.current = value;
    onCommit?.();
  };
  return (
    <AriaTextField
      value={value}
      onChange={onChange}
      className={`${styles.field}`}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      onFocus={() => {
        committed.current = value;
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        // While a character is being composed, Enter only accepts it.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
      }}
    >
      <Label className={`${styles.label}`}>{label}</Label>
      <Input className={`${styles.input}`} />
      {description && (
        <Text slot="description" className={`${styles.description}`}>
          {description}
        </Text>
      )}
      <div aria-live="polite">
        <FieldError className={`${styles.error}`}>{error}</FieldError>
      </div>
    </AriaTextField>
  );
}
