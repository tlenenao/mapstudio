import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { texts } from '../texts.ts';
import { buttonsIn, type CommandEntry, commandsFor, type PaletteContext } from './commands.ts';
import styles from './palette.module.css';

/** What is typed can also be a request to the assistant. */
export type Asking = {
  /** Null: nothing is typed. */
  entryOf: (typed: string) => CommandEntry | null;
  /** What the request is about. Null: nothing is chosen. */
  about: string | null;
};

const { commands: say } = texts.editor;

/** The commands of the page, by their name. A native dialog: it keeps the focus, and gives it back where it was. */
export function Palette({
  context,
  asking,
  onClose,
}: {
  context: PaletteContext;
  /** Null: the assistant is off. */
  asking: Asking | null;
  onClose: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const [buttons] = useState(() => buttonsIn(document));
  // Of the text being typed. The browser gives it the focus back, not its caret: the next keys would be lost.
  const caret = useRef<Range | null>(null);
  useEffect(() => {
    const now = getSelection();
    caret.current = now?.rangeCount ? now.getRangeAt(0).cloneRange() : null;
    dialog.current?.showModal();
  }, []);
  const { store } = context;
  // A proposal that comes meanwhile takes the focus, and lets nothing be done.
  useEffect(() => store.subscribe(({ isHeld }) => isHeld && dialog.current?.close()), [store]);
  const leave = () => {
    const here = document.activeElement as HTMLElement;
    const { current: range } = caret;
    if (range && here.isContentEditable && here.contains(range.startContainer)) {
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }
    onClose();
  };
  useEffect(() => {
    // In braces: a recent browser gives a promise back, which React would call as a cleanup.
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const ask = asking?.entryOf(typed);
  const rows = [...commandsFor(typed.trim(), context, buttons), ...(ask ? [ask] : [])];
  const choose = (entry: CommandEntry | undefined) => {
    if (!entry) return;
    // First, for the focus: the command may put it elsewhere.
    dialog.current?.close();
    entry.run(context);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: beside it, a click closes it; Escape does it already.
    <dialog
      ref={dialog}
      aria-label={say.title}
      className={styles.palette}
      onClose={leave}
      onClick={({ target, currentTarget }) => target === currentTarget && currentTarget.close()}
    >
      <div className={styles.content}>
        <input
          role="combobox"
          aria-label={say.title}
          aria-expanded="true"
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={rows[at] && `${id}-${at}`}
          autoComplete="off"
          placeholder={asking ? say.typeOrAsk : say.type}
          value={typed}
          onChange={({ target }) => {
            setTyped(target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step) setAt((at + step + rows.length) % Math.max(rows.length, 1));
            else if (event.key === 'Enter') choose(rows[at]);
            else return;
            event.preventDefault();
          }}
        />
        {asking?.about && <p>{asking.about}</p>}
        <div ref={list} role="listbox" id={id} aria-label={say.list} className={styles.list}>
          {rows.map((entry, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field has the focus, and the keys.
            <div
              key={entry.id}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              className={styles.row}
              onClick={() => choose(entry)}
            >
              <span>{entry.label}</span>
              {entry.keys && <kbd>{entry.keys}</kbd>}
            </div>
          ))}
        </div>
        <p role="status">{rows.length === 0 && say.none}</p>
      </div>
    </dialog>
  );
}
