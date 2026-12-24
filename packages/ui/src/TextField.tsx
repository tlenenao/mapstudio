import type { ReactNode } from 'react';
import { TextField as AriaTextField, FieldError, Input, Label, Text } from 'react-aria-components/TextField';
import styles from './TextField.module.css';

export function TextField({
  label,
  description,
  error,
  onCommit,
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
  error?: string | null;
  description?: string;
}): ReactNode {
  return (
    <AriaTextField
      {...props}
      className={`${styles.field}`}
      isInvalid={Boolean(error)}
      validationBehavior="aria"
      onBlur={() => onCommit?.()}
      onKeyDown={(event) => {
        // While a character is being composed, Enter only accepts it.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) onCommit?.();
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
