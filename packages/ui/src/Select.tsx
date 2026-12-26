import { type ReactNode, useId } from 'react';
import styles from './Select.module.css';

/** The one of the browser, whose list the style sheet draws: its keys, its touch and its names cost no code. */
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
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select
        id={id}
        className={styles.select}
        value={value}
        // The keys of the open list are for it alone: Escape would close the dialog around it too.
        onKeyDown={(event) => {
          if (CSS.supports('selector(:open)') && event.currentTarget.matches(':open'))
            event.stopPropagation();
        }}
        onChange={({ target }) => onChange(target.value as T)}
        {...(description && { 'aria-describedby': `${id}-description` })}
      >
        {/* Otherwise the browser would show the first option, as if it were the value. */}
        {!options.some((option) => option.value === value) && (
          <option value={value} hidden>
            Aucun choix
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.isDisabled ?? false}>
            {option.label}
          </option>
        ))}
      </select>
      {description && (
        <span id={`${id}-description`} className={styles.description}>
          {description}
        </span>
      )}
    </div>
  );
}
