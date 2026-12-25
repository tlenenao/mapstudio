import {
  convert,
  type PageTheme,
  type RichText,
  styleOf,
  type TextRole,
  type TextStyle,
} from '@mapstudio/core';
import { Toolbar } from '@mapstudio/ui';
import { Editor, Extension } from '@tiptap/core';
import { Bold } from '@tiptap/extension-bold';
import { Document } from '@tiptap/extension-document';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Heading } from '@tiptap/extension-heading';
import { Italic } from '@tiptap/extension-italic';
// Not through the index: its other lists would come too.
import { BulletList } from '@tiptap/extension-list/bullet-list';
import { ListItem } from '@tiptap/extension-list/item';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { Text as TextNode } from '@tiptap/extension-text';
import { TextAlign } from '@tiptap/extension-text-align';
import { type Node, DOMParser as SchemaParser, Slice } from '@tiptap/pm/model';
import { type EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { runClass } from '../page/FrozenText.tsx';
import frozen from '../page/frozen-text.module.css';
import { createRuler, type Ruler } from '../text/measure.ts';
import { texts } from '../texts.ts';
import { fits, fromDocument, limited, MAX_PARAGRAPHS, read, toDocument, withoutMarks } from './rich-text.ts';
import styles from './text-editor.module.css';

const paragraphsOf = (doc: Node): { node: Node; at: number }[] => {
  const found: { node: Node; at: number }[] = [];
  doc.descendants((node, at) => {
    if (node.isTextblock) found.push({ node, at });
    return !node.isTextblock;
  });
  return found;
};

type Tell = (message: string) => void;
// In characters.
const MAX_PASTE = 5_000_000;
const lengthOf = (text: RichText) =>
  text.flatMap(({ runs }) => runs).reduce((sum, run) => sum + run.text.length, 0);

// Of what is pasted, only the text and its marks. Superscripts too: without them, 10³ would read 103.
// In a list, each paragraph is an item.
export function cleanPaste(slice: Slice, state: EditorState, tell: Tell): Slice {
  const { selection, schema, tr } = state;
  const { parent, depth } = selection.$from;
  const align = parent.attrs.textAlign;
  const kind = depth > 1 ? ('bullet' as const) : ('body' as const);
  // The first paragraph joins the one that holds the cursor.
  const room = MAX_PARAGRAPHS + 1 - paragraphsOf(tr.deleteSelection().doc).length;
  const whole = read({ type: 'doc', content: slice.content.toJSON() });
  const given = whole.slice(0, room);
  const build = (text: RichText) =>
    Slice.maxOpen(schema.nodeFromJSON(toDocument(text.map(({ runs }) => ({ kind, align, runs })))).content);
  const text = given.map(limited);
  let pasted = build(text);
  let isPlain = text.some((paragraph, i) => paragraph !== given[i]);
  if (!fits(state.tr.replaceSelection(pasted).doc.toJSON())) {
    // Its ends join paragraphs that have marks too.
    pasted = build(text.map((paragraph, i) => (i % (text.length - 1) ? paragraph : withoutMarks(paragraph))));
    isPlain = true;
  }
  if (lengthOf(text) < lengthOf(whole)) tell(texts.textEditor.cut);
  else if (isPlain) tell(texts.textEditor.plain);
  return pasted;
}

// The security policy refuses the `style` attributes and the <style> elements in the document where ProseMirror reads
// what is pasted, bold and italic with them. Not in the one of the browser's own parser: the attributes take another
// name there, and the usual rules read them once written again by the CSSOM.
function inert(html: string): string {
  // Cells without their table would lose their tags.
  const [, first = ''] = /<(?!meta\b)([a-z][^\s>]*)/i.exec(html) ?? [];
  const isPart = /^(t[rdh]|thead|tbody|tfoot|caption)$/i.test(first);
  // The policy covers <base> even in this parser: it must not read any. A <meta> does nothing here.
  const safe = html.replace(/<base\b/gi, '<meta');
  const { body } = new DOMParser().parseFromString(isPart ? `<table>${safe}` : safe, 'text/html');
  for (const element of body.querySelectorAll('style')) element.remove();
  for (const element of body.querySelectorAll('[style]')) {
    element.setAttribute('data-style', element.getAttribute('style') ?? '');
    element.removeAttribute('style');
  }
  return body.innerHTML;
}
class PastedParser extends SchemaParser {
  override parseSlice(...[dom, options]: Parameters<SchemaParser['parseSlice']>): Slice {
    const root = dom as Element;
    for (const element of root.querySelectorAll<HTMLElement>('[data-style]'))
      element.style.cssText = element.dataset.style ?? '';
    // ProseMirror does not know them as blocks: the numbers of two cells would become one, and the spaces between them
    // paragraphs. A paragraph for each cell. One node at a time: too many arguments would throw.
    for (const part of root.querySelectorAll('table, thead, tbody, tfoot, tr'))
      for (const child of [...part.childNodes]) if (child instanceof Text) child.remove();
    for (const cell of root.querySelectorAll<HTMLElement>('td, th, caption')) {
      const block = document.createElement('div');
      block.style.cssText = cell.style.cssText;
      while (cell.firstChild) block.append(cell.firstChild);
      if (block.firstChild instanceof Text) block.firstChild.data = block.firstChild.data.trimStart();
      cell.replaceWith(block);
    }
    return super.parseSlice(dom, options);
  }
}
const guard = (tell: Tell) =>
  Extension.create({
    name: 'guard',
    addKeyboardShortcuts() {
      return { Enter: () => this.editor.commands.splitListItem('listItem') };
    },
    addProseMirrorPlugins() {
      const { schema } = this.editor;
      return [
        new Plugin({
          // Refused rather than cut: a new line in the middle must not drop the last paragraph.
          filterTransaction(change) {
            if (!change.docChanged || fits(change.doc.toJSON())) return true;
            tell(texts.textEditor.limit);
            return false;
          },
          props: {
            transformPastedHTML: inert,
            clipboardParser: new PastedParser(schema, SchemaParser.fromSchema(schema).rules),
            transformPasted: (slice, { state }) => cleanPaste(slice, state, tell),
          },
        }),
      ];
    },
  });
const classed = (run: Parameters<typeof runClass>[0]) => ({ HTMLAttributes: { class: runClass(run) } });

export const createExtensions = (tell: Tell) => [
  Document,
  TextNode,
  Paragraph,
  // Their shortcuts: see `toggleKind`.
  Heading.extend({ addKeyboardShortcuts: () => ({}) }).configure({ levels: [2] }),
  BulletList.extend({ addKeyboardShortcuts: () => ({}) }),
  // One level and one paragraph per item, as in the schema. Without Tab: Shift+Tab must reach the toolbar.
  ListItem.extend({ content: 'paragraph', addKeyboardShortcuts: () => ({}) }),
  // The feed as it was written.
  HardBreak.extend({ addAttributes: () => ({ text: { default: '\n', rendered: false } }) }),
  Bold.configure(classed({ text: '', bold: true })),
  Italic.configure(classed({ text: '', italic: true })),
  Superscript.extend({ excludes: 'superscript subscript' }).configure(
    classed({ text: '', position: 'super' }),
  ),
  Subscript.extend({ excludes: 'superscript subscript' }).configure(classed({ text: '', position: 'sub' })),
  TextAlign.configure({ types: ['heading', 'paragraph'], defaultAlignment: 'left' }),
  guard(tell),
];

// Not with the commands of TipTap: with one paragraph per item, they cannot list several paragraphs at once, and they
// lose the alignment of the headings.
export function toggleKind(editor: Editor, kind: 'heading' | 'bullet'): void {
  const { doc, selection, schema, tr } = editor.state;
  const before = paragraphsOf(doc);
  const text = fromDocument(doc.toJSON());
  const isChosen = (i: number) => {
    const { node, at } = before[i] as (typeof before)[number];
    return selection.from < at + node.nodeSize && selection.to > at;
  };
  const back = text.every((paragraph, i) => !isChosen(i) || paragraph.kind === kind);
  const next = text.map((paragraph, i) =>
    isChosen(i) ? { ...paragraph, kind: back ? ('body' as const) : kind } : paragraph,
  );
  tr.replaceWith(0, doc.content.size, schema.nodeFromJSON(toDocument(next)).content);
  const after = paragraphsOf(tr.doc);
  // The same letter of the same paragraph.
  const placeOf = (position: number) => {
    const found = before.findIndex(({ node, at }) => position < at + node.nodeSize);
    const i = found === -1 ? before.length - 1 : found;
    const { node, at } = before[i] as (typeof before)[number];
    const inside = Math.min(Math.max(position - at, 1), node.nodeSize - 1);
    return (after[i] as (typeof after)[number]).at + inside;
  };
  tr.setSelection(TextSelection.create(tr.doc, placeOf(selection.anchor), placeOf(selection.head)));
  editor.view.dispatch(tr.scrollIntoView());
}

// An empty text still needs a line to write on.
const documentOf = (text: RichText) =>
  toDocument(text.length > 0 ? text : [{ kind: 'body', align: 'left', runs: [] }]);
const spell = (text: RichText) => JSON.stringify(fromDocument(documentOf(text)));

// Writes only the part that differs, and puts the cursor at its end.
function show({ state, view, schema }: Editor, text: RichText): void {
  const next = schema.nodeFromJSON(documentOf(text));
  const start = state.doc.content.findDiffStart(next.content);
  const ends = state.doc.content.findDiffEnd(next.content);
  if (start === null || !ends) return;
  // Both ends may go past the start, as with "aa" and "aaa".
  const over = Math.max(0, start - Math.min(ends.a, ends.b));
  const change = state.tr.replace(start, ends.a + over, next.slice(start, ends.b + over));
  change.setSelection(TextSelection.near(change.doc.resolve(ends.b + over), -1));
  view.dispatch(change.setMeta('preventUpdate', true).scrollIntoView());
}

// In pixels: how far below its place in the editor a line is once frozen. The browser rounds the height of a font to
// the pixel, and the frozen baselines are not rounded.
function shiftOf(ruler: Ruler, { family, size, weight, lineHeight }: TextStyle): number {
  const root = document.createElement('div');
  root.className = `${frozen.type} ${frozen.measure}`;
  Object.assign(root.style, {
    fontFamily: `'${family}'`,
    fontSize: `${size}pt`,
    fontWeight: weight,
    lineHeight,
  });
  const line = document.createElement('div');
  line.className = frozen.single as string;
  // Without content, it stands on the baseline.
  const probe = document.createElement('span');
  probe.style.display = 'inline-block';
  line.append('x', probe);
  root.append(line);
  document.body.append(root);
  const baseline = probe.getBoundingClientRect().bottom - line.getBoundingClientRect().top;
  root.remove();
  return convert(size * (lineHeight / 2 + ruler.baselineOf(family)), 'pt', 'px') - baseline;
}

const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;
const LINES = {
  left: [2, 14, 2, 9],
  center: [2, 14, 4.5, 11.5],
  right: [2, 14, 7, 14],
  justify: [2, 14, 2, 14],
};
const alignPath = (align: (typeof ALIGNMENTS)[number]) => {
  const [x1, x2, x3, x4] = LINES[align];
  return `M${x1} 3.5H${x2}M${x3} 8H${x4}M${x1} 12.5H${x2}`;
};
// Drawn, not written: a text on a button must be part of its name.
const SUPERSCRIPT = 'M2 5.5L8 13M8 5.5L2 13M10.5 3.2C10.8 1.4 14 1.5 13.8 3.6C13.6 4.9 10.6 6 10.5 7.2H14.3';
const SUBSCRIPT =
  'M2 3L8 10.5M8 3L2 10.5M10.5 9.7C10.8 7.9 14 8 13.8 10.1C13.6 11.4 10.6 12.5 10.5 13.7H14.3';
const Icon = ({ path }: { path: string }) => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

// ProseMirror cleans what is dropped without saying where it lands: it would take the look of another paragraph.
function refuse(_: unknown, event: DragEvent): boolean {
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  event.preventDefault();
  return true;
}

// Instead of the one of ProseMirror, which leaves the paste to the browser when it fails: nothing would be cleaned.
function pasteInto(view: EditorView, event: ClipboardEvent, tell: Tell): boolean {
  event.preventDefault();
  const html = event.clipboardData?.getData('text/html');
  const content = html || event.clipboardData?.getData('text/plain') || '';
  if (content.length > MAX_PASTE) tell(texts.textEditor.tooLarge);
  else
    try {
      if (html) view.pasteHTML(html, event);
      else view.pasteText(content, event);
    } catch {
      tell(texts.textEditor.notPasted);
    }
  return true;
}

// Takes the place of the frozen text, in a parent of the same width. `body`: size of the body text, in points.
export default function TextEditor({
  text,
  role,
  theme,
  body,
  onChange,
  onUndo,
  onRedo,
  onClose,
  announce,
}: {
  // The current one, from the history: a late one would erase what was typed since.
  text: RichText;
  role: TextRole;
  theme: PageTheme;
  body: number;
  // False when the definition refuses it: the editor then shows the last accepted text again.
  onChange: (text: RichText) => boolean;
  // The browser and TipTap keep no history of their own.
  onUndo: () => void;
  onRedo: () => void;
  onClose: () => void;
  announce: (message: string) => void;
}): ReactNode {
  const shown = useRef(spell(text));
  const tools = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const undoFromMenu = (event: InputEvent) => {
    if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
    event.preventDefault();
    (event.inputType === 'historyUndo' ? onUndo : onRedo)();
  };
  const latest = useRef({ undoFromMenu, announce, onChange });
  latest.current = { undoFromMenu, announce, onChange };
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // Without `@tiptap/react`: most of it serves blocks drawn by React, and the editor has none.
  const [editor] = useState(
    () =>
      new Editor({
        // Mounted below.
        element: null,
        extensions: createExtensions((message) => latest.current.announce(message)),
        content: documentOf(text),
        editorProps: {
          attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': texts.textEditor.text },
          handleDOMEvents: {
            beforeinput: (_, event) => latest.current.undoFromMenu(event),
            paste: (view, event) => pasteInto(view, event, latest.current.announce),
            dragover: refuse,
            drop: refuse,
          },
        },
        autofocus: 'end',
        // The security policy forbids its <style> element.
        injectCSS: false,
        // Otherwise « *a* » would lose its asterisks.
        enableInputRules: false,
        enablePasteRules: false,
        // The toolbar follows the cursor.
        onTransaction: redraw,
        onUpdate({ editor }) {
          const next = fromDocument(editor.getJSON());
          const spelled = JSON.stringify(next);
          if (spelled === shown.current) return;
          const before = shown.current;
          shown.current = spelled;
          if (latest.current.onChange(next)) return;
          shown.current = before;
          // Not `text`: it may be older, when several changes come before the next rendering.
          show(editor, JSON.parse(before));
          latest.current.announce(texts.textEditor.refused);
        },
      }),
  );

  // An undo, or a change from elsewhere. Before anything else can be typed.
  useLayoutEffect(() => {
    const spelled = spell(text);
    if (spelled === shown.current) return;
    shown.current = spelled;
    show(editor, text);
  }, [editor, text]);
  const { style: base } = styleOf(role, 'body', theme, body);
  const { style: heading } = styleOf(role, 'heading', theme, body);
  useLayoutEffect(() => {
    const region = tools.current?.parentElement;
    // In the body: the page around the editor is scaled.
    const ruler = createRuler(document.body);
    region?.style.setProperty('--shift', `${shiftOf(ruler, styleOf(role, 'body', theme, body).style)}px`);
    region?.style.setProperty(
      '--heading-shift',
      `${shiftOf(ruler, styleOf(role, 'heading', theme, body).style)}px`,
    );
  }, [role, theme, body]);
  // After each rendering: the browser closes it when React moves the block among the others.
  useLayoutEffect(() => {
    if (!tools.current?.matches(':popover-open')) tools.current?.showPopover();
  });
  useLayoutEffect(() => {
    const before = document.activeElement;
    const region = tools.current?.parentElement;
    editor.mount(host.current as HTMLDivElement);
    // `autofocus` comes a task later: the keys typed meanwhile would be lost.
    editor.view.focus();
    return () => {
      // Not when the person already went elsewhere.
      const here = document.activeElement;
      if (before instanceof HTMLElement && (here === document.body || region?.contains(here))) before.focus();
      editor.unmount();
    };
  }, [editor]);

  const keydown = (event: KeyboardEvent) => {
    const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
    // From the toolbar, Delete or an arrow would act on the block.
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    const letter = (ctrlKey || metaKey) && !altKey ? key.toLowerCase() : '';
    if (key === 'Escape') onClose();
    else if (letter === 'z') (shiftKey ? onRedo : onUndo)();
    else if (letter === 'y') onRedo();
    else return;
    event.preventDefault();
  };

  const labels = texts.textEditor;
  // `editor.commands` starts from the selection at the time it is read: at the click, never before.
  const button = (label: string, pressed: boolean, act: () => void, face: ReactNode, letter?: string) => (
    <button
      type="button"
      className={styles.button}
      aria-label={label}
      aria-pressed={pressed}
      title={letter ? `${label} (Ctrl+${letter})` : label}
      // The focus stays in the text.
      onMouseDown={(event) => event.preventDefault()}
      onClick={act}
    >
      {face}
    </button>
  );
  const look = {
    fontFamily: `'${base.family}'`,
    fontSize: `${base.size}pt`,
    fontWeight: base.weight,
    lineHeight: base.lineHeight,
    color: base.color,
    '--heading-family': `'${heading.family}'`,
    '--heading-size': `${heading.size}pt`,
    '--heading-weight': heading.weight,
    '--heading-leading': heading.lineHeight,
  } as CSSProperties;
  return (
    // `data-frame`: for the canvas, a click here is not beside the block.
    <section className={styles.region} aria-label={labels.region} data-frame="" onKeyDown={keydown}>
      {/* Above everything: a page cuts what goes out of it, and is scaled. */}
      <div ref={tools} popover="manual" className={styles.tools}>
        <Toolbar label={labels.tools}>
          {button(labels.bold, editor.isActive('bold'), () => editor.commands.toggleBold(), <b>G</b>, 'B')}
          {button(
            labels.italic,
            editor.isActive('italic'),
            () => editor.commands.toggleItalic(),
            <i>I</i>,
            'I',
          )}
          {button(
            labels.superscript,
            editor.isActive('superscript'),
            () => editor.commands.toggleSuperscript(),
            <Icon path={SUPERSCRIPT} />,
            '.',
          )}
          {button(
            labels.subscript,
            editor.isActive('subscript'),
            () => editor.commands.toggleSubscript(),
            <Icon path={SUBSCRIPT} />,
            ',',
          )}
          {/* Elsewhere, a heading looks like the rest. */}
          {role === 'body' &&
            button(
              labels.heading,
              editor.isActive('heading'),
              () => toggleKind(editor, 'heading'),
              labels.heading,
            )}
          {button(
            labels.bullets,
            editor.isActive('bulletList'),
            () => toggleKind(editor, 'bullet'),
            labels.bullets,
          )}
          {ALIGNMENTS.map((align) => (
            <span key={align} className={styles.item}>
              {button(
                labels.align[align],
                editor.isActive({ textAlign: align }),
                () => editor.commands.setTextAlign(align),
                <Icon path={alignPath(align)} />,
              )}
            </span>
          ))}
        </Toolbar>
      </div>
      <div ref={host} className={`${frozen.type} ${styles.text}`} style={look} />
    </section>
  );
}
