import type { Indicator } from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type ReactNode, useId, useState } from 'react';
import { chartTexts as say } from '../texts/charts.ts';
import { texts } from '../texts.ts';
import { type Asked, obstacleTo, QUESTIONS } from './advice.ts';
import styles from './choices.module.css';
import { refOf } from './data-blocks.ts';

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
    <button
      type="button"
      className={`${styles.choice} ${picture === undefined ? '' : styles.form}`}
      aria-labelledby={`${id}-name`}
      aria-describedby={note ? `${id}-note` : undefined}
      aria-disabled={isRefused || undefined}
      aria-pressed={isChosen}
      onClick={() => isRefused || onChoose()}
    >
      {picture}
      <span id={`${id}-name`} className={styles.name}>
        {name}
      </span>
      {note && (
        <span id={`${id}-note`} className={styles.note}>
          {note}
        </span>
      )}
    </button>
  );
}

/** The first step of a new chart: what it should tell. Nothing is on the page until a question is chosen. */
export function QuestionPicker({
  indicators,
  onChoose,
  onCancel,
}: {
  indicators: readonly Indicator[];
  onChoose: (question: Asked, indicator: Indicator) => void;
  onCancel: () => void;
}): ReactNode {
  const id = useId();
  const [ref, setRef] = useState('');
  const indicator = indicators.find((one) => refOf(one) === ref) ?? indicators[0];
  if (!indicator) return null;
  return (
    <>
      <Select
        label={texts.blocks.fields.indicator}
        value={refOf(indicator)}
        options={indicators.map((one) => ({ value: refOf(one), label: one.name }))}
        onChange={setRef}
      />
      <h3 id={id} className={styles.label}>
        {say.choose}
      </h3>
      <ul className={styles.questions} aria-labelledby={id}>
        {QUESTIONS.map((question) => {
          const obstacle = obstacleTo(question, indicator);
          return (
            <li key={question}>
              <Choice
                name={say.questions[question]}
                note={obstacle ? say.obstacles[obstacle] : say.hints[question]}
                isRefused={obstacle !== null}
                onChoose={() => onChoose(question, indicator)}
              />
            </li>
          );
        })}
      </ul>
      <Button onPress={onCancel}>{say.cancel}</Button>
    </>
  );
}
