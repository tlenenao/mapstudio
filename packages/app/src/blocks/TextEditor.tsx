import { type PageTheme, type RichText, styleOf, type TextRole } from '@mapstudio/core';
import { Toolbar } from '@mapstudio/ui';
import { type AnyExtension, type Editor, Extension } from '@tiptap/core';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { TextAlign } from '@tiptap/extension-text-align';
import { DOMParser, type Node, Slice } from '@tiptap/pm/model';
import { type EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { runClass } from '../page/FrozenText.tsx';
import frozen from '../page/frozen-text.module.css';
import { texts } from '../texts.ts';
import { fits, fromDocument, MAX_PARAGRAPHS, toDocument } from './rich-text.ts';
import styles from './text-editor.module.css';

const paragraphsOf = (doc: Node): { node: Node; at: number }[] => {
  const found: { node: Node; at: number }[] = [];
  doc.descendants((node, at) => {
    if (node.isTextblock) found.push({ node, at });
    return !node.isTextblock;
  });
  return found;
};

// Of what is pasted or dropped, only the text and its marks. Superscripts too: without them, 10³ would read 103.
// In a list, each paragraph is an item.
export function cleanPaste(slice: Slice, { selection, schema, tr }: EditorState): Slice {
  const { parent, depth } = selection.$from;
  const align = parent.attrs.textAlign;
  const kind = depth > 1 ? ('bullet' as const) : ('body' as const);
  // The first paragraph joins the one that holds the cursor.
  const room = MAX_PARAGRAPHS + 1 - paragraphsOf(tr.deleteSelection().doc).length;
  const text = fromDocument({ type: 'doc', content: slice.content.toJSON() })
    .slice(0, room)
    .map(({ runs }) => ({ kind, align, runs }));
  return Slice.maxOpen(schema.nodeFromJSON(toDocument(text)).content);
}

const own: Record<string, (extension: AnyExtension) => AnyExtension> = {
  // One level and one paragraph per item, as in the schema. Without Tab: Shift+Tab must reach the toolbar.
  listItem: (extension) => extension.extend({ content: 'paragraph', addKeyboardShortcuts: () => ({}) }),
  // The feed as it was written.
  hardBreak: (extension) =>
    extension.extend({ addAttributes: () => ({ text: { default: '\n', rendered: false } }) }),
  // Their shortcuts: see `toggleKind`.
  heading: (extension) => extension.extend({ addKeyboardShortcuts: () => ({}) }),
  bulletList: (extension) => extension.extend({ addKeyboardShortcuts: () => ({}) }),
};
const Kit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => own[extension.name]?.(extension) ?? extension);
  },
});

