import { type ComputedDocument, type ComputedPage, convert, FORMATS, MAX_PAGES } from '@mapstudio/core';
import { Button, ThumbnailList, Toolbar, Tooltip } from '@mapstudio/ui';
import { type KeyboardEvent, memo, type ReactNode, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import type { Composition } from '../page/compose.ts';
import { PageView } from '../page/PageView.tsx';
import { pagesTexts as say } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import styles from './pages.module.css';
import { addPage, duplicatePage, movePage, removePage } from './pages.ts';
import type { EditorStore } from './store.ts';

const HEIGHT_PX = 64;
type Pictured = { page: ComputedPage; document: ComputedDocument };
/** The page as it was composed. A page that did not change is the same object. */
const Picture = memo(
  function Picture({ page, document }: Pictured) {
    const { width, height } = FORMATS[page.format];
    const scale = HEIGHT_PX / convert(height, 'mm', 'px');
    return (
      <div
        className={styles.picture}
        style={{ width: convert(width, 'mm', 'px') * scale, height: HEIGHT_PX }}
      >
        <div className={styles.small} style={{ transform: `scale(${scale})` }}>
          <PageView page={page} document={document} edges="trim" />
        </div>
      </div>
    );
  },
  (a, b) => a.page === b.page && a.document.theme === b.document.theme,
);

/** The thumbnail of the page shown gets the focus. False: it is not there. */
export function focusShown(bar: HTMLElement | null): boolean {
  const option = bar?.isConnected && bar.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
  if (option) option.focus();
  return !!option;
}

/** Under the page, once there are several. */
export function PagesBar({
  store,
  composition,
  announce,
  onAlone,
}: {
  store: EditorStore;
  composition: Composition;
  announce: (text: string) => void;
  // One page is left: the bar goes away with the focus that it had.
  onAlone: () => void;
}): ReactNode {
  const { pages } = useStore(store, ({ history }) => history.definition);
  const page = useStore(store, (state) => state.page);
  const readOnly = useStore(store, (state) => state.readOnly);
  const bar = useRef<HTMLElement>(null);
  const shown = pages[page];
  if (pages.length < 2 || !shown) return null;
  const { change, setPage } = store.getState();

  // The focus stays in the bar: a button that goes out under it would lose it.
  const act = (action: () => void, told = '') => {
    try {
      flushSync(action);
    } catch {
      // Over a limit of the definition.
      announce(say.tooHeavy);
      return;
    }
    const { page, history } = store.getState();
    const count = history.definition.pages.length;
    announce([told, say.place(page + 1, count)].filter(Boolean).join('. '));
    if (count < 2) onAlone();
    else focusShown(bar.current);
  };
  const newId = () => crypto.randomUUID();
  const move = (by: 1 | -1, at = page) => {
    if (pages[at + by]) act(() => change(say.actions.move, (draft) => movePage(draft, at, at + by)));
  };
  const remove = (at = page) =>
    act(() => change(say.actions.remove, (draft) => removePage(draft, at)), say.removed(at + 1));
  const hasSummary = shown.blocks.some((block) => block.type === 'text' && block.role === 'summary');
  const isFull = pages.length >= MAX_PAGES;

  const onKeyDown = (event: KeyboardEvent) => {
    const option = (event.target as Element).closest('[role="option"]');
    if (!option || event.altKey) return;
    const isCommand = event.ctrlKey || event.metaKey;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key] as 1 | -1 | undefined;
    const isRemoval = event.key === 'Delete' && !isCommand;
    if (!isRemoval && !(isCommand && by)) return;
    // Before the list, which would only move its focus.
    event.preventDefault();
    event.stopPropagation();
    if (readOnly) announce(texts.editor.announce.readOnly);
    // Held down, it would empty the document.
    else if (by || !event.repeat) {
      // The list moves its focus alone with Ctrl: the page that has it is the one meant, and is shown first.
      const rank = [...(bar.current?.querySelectorAll('[role="option"]') ?? [])].indexOf(option);
      flushSync(() => setPage(rank));
      if (by) move(by, rank);
      else remove(rank);
    }
  };
  const moveButton = (by: 1 | -1, text: string, shortcut: string) => (
    <Tooltip text={text} shortcut={shortcut}>
      <Button isDisabled={!pages[page + by]} onPress={() => move(by)}>
        {text}
      </Button>
    </Tooltip>
  );
  return (
    <section ref={bar} className={styles.bar} aria-label={say.bar} data-pages onKeyDownCapture={onKeyDown}>
      <ThumbnailList
        label={say.bar}
        value={shown.id}
        items={pages.map(({ id }, i) => {
          // Not there yet for a new one.
          const rank = composition.definition.pages.findIndex((one) => one.id === id);
          const drawn = composition.document.pages[rank];
          return {
            value: id,
            label: say.name(i + 1, drawn && drawn.title !== texts.page.numbered(rank + 1) ? drawn.title : ''),
            mark: `${i + 1}`,
            picture: drawn && <Picture page={drawn} document={composition.document} />,
          };
        })}
        onChange={(id) => setPage(pages.findIndex((one) => one.id === id))}
      />
      {!readOnly && (
        <Toolbar label={say.tools}>
          <Button
            isDisabled={isFull}
            onPress={() => act(() => change(say.actions.add, (draft) => addPage(draft, page, newId())))}
          >
            {say.add}
          </Button>
          <Button
            isDisabled={isFull}
            onPress={() =>
              act(
                () => change(say.actions.duplicate, (draft) => duplicatePage(draft, page, newId)),
                hasSummary ? say.withoutSummary : '',
              )
            }
          >
            {say.duplicate}
          </Button>
          {moveButton(-1, say.earlier, 'Ctrl+←')}
          {moveButton(1, say.later, 'Ctrl+→')}
          <Tooltip text={say.remove} shortcut="Suppr">
            <Button onPress={() => remove()}>{say.remove}</Button>
          </Tooltip>
        </Toolbar>
      )}
      {!readOnly && isFull && <p>{say.full}</p>}
    </section>
  );
}
