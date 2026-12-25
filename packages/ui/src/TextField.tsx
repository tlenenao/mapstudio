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
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
  error?: string | null;
  // Empty when it may come later: one that is added is not tied to the field.
  description?: string;
  type?: 'text' | 'date';
}): ReactNode {
  // Whether the person typed since the last commit. Not the value: the parent may change it meanwhile.
  const edited = useRef(false);
  const commit = () => {
    if (!edited.current) return;
    edited.current = false;
    onCommit?.();
  };
  return (
    <AriaTextField
      type={type}
      value={value}
      onChange={(next) => {
        edited.current = true;
        onChange(next);
      }}
      className={`${styles.field}`}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      onBlur={commit}
      onKeyDown={(event) => {
        // While a character is being composed, Enter only accepts it.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
        // React Aria keeps every key heard here: the dialog around would not close.
        if (event.key === 'Escape') event.continuePropagation();
      }}
    >
      <Label className={`${styles.label}`}>{label}</Label>
      <Input className={`${styles.input}`} />
      {description !== undefined && (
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