// The security policy blocks the `style` attributes and the <style> elements of what is pasted, bold and italic with
// them. Under another name they are only data; written again by the CSSOM, the usual rules read them.
const inert = (html: string) =>
  html
    .replace(/<(\/?)style\b/gi, '<$1template')
    .replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/([\s"'])style(?=\s*=)/gi, '$1data-style'));
class PastedParser extends DOMParser {
  override parseSlice(...[dom, options]: Parameters<DOMParser['parseSlice']>): Slice {
    for (const element of (dom as Element).querySelectorAll<HTMLElement>('[data-style]'))
      element.style.cssText = element.dataset.style ?? '';
    return super.parseSlice(dom, options);
  }
}
const Guard = Extension.create({
  name: 'guard',
  addKeyboardShortcuts() {
    return { Enter: () => this.editor.commands.splitListItem('listItem') };
  },
  addProseMirrorPlugins() {
    const { schema } = this.editor;
    return [
      new Plugin({
        // Refused rather than cut: a new line in the middle must not drop the last paragraph.
        filterTransaction: (change) => !change.docChanged || fits(change.doc.toJSON()),
        props: {
          transformPastedHTML: inert,
          clipboardParser: new PastedParser(schema, DOMParser.fromSchema(schema).rules),
          transformPasted: (slice, { state }) => cleanPaste(slice, state),
        },
      }),
    ];
  },
});
const classed = (run: Parameters<typeof runClass>[0]) => ({ HTMLAttributes: { class: runClass(run) } });

export const extensions = [
  Kit.configure({
    bold: classed({ text: '', bold: true }),
    italic: classed({ text: '', italic: true }),
    heading: { levels: [2] },
    // The only history is that of the definition.
    undoRedo: false,
    // It would add a paragraph after a list.
    trailingNode: false,
    listKeymap: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    dropcursor: false,
    gapcursor: false,
    horizontalRule: false,
    link: false,
    orderedList: false,
    strike: false,
    underline: false,
  }),
  Superscript.extend({ excludes: 'superscript subscript' }).configure(
    classed({ text: '', position: 'super' }),
  ),
  Subscript.extend({ excludes: 'superscript subscript' }).configure(classed({ text: '', position: 'sub' })),
  TextAlign.configure({ types: ['heading', 'paragraph'], defaultAlignment: 'left' }),
  Guard,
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

const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;
const LINES = {
  left: [2, 14, 2, 9],
  center: [2, 14, 4.5, 11.5],
  right: [2, 14, 7, 14],
  justify: [2, 14, 2, 14],
};
function AlignIcon({ align }: { align: (typeof ALIGNMENTS)[number] }) {
  const [x1, x2, x3, x4] = LINES[align];
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d={`M${x1} 3.5H${x2}M${x3} 8H${x4}M${x1} 12.5H${x2}`} />
    </svg>
  );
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
}: {
  // The current one, from the history: a late one would erase what was typed since.
  text: RichText;
  role: TextRole;
  theme: PageTheme;
  body: number;
  onChange: (text: RichText) => void;
  // The browser and TipTap keep no history of their own.
  onUndo: () => void;
  onRedo: () => void;
  onClose: () => void;
}): ReactNode {
  const shown = useRef(spell(text));
  const tools = useRef<HTMLDivElement>(null);
  const [content] = useState(() => documentOf(text));
  const undoFromMenu = (event: InputEvent) => {
    if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
    event.preventDefault();
    (event.inputType === 'historyUndo' ? onUndo : onRedo)();
  };
  const latest = useRef(undoFromMenu);
  latest.current = undoFromMenu;
  const [editorProps] = useState(() => ({
    attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': texts.textEditor.text },
    handleDOMEvents: { beforeinput: (_: unknown, event: InputEvent) => latest.current(event) },
  }));
  const editor = useEditor({
    extensions,
    content,
    editorProps,
    autofocus: 'end',
    // The security policy forbids its <style> element.
    injectCSS: false,
    // Otherwise « *a* » would lose its asterisks.
    enableInputRules: false,
    enablePasteRules: false,
    shouldRerenderOnTransaction: false,
    onUpdate({ editor }) {
      const next = fromDocument(editor.getJSON());
      const spelled = JSON.stringify(next);
      if (spelled === shown.current) return;
      shown.current = spelled;
      onChange(next);
    },
  });

  // An undo, or a change from elsewhere. Before anything else can be typed.
  useLayoutEffect(() => {
    const spelled = spell(text);
    if (spelled === shown.current) return;
    shown.current = spelled;
    show(editor, text);
  }, [editor, text]);
  useLayoutEffect(() => {
    const before = document.activeElement;
    const region = tools.current?.parentElement;
    tools.current?.showPopover();
    return () => {
      // Not when the person already went elsewhere.
      const here = document.activeElement;
      if (before instanceof HTMLElement && (here === document.body || region?.contains(here))) before.focus();
    };
  }, []);

  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      superscript: editor.isActive('superscript'),
      subscript: editor.isActive('subscript'),
      heading: editor.isActive('heading'),
      bullet: editor.isActive('bulletList'),
      align: ALIGNMENTS.find((align) => editor.isActive({ textAlign: align })),
    }),
  });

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
  const { style: base } = styleOf(role, 'body', theme, body);
  const { style: heading } = styleOf(role, 'heading', theme, body);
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
          {button(labels.bold, active.bold, () => editor.commands.toggleBold(), <b>G</b>, 'B')}
          {button(labels.italic, active.italic, () => editor.commands.toggleItalic(), <i>I</i>, 'I')}
          {button(
            labels.superscript,
            active.superscript,
            () => editor.commands.toggleSuperscript(),
            'x²',
            '.',
          )}
          {button(labels.subscript, active.subscript, () => editor.commands.toggleSubscript(), 'x₂', ',')}
          {/* Elsewhere, a heading looks like the rest. */}
          {role === 'body' &&
            button(labels.heading, active.heading, () => toggleKind(editor, 'heading'), labels.heading)}
          {button(labels.bullets, active.bullet, () => toggleKind(editor, 'bullet'), labels.bullets)}
          {ALIGNMENTS.map((align) => (
            <span key={align} className={styles.item}>
              {button(
                labels.align[align],
                active.align === align,
                () => editor.commands.setTextAlign(align),
                <AlignIcon align={align} />,
              )}
            </span>
          ))}
        </Toolbar>
      </div>
      <EditorContent editor={editor} className={`${frozen.type} ${styles.text}`} style={look} />
    </section>
  );
}
