import type { PageTheme } from '@mapstudio/core';
import { type ReactNode, useId } from 'react';
import { advancedTexts } from '../texts/map-advanced.ts';
import styles from './map-panel.module.css';
import { Color } from './StyleFields.tsx';

/** One colour: any of them, or one of the charter where the deployment asks for it. */
export function Paint({
  label,
  value,
  isFree,
  theme: { colors, series, neutrals },
  onChange,
}: {
  label: string;
  value: string;
  isFree: boolean;
  theme: PageTheme;
  onChange: (hex: string) => void;
}): ReactNode {
  const name = useId();
  if (isFree) return <Color {...{ label, value, onChange }} />;
  const all = new Set([
    colors.text,
    colors.background,
    colors.primary,
    colors.accent,
    ...series,
    ...neutrals,
  ]);
  return (
    <fieldset className={styles.swatches}>
      <legend>{label}</legend>
      {[...all].map((hex, i) => (
        <input
          key={hex}
          type="radio"
          name={name}
          aria-label={advancedTexts.charter(i + 1)}
          checked={hex.toLowerCase() === value.toLowerCase()}
          onChange={() => onChange(hex)}
          style={{ background: hex }}
        />
      ))}
    </fieldset>
  );
}
