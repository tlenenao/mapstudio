import { type ReactNode, useId } from 'react';
import styles from './choices.module.css';

/** Can be reached, to say why, but does nothing: a disabled button would be silent. */
export function Choice({
  name,
  note,
  isRefused,
  isChosen,
  onChoose,
  picture,
}: {
  name: string;
  note: string;
  isRefused: boolean;
  isChosen?: boolean;
  onChoose: () => void;
  picture?: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    // The button covers all of it, and is only called by its name.
    <div className={`${styles.choice} ${picture === undefined ? '' : styles.form}`}>
      {picture}
      <button
        type="button"
        className={styles.name}
        aria-describedby={note ? id : undefined}
        aria-disabled={isRefused || undefined}
        aria-pressed={isChosen}
        onClick={() => isRefused || onChoose()}
      >
        {name}
      </button>
      {note && (
        <span id={id} className={styles.note}>
          {note}
        </span>
      )}
    </div>
  );
}
