import { Button } from '@mapstudio/ui';
import { type ReactNode, useId, useState } from 'react';
import { advancedTexts } from '../texts/map-advanced.ts';
import { readExpert } from './expert.ts';
import styles from './map-panel.module.css';
import type { MapSection } from './section.ts';

const say = advancedTexts.expert;
/** The drawing of a layer, as a text. Nothing changes before the button. */
export function ExpertJson({ layer, chosen, judge, onChange }: MapSection): ReactNode {
  const id = useId();
  const renderer = layer?.style?.renderer;
  const now = renderer ? JSON.stringify(renderer, null, 2) : '';
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null);
  const [refused, setRefused] = useState<{ all: readonly string[]; over: string } | null>(null);
  const [applied, setApplied] = useState<{ ignored: readonly string[]; over: string } | null>(null);
  // Once the drawing changes, here or by an undo, that one is shown.
  const text = typed?.over === now ? typed.text : now;
  const refusals = refused?.over === now ? refused.all : [];
  const apply = () => {
    const read = readExpert(text, chosen, (setting) => judge({ style: setting.style }));
    setRefused('refusals' in read ? { all: read.refusals, over: now } : null);
    setApplied(null);
    if ('refusals' in read) return;
    const isKept = onChange(say.step, (setting) => {
      setting.style = { from: null, spec: null, renderer: read.renderer, edited: false };
    });
    if (!isKept) return;
    setTyped(null);
    setApplied({ ignored: read.ignored, over: JSON.stringify(read.renderer, null, 2) });
  };
  return (
    <div className={styles.json}>
      <label htmlFor={id}>{say.text}</label>
      <textarea
        id={id}
        value={text}
        spellCheck={false}
        aria-describedby={`${id}-help ${id}-error`}
        aria-invalid={refusals.length > 0}
        onChange={({ target }) => {
          setTyped({ text: target.value, over: now });
          setRefused(null);
          setApplied(null);
        }}
      />
      <p id={`${id}-help`}>{say.help}</p>
      <div id={`${id}-error`} role="alert">
        {refusals.length > 0 && (
          <div className={styles.alert}>
            <p>{say.refused}</p>
            <ul>
              {refusals.map((refusal, i) => (
                <li key={i}>{refusal}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <Button onPress={apply}>{say.apply}</Button>
      <p role="status">{applied?.over === now && say.applied(applied.ignored)}</p>
    </div>
  );
}
