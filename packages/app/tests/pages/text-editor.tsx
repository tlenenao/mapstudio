import {
  type Change,
  commit,
  createHistory,
  DEFAULT_THEME,
  type FrozenParagraph,
  newDefinition,
  pageOf,
  parseDefinition,
  type RichText,
  redo,
  type Step,
  type TextRole,
  undo,
} from '@mapstudio/core';
import { lazy, type ReactNode, Suspense } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '../../../ui/src/tokens.css';
import { writeText } from '../../src/blocks/rich-text.ts';
import '../../src/fonts.css';
import { FrozenText } from '../../src/page/FrozenText.tsx';
import { createMeasurer, heightOf } from '../../src/text/freeze.ts';

const TextEditor = lazy(() => import('../../src/blocks/TextEditor.tsx'));

const WIDTH = 60;
const BODY = 10;
const rootElement = document.getElementById('root');
const host = document.getElementById('host');
if (!rootElement || !host) throw new Error('No element');
const root = createRoot(rootElement);
// Not an `await` of the module: with one, the build of the tests cuts the SDK of the maps in hundreds of files.
const measurer = createMeasurer(host, null);

let history = createHistory(newDefinition('page'));
let frozen: readonly FrozenParagraph[] = [];
let editing = false;
let zoom = 1;
let refuses = false;
const said: string[] = [];
const changes: Change[] = [];

function block() {
  const [found] = pageOf(history.definition).blocks;
  if (found?.type !== 'text') throw new Error('No text');
  return found;
}
const info = () => ({
  id: `c${changes.length}`,
  // The same for all: what is typed is one step.
  at: '2026-01-15T10:00:00.000Z',
  author: { kind: 'person' as const, name: 'A' },
});
function apply(step: Step) {
  history = step.history;
  if (step.emitted) changes.push(step.emitted);
  draw();
}
const freeze = async () => {
  const { text, role } = block();
  frozen = await (await measurer).freeze({ text, role, width: WIDTH, theme: DEFAULT_THEME, body: BODY });
};
async function close() {
  await freeze();
  editing = false;
  draw();
}

// As in the editor screen: a scaled page that cuts what goes out of it.
function App(): ReactNode {
  const { text, role } = block();
  const drawn = <FrozenText paragraphs={frozen} />;
  return (
    <main>
      <h1>Édition des textes</h1>
      <button
        type="button"
        style={{ height: '1.5rem' }}
        onClick={() => {
          editing = true;
          draw();
        }}
      >
        Modifier
      </button>
      <div style={{ overflow: 'hidden', width: '100mm', height: '150mm', background: '#ffffff' }}>
        <div style={{ transform: `scale(${zoom})`, transformOrigin: '0 0' }}>
          <div data-place="" style={{ width: `${WIDTH}mm`, height: `${heightOf(frozen)}mm` }}>
            {editing ? (
              <Suspense fallback={drawn}>
                <TextEditor
                  text={text}
                  role={role}
                  theme={DEFAULT_THEME}
                  body={BODY}
                  onChange={(next) => {
                    if (refuses) return false;
                    apply(
                      commit(history, { ...info(), label: 'écrire', mergeKey: 'text' }, (draft) => {
                        const [target] = pageOf(draft).blocks;
                        if (target?.type === 'text') writeText(target.text, next);
                      }),
                    );
                    return true;
                  }}
                  announce={(message) => said.push(message)}
                  onUndo={() => apply(undo(history, info()))}
                  onRedo={() => apply(redo(history, info()))}
                  onClose={close}
                />
              </Suspense>
            ) : (
              drawn
            )}
          </div>
        </div>
      </div>
      <button type="button">Après</button>
    </main>
  );
}
const draw = () => root.render(<App />);

// As the canvas does: a click beside the frames, or a key that nobody took, acts on the blocks.
const reached: string[] = [];
rootElement.addEventListener('click', ({ target }) => {
  if (!(target as Element).closest('[data-frame], main > button')) reached.push('click');
});
addEventListener('keydown', ({ key, target, defaultPrevented }) => {
  if (!defaultPrevented && !(target as Element).closest('[contenteditable="true"]')) reached.push(key);
});

const kit = {
  reached,
  said,
  refuse(value: boolean) {
    refuses = value;
  },
  changes,
  async start(text: RichText, role: TextRole = 'body', scale = 1) {
    const definition = newDefinition('page');
    pageOf(definition).blocks.push({
      id: 'note',
      type: 'text',
      role,
      mode: 'locked',
      alt: null,
      group: null,
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
      text,
    });
    history = createHistory(parseDefinition(definition));
    zoom = scale;
    await freeze();
    flushSync(draw);
  },
  // As it would be read again.
  text() {
    parseDefinition(JSON.parse(JSON.stringify(history.definition)));
    return block().text;
  },
  // Every visible character with its place, in millimetres from the frame.
  letters() {
    const frame = document.querySelector('[data-place]') as Element;
    const from = frame.getBoundingClientRect();
    const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const letters: { letter: string; x: number; y: number; height: number }[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.parentElement?.closest('[data-copy], [role="toolbar"]')) continue;
      for (let i = 0; i < node.length; i++) {
        const letter = node.data[i] as string;
        if (/[\s•]/.test(letter)) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { x, y, height } = range.getBoundingClientRect();
        const mm = (px: number) => (px * 25.4) / 96 / zoom;
        letters.push({ letter, x: mm(x - from.x), y: mm(y - from.y), height: mm(height) });
      }
    }
    return letters;
  },
};
export type Kit = typeof kit;
Object.assign(window, { kit });
