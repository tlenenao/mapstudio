import { Button } from '@mapstudio/ui';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { helpTexts as say, type Topic } from '../texts/onboarding.ts';
import styles from './onboarding.module.css';
import { marksOf } from './steps.ts';
import { Tour } from './Tour.tsx';
import { goTo, useTour } from './tour.ts';

export type HelpProps = {
  trigger: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  onClose: () => void;
  username: string;
};
const isTopic = (mark: string): mark is Topic => Object.hasOwn(say.topics, mark);

/** A few words on one panel. */
export function HelpTopic({ topic }: { topic: Topic }): ReactNode {
  const [title, text] = say.topics[topic];
  return (
    <section>
      <h3>{title}</h3>
      <p>{text}</p>
    </section>
  );
}

/** What there is to say of what is on the screen now. The browser closes it: Escape, or a press beside. */
function Panel({ trigger, onClose }: Pick<HelpProps, 'trigger' | 'onClose'>) {
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [topics] = useState(() => marksOf().filter(isTopic));
  useEffect(() => {
    const element = panel.current;
    if (!element || !trigger.current) return;
    element.showPopover({ source: trigger.current });
    heading.current?.focus();
  }, [trigger]);
  return (
    <div
      ref={panel}
      popover="auto"
      role="dialog"
      aria-labelledby="help-title"
      className={styles.panel}
      onToggle={({ newState }) => newState === 'closed' && onClose()}
    >
      <h2 id="help-title" ref={heading} tabIndex={-1}>
        {say.title}
      </h2>
      {topics.map((topic) => (
        <HelpTopic key={topic} topic={topic} />
      ))}
      {topics.length === 0 && <p>{say.nothing}</p>}
      <div className={styles.actions}>
        <Button
          variant="primary"
          onPress={() => {
            panel.current?.hidePopover();
            goTo(0, true);
          }}
        >
          {say.start}
        </Button>
        <Button onPress={() => panel.current?.hidePopover()}>{say.close}</Button>
      </div>
    </div>
  );
}

export default function Help({ trigger, isOpen, onClose, username }: HelpProps): ReactNode {
  const step = useTour();
  return (
    <>
      {isOpen && <Panel {...{ trigger, onClose }} />}
      {step !== null && <Tour {...{ step, trigger, username }} />}
    </>
  );
}
