import { Button } from '@mapstudio/ui';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tourTexts as say } from '../texts/onboarding.ts';
import styles from './onboarding.module.css';
import { isThere, marksOf, type Shown, STEPS, stepFrom } from './steps.ts';
import { endTour, goTo, takeAsked } from './tour.ts';

/** What has its own use for Escape. */
const KEEPS_ESCAPE =
  'input, select, textarea, [contenteditable], dialog, [role=dialog], [role=menu], [data-frame]';

type TourProps = { step: number; trigger: RefObject<HTMLButtonElement | null>; username: string };

/** The step that is on the screen, as the screen changes. Null: none. Undefined: not known, or under a dialog. */
function useShown({ step, trigger }: TourProps): { shown: Shown | null | undefined; isReader: boolean } {
  const [shown, setShown] = useState<Shown | null>();
  const [isReader, setIsReader] = useState(false);
  useLayoutEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const isCovered =
        !trigger.current || !isThere(trigger.current) || document.querySelector('dialog[open]');
      const next = isCovered ? undefined : stepFrom(step);
      // Asked where nothing can take it: a later screen keeps its focus.
      if (!next) takeAsked();
      setIsReader(marksOf().includes('reader'));
      setShown((old) => (old && next && old.anchor === next.anchor && old.index === next.index ? old : next));
    };
    look();
    // Once for each image: a page that is drawn changes many times.
    const observer = new MutationObserver(() => {
      frame ||= requestAnimationFrame(look);
    });
    observer.observe(document.body, {
      ...{ subtree: true, childList: true },
      attributeFilter: ['inert', 'aria-hidden', 'data-tour', 'open'],
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [step, trigger]);
  return { shown: shown && shown.index < step ? undefined : shown, isReader };
}

/** Beside what it speaks of, and never in its way: the page stays usable. */
export function Tour(props: TourProps): ReactNode {
  const { step, trigger, username } = props;
  const bubble = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const { shown, isReader } = useShown(props);
  const waiting = isReader ? say.waitingReader : say.waiting;
  // Of what came by itself. The focus tells the others.
  const [told, setTold] = useState('');
  const id = shown && STEPS[shown.index];

  useLayoutEffect(() => {
    if (shown === null) setTold(waiting);
  }, [shown, waiting]);
  useLayoutEffect(() => {
    const element = bubble.current;
    if (!element || !shown) return;
    const { anchor, index } = shown;
    const isAsked = takeAsked();
    if (isAsked) anchor.scrollIntoView({ block: 'nearest' });
    element.showPopover({ source: anchor });
    if (isAsked) next.current?.focus();
    const [title, text] = say.steps[STEPS[index] as (typeof STEPS)[number]];
    setTold(isAsked ? '' : `${say.count(index + 1)}. ${title}. ${text}`);
    anchor.setAttribute('data-tour-shown', STEPS[index] ?? '');
    return () => {
      anchor.removeAttribute('data-tour-shown');
      element.hidePopover();
    };
  }, [shown]);
  // What is behind does not come back.
  useEffect(() => {
    if (shown && shown.index > step) goTo(shown.index, false);
  }, [shown, step]);

  const quit = () => {
    const hadFocus = document.activeElement?.closest('[data-tour-bubble]');
    endTour(username);
    if (hadFocus) trigger.current?.focus();
  };
  // Hidden, it takes no key.
  const leave = useRef<() => void>(undefined);
  leave.current = shown === undefined ? undefined : quit;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as Element;
      if (target.closest('[data-tour-bubble]') || !target.closest(KEEPS_ESCAPE)) leave.current?.();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, []);

  const goOn = () => {
    if (!shown || shown.index === STEPS.length - 1) return quit();
    const { index, anchor } = shown;
    const isNext = stepFrom(index + 1) !== null;
    // The next one is on another screen: here is what leads to it.
    if (!isNext) (anchor.matches('button') ? anchor : anchor.querySelector('button'))?.focus();
    goTo(index + 1, isNext);
  };
  return (
    <>
      <div
        // Another place to find for each one: the browser keeps to the last that had room.
        key={id}
        ref={bubble}
        popover="manual"
        role="dialog"
        aria-label={shown ? `${say.title}, ${say.count(shown.index + 1)}` : say.title}
        aria-describedby="tour-text"
        className={styles.bubble}
        data-tour-bubble
      >
        {shown && id && (
          <>
            <p className={styles.count}>{say.count(shown.index + 1)}</p>
            <div id="tour-text">
              <h2>{say.steps[id][0]}</h2>
              <p>{say.steps[id][1]}</p>
            </div>
          </>
        )}
        <div className={styles.actions}>
          <Button ref={next} variant="primary" onPress={goOn}>
            {id === STEPS.at(-1) ? say.finish : say.next}
          </Button>
          <Button onPress={quit}>{say.quit}</Button>
        </div>
      </div>
      {shown === null && (
        <section aria-label={say.title} className={styles.waiting} data-tour-bubble>
          <p>{waiting}</p>
          <Button onPress={quit}>{say.quit}</Button>
        </section>
      )}
      <span role="status" className={styles.told}>
        {told}
      </span>
    </>
  );
}
