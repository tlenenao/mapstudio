import { type ReactNode, useId, useRef } from 'react';
import styles from './TextField.module.css';

/** The one of the browser, as for `Select`. */
export function TextField({
  label,
  value,
  onChange,
  onCommit,
  onCancel,
  error,
  description,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
  /** Escape gives back what was there. Absent: there is nothing to give back. */
  onCancel?: () => void;
  error?: string | null;
  // Empty when it may come later.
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
  const id = useId();
  const described = [description !== undefined && `${id}-description`, error && `${id}-error`].filter(
    Boolean,
  );
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={({ target }) => {
          edited.current = true;
          onChange(target.value);
        }}
        className={styles.input}
        {...(error && { 'aria-invalid': true })}
        {...(described.length > 0 && { 'aria-describedby': described.join(' ') })}
        onBlur={commit}
        onKeyDown={(event) => {
          // While a character is being composed, Enter only accepts it.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
          // What is typed is for the field alone: elsewhere, Delete or an arrow would act on the page. But Escape closes
          // the dialog around it.
          if (event.key !== 'Escape') event.stopPropagation();
          else if (onCancel && !event.nativeEvent.isComposing) {
            event.stopPropagation();
            edited.current = false;
            onCancel();
          }
        }}
      />
      {description !== undefined && (
        <span id={`${id}-description`} className={styles.description}>
          {description}
        </span>
      )}
      <div aria-live="polite">
        {error && (
          <span id={`${id}-error`} className={styles.error}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
