import type { Paragraph as Block, TextRun } from '@mapstudio/core';
import { type Editor, Extension, Mark, mergeAttributes, Node } from '@tiptap/core';
import type { StyleParseRule, TagParseRule } from '@tiptap/pm/model';
import { runClass } from '../page/FrozenText.tsx';

// What a text holds, from the packages of TipTap for each of them (@tiptap/extension-*, 3.35.3), by Tiptap GmbH, under
// the licence in tiptap.LICENSE.txt. Without their Markdown and their rules of typing: the editor uses neither.

export const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const satisfies Block['align'][];
type Align = (typeof ALIGNMENTS)[number];
const ALIGNED = ['heading', 'paragraph'];

const Document = Node.create({ name: 'doc', topNode: true, content: 'block+' });
const TextNode = Node.create({ name: 'text', group: 'inline' });
const Paragraph = Node.create({
  name: 'paragraph',
  // Before the others: it is the block that a new line starts with.
  priority: 1000,
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: ({ HTMLAttributes }) => ['p', HTMLAttributes, 0],
  addKeyboardShortcuts() {
    return { 'Mod-Alt-0': () => this.editor.commands.setNode('paragraph') };
  },
});
const Heading = Node.create({
  name: 'heading',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes: () => ({ level: { default: 1, rendered: false } }),
  parseHTML: () => [{ tag: 'h2', attrs: { level: 2 } }],
  renderHTML: ({ HTMLAttributes }) => ['h2', HTMLAttributes, 0],
});
const BulletList = Node.create({
  name: 'bulletList',
  group: 'block list',
  content: 'listItem+',
  parseHTML: () => [{ tag: 'ul' }],
  renderHTML: ({ HTMLAttributes }) => ['ul', HTMLAttributes, 0],
});
// One level and one paragraph per item, as in the schema. Without Tab: Shift+Tab must reach the toolbar.
const ListItem = Node.create({
  name: 'listItem',
  content: 'paragraph',
  defining: true,
  parseHTML: () => [{ tag: 'li' }],
  renderHTML: ({ HTMLAttributes }) => ['li', HTMLAttributes, 0],
});

const breakLine = (editor: Editor): boolean =>
  editor.commands.command(({ commands, chain, state }) =>
    commands.first([
      () => commands.exitCode(),
      () => {
        const { selection, storedMarks } = state;
        const marks = storedMarks || (selection.$to.parentOffset && selection.$from.marks());
        const { splittableMarks } = editor.extensionManager;
        return chain()
          .insertContent({ type: 'hardBreak' })
          .command(({ tr, dispatch }) => {
            if (dispatch && marks)
              tr.ensureMarks(marks.filter(({ type }) => splittableMarks.includes(type.name)));
            return true;
          })
          .scrollIntoView()
          .run();
      },
    ]),
  );
const HardBreak = Node.create({
  name: 'hardBreak',
  group: 'inline',
  inline: true,
  selectable: false,
  linebreakReplacement: true,
  // The feed as it was written.
  addAttributes: () => ({ text: { default: '\n', rendered: false } }),
  parseHTML: () => [{ tag: 'br' }],
  renderHTML: ({ HTMLAttributes }) => ['br', HTMLAttributes],
  renderText: () => '\n',
  addKeyboardShortcuts() {
    const act = () => breakLine(this.editor);
    return { 'Mod-Enter': act, 'Shift-Enter': act };
  },
});

type Rule = TagParseRule | StyleParseRule;
const markOf = (
  name: string,
  tag: string,
  run: Omit<TextRun, 'text'>,
  keys: string[],
  rules: Rule[],
  excludes?: string,
) =>
  Mark.create({
    name,
    ...(excludes && { excludes }),
    parseHTML: () => [{ tag }, ...rules],
    renderHTML: ({ HTMLAttributes }) => [
      tag,
      mergeAttributes({ class: runClass({ text: '', ...run }) }, HTMLAttributes),
      0,
    ],
    addKeyboardShortcuts() {
      return Object.fromEntries(keys.map((key) => [key, () => this.editor.commands.toggleMark(name)]));
    },
  });
const unless = (property: 'fontWeight' | 'fontStyle') => (node: HTMLElement) =>
  node.style[property] !== 'normal' && null;
const without = (name: string, style: string): Rule => ({
  style,
  clearMark: (mark) => mark.type.name === name,
});
const positions = 'superscript subscript';

const MARKS = [
  markOf(
    'bold',
    'strong',
    { bold: true },
    ['Mod-b', 'Mod-B'],
    [
      { tag: 'b', getAttrs: unless('fontWeight') },
      without('bold', 'font-weight=400'),
      { style: 'font-weight', getAttrs: (value) => /^(bold(er)?|[5-9]\d{2,})$/.test(value) && null },
    ],
  ),
  markOf(
    'italic',
    'em',
    { italic: true },
    ['Mod-i', 'Mod-I'],
    [
      { tag: 'i', getAttrs: unless('fontStyle') },
      without('italic', 'font-style=normal'),
      { style: 'font-style=italic' },
    ],
  ),
  markOf(
    'superscript',
    'sup',
    { position: 'super' },
    ['Mod-.'],
    [{ style: 'vertical-align=super' }],
    positions,
  ),
  markOf('subscript', 'sub', { position: 'sub' }, ['Mod-,'], [{ style: 'vertical-align=sub' }], positions),
];

/** Aligns the chosen paragraphs, in one change. */
export const alignText = (editor: Editor, textAlign: Align): boolean =>
  editor.commands.command(({ commands }) =>
    // Both, before looking at what they say.
    ALIGNED.map((type) => commands.updateAttributes(type, { textAlign })).some(Boolean),
  );
const alignmentOf = (value: unknown) => ALIGNMENTS.find((align) => align === value);
const TextAlign = Extension.create({
  name: 'textAlign',
  addGlobalAttributes: () => [
    {
      types: ALIGNED,
      attributes: {
        textAlign: {
          default: 'left',
          parseHTML: ({ style }) => alignmentOf(style.textAlign) ?? 'left',
          renderHTML: ({ textAlign }) =>
            alignmentOf(textAlign) ? { style: `text-align: ${textAlign}` } : {},
        },
      },
    },
  ],
  addKeyboardShortcuts() {
    const keys = { l: 'left', e: 'center', r: 'right', j: 'justify' } as const;
    return Object.fromEntries(
      Object.entries(keys).map(([key, align]) => [`Mod-Shift-${key}`, () => alignText(this.editor, align)]),
    );
  },
});

export const TEXT_EXTENSIONS = [
  ...[Document, TextNode, Paragraph, Heading, BulletList, ListItem, HardBreak],
  ...MARKS,
  TextAlign,
];
