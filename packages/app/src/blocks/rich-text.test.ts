import {
  commit,
  createHistory,
  mergeRuns,
  newDefinition,
  type Paragraph,
  pageOf,
  parseDefinition,
  type RichText,
  richTextSchema,
  type TextRun,
  undo,
  withinLimits,
} from '@mapstudio/core';
import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { describe, expect, test } from 'vitest';
import { texts } from '../texts.ts';
import { fits, fromDocument, toDocument, writeText } from './rich-text.ts';
import { cleanPaste, createExtensions, toggleKind } from './TextEditor.tsx';

const extensions = createExtensions(() => {});
const paragraph = (runs: Paragraph['runs'], change: Partial<Paragraph> = {}): Paragraph => ({
  kind: 'body',
  align: 'left',
  runs,
  ...change,
});
const doc = (...content: unknown[]) => ({ type: 'doc', content }) as JSONContent;
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: string[]) => ({
  type: 'text',
  text,
  marks: marks.map((type) => ({ type })),
});
const roundTrip = (text: RichText) => fromDocument(JSON.parse(JSON.stringify(toDocument(text))));

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(next: () => number, values: readonly T[]) => values[Math.floor(next() * values.length)] as T;
const PIECES = [
  'a',
  'é',
  ' ',
  '\u00a0',
  '\t',
  '\n',
  '\r\n',
  '\r',
  '\u2028',
  '\u00ad',
  '😀',
  '**',
  '- ',
  '<b>',
];
const randomRun = (next: () => number): TextRun => ({
  text: Array.from({ length: 1 + next() * 8 }, () => pick(next, PIECES)).join(''),
  ...(next() < 0.3 && { bold: next() < 0.8 }),
  ...(next() < 0.3 && { italic: next() < 0.8 }),
  ...(next() < 0.3 && { position: pick(next, ['super', 'sub'] as const) }),
});
const randomText = (next: () => number): RichText =>
  Array.from({ length: next() * 6 }, () =>
    paragraph(
      Array.from({ length: next() * 5 }, () => randomRun(next)),
      {
        kind: pick(next, ['body', 'heading', 'bullet'] as const),
        align: pick(next, ['left', 'center', 'right', 'justify'] as const),
      },
    ),
  );
// The same text written in one way: neighbours with the same marks are one run, and a mark is there or absent.
const canonical = (text: RichText): RichText =>
  text.map(({ runs, ...rest }) => ({
    ...rest,
    runs: mergeRuns(runs, Number.POSITIVE_INFINITY).map(({ text, bold, italic, position }) => ({
      text,
      ...(bold && { bold }),
      ...(italic && { italic }),
      ...(position && { position }),
    })),
  }));

const everything: RichText = [
  paragraph([{ text: 'Bilan' }], { kind: 'heading', align: 'center' }),
  paragraph([
    { text: 'Gras', bold: true },
    { text: ' et ' },
    { text: 'italique', italic: true },
    { text: ', 10' },
    { text: '3', position: 'super' },
    { text: ' m de CO' },
    { text: '2', position: 'sub', bold: true, italic: true },
  ]),
  paragraph([{ text: 'un' }], { kind: 'bullet' }),
  paragraph([], { kind: 'bullet', align: 'right' }),
  paragraph([], { align: 'justify' }),
  paragraph([{ text: 'deux\nlignes' }], { kind: 'bullet' }),
];

describe('conversion', () => {
  test('gives every kind, alignment and mark back', () => {
    expect(roundTrip(everything)).toEqual(everything);
    expect(roundTrip([])).toEqual([]);
  });
  test('gives any valid text back, also through the schema of the editor', () => {
    const next = random(12);
    const schema = getSchema(extensions);
    for (let i = 0; i < 500; i++) {
      const text = randomText(next);
      expect(richTextSchema.safeParse(text).success).toBe(true);
      expect(roundTrip(text)).toEqual(canonical(text));
      if (text.length === 0) continue;
      const node = schema.nodeFromJSON(toDocument(text));
      node.check();
      expect(fromDocument(node.toJSON())).toEqual(canonical(text));
    }
  });
  test('merges neighbours with the same marks', () => {
    expect(fromDocument(doc(p(t('a', 'bold'), t('b', 'bold'), t('c'))))).toEqual([
      paragraph([{ text: 'ab', bold: true }, { text: 'c' }]),
    ]);
  });
  test('cuts 5,001 characters as the schema asks, never inside a character', () => {
    expect(fromDocument(doc(p(t('a'.repeat(5001)))))[0]?.runs.map(({ text }) => text.length)).toEqual([
      5000, 1,
    ]);
    const text = `${'a'.repeat(4999)}😀b`;
    const [cut] = fromDocument(doc(p(t(text))));
    expect(cut?.runs.map((run) => run.text)).toEqual(['a'.repeat(4999), '😀b']);
    expect(roundTrip([cut as Paragraph])).toEqual([cut]);
  });
});

describe('content from outside', () => {
  test('keeps the text of an unknown node', () => {
    const link = { type: 'mention', content: [t('lien')] };
    expect(
      fromDocument(
        doc(
          { type: 'table', content: [{ type: 'row', content: [p(t('un')), p(t('deux'))] }] },
          p(t('voir '), link, t(' ici')),
          { type: 'image', attrs: { src: 'x' } },
          t('seul'),
          { type: 'bulletList', content: [{ type: 'listItem', content: [t('sans paragraphe')] }] },
        ),
      ).map(({ kind, runs }) => [kind, runs.map(({ text }) => text).join('')]),
    ).toEqual([
      ['body', 'un'],
      ['body', 'deux'],
      ['body', 'voir lien ici'],
      ['body', 'seul'],
      ['bullet', 'sans paragraphe'],
    ]);
  });
  test('drops what the definition cannot store', () => {
    expect(fromDocument(doc(p(t('a\u0000b\u0008c\ud800d\udc00e\ufffef\uffffg\u0085h\ti😀'))))).toEqual([
      paragraph([{ text: 'abcdefgh\ti😀' }]),
    ]);
    // Nothing is left of it.
    expect(fromDocument(doc(p(t('\u0000'), t('a', 'bold'))))).toEqual([
      paragraph([{ text: 'a', bold: true }]),
    ]);
  });
  test('cuts to the limits of the schema', () => {
    const many = doc(...Array.from({ length: 150 }, () => p(t('a'))));
    expect(fromDocument(many)).toHaveLength(100);
    expect(fits(many)).toBe(false);
    const runs = (count: number) =>
      doc(p(...Array.from({ length: count }, (_, i) => t('a', ...(i % 2 ? ['bold'] : [])))));
    // Too many changes of marks: the marks go, never the words.
    expect(fromDocument(runs(201))[0]?.runs).toEqual([{ text: 'a'.repeat(201) }]);
    expect(fits(runs(201))).toBe(false);
    expect(fits(runs(200))).toBe(true);
  });
  test('never throws, and always gives a valid text', () => {
    const next = random(34);
    const junk = [
      null,
      3,
      'x',
      [],
      {},
      { type: 3 },
      { type: 'text', text: 4 },
      { type: 'text', marks: 'bold' },
    ];
    const types = [
      'doc',
      'paragraph',
      'heading',
      'bulletList',
      'listItem',
      'hardBreak',
      'text',
      'constructor',
    ];
    const node = (depth: number): unknown => {
      if (depth === 0 || next() < 0.2) return pick(next, junk);
      return {
        type: pick(next, types),
        text: pick(next, ['a\u0000', '\ud83d', '', 'long '.repeat(20), 7]),
        attrs: pick(next, [null, { textAlign: 'start' }, { textAlign: ['left'] }, { text: '\u0000' }, 'x']),
        marks: pick(next, [
          null,
          {},
          [null, 'bold', { type: 'bold' }, { type: 'link' }, { type: 'subscript' }],
        ]),
        content: Array.from({ length: next() * 6 }, () => node(depth - 1)),
      };
    };
    for (let i = 0; i < 500; i++) {
      const text = fromDocument(node(4) as JSONContent);
      expect(richTextSchema.safeParse(text).error).toBeUndefined();
      expect(withinLimits(text)).toBe(true);
    }
    for (const value of [undefined, ...junk]) expect(fromDocument(value as JSONContent)).toEqual([]);
    let deep: unknown = t('au fond');
    for (let i = 0; i < 100_000; i++) deep = { type: 'x', content: [deep] };
    expect(fromDocument(deep as JSONContent)).toEqual([paragraph([{ text: 'au fond' }])]);
  });
});

describe('writing a change', () => {
  const definitionOf = (text: RichText) => {
    const definition = newDefinition('page');
    pageOf(definition).blocks.push({
      id: 'note',
      type: 'text',
      role: 'body',
      mode: 'locked',
      alt: null,
      group: null,
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
      text,
    });
    return parseDefinition(definition);
  };
  const write = (from: RichText, to: RichText) =>
    commit(
      createHistory(definitionOf(from)),
      { id: 'c1', at: '2026-01-15T10:00:00Z', author: { kind: 'person', name: 'A' }, label: 'écrire' },
      (draft) => {
        const [block] = pageOf(draft).blocks;
        if (block?.type === 'text') writeText(block.text, to);
      },
    );
  const written = (from: RichText, to: RichText) =>
    write(from, to).emitted?.patches.map(
      ({ op, path }) => `${op} ${path.replace('/pages/0/blocks/0/text', '')}`,
    );
  const change = (index: number, by: Partial<Paragraph>) =>
    everything.map((other, i) => (i === index ? { ...other, ...by } : other));

  test('one letter replaces the text of one run', () => {
    const runs = everything[1]?.runs.map((run) => (run.text === ' et ' ? { text: ' et l' } : run)) ?? [];
    expect(written(everything, change(1, { runs }))).toEqual(['replace /1/runs/1/text']);
  });
  test('an alignment replaces one word', () => {
    expect(written(everything, change(1, { align: 'justify' }))).toEqual(['replace /1/align']);
  });
  test('nothing is written when nothing changed, however the text was written', () => {
    const text = [paragraph([{ text: 'a', bold: false }, { text: 'b' }]), ...everything];
    expect(write(text, roundTrip(text)).emitted).toBeNull();
    // And the first letter typed elsewhere does not rewrite that paragraph.
    const next = roundTrip(text).map((other, i) => (i === 1 ? { ...other, align: 'left' as const } : other));
    expect(written(text, next)).toEqual(['replace /1/align']);
  });
  test('a new last paragraph is the only one written', () => {
    expect(written(everything, [...everything, paragraph([])])).toEqual(['add /6']);
  });
  test('any change gives the new text, and its undo the old one', () => {
    const next = random(56);
    for (let i = 0; i < 300; i++) {
      const from = randomText(next);
      const to = canonical(
        next() < 0.5 ? randomText(next) : from.toSpliced(next() * 5, next() * 3, ...randomText(next)),
      );
      const { history, emitted } = write(from, to);
      const textOf = ({ definition }: typeof history) => {
        const [block] = pageOf(definition).blocks;
        return block?.type === 'text' ? block.text : null;
      };
      expect(canonical(textOf(history) ?? [])).toEqual(to);
      if (emitted) expect(textOf(undo(history, emitted).history)).toEqual(from);
    }
  });
});

describe('in the editor', () => {
  const edit = (text: RichText) =>
    new Editor({ element: null, extensions, content: toDocument(text), enableInputRules: false });
  const textOf = (editor: Editor) => fromDocument(editor.getJSON());
  const kinds = (editor: Editor) => textOf(editor).map(({ kind, align }) => `${kind} ${align}`);

  test('changes the kind of several paragraphs, and keeps their alignment', () => {
    const editor = edit([
      paragraph([{ text: 'a' }], { align: 'center' }),
      paragraph([{ text: 'b' }], { align: 'justify' }),
      paragraph([{ text: 'c' }], { align: 'right' }),
    ]);
    editor.commands.setTextSelection({ from: 1, to: 5 });
    toggleKind(editor, 'heading');
    expect(kinds(editor)).toEqual(['heading center', 'heading justify', 'body right']);
    toggleKind(editor, 'bullet');
    expect(kinds(editor)).toEqual(['bullet center', 'bullet justify', 'body right']);
    toggleKind(editor, 'heading');
    expect(kinds(editor)).toEqual(['heading center', 'heading justify', 'body right']);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')).toBe(
      'a b',
    );
    toggleKind(editor, 'heading');
    expect(kinds(editor)).toEqual(['body center', 'body justify', 'body right']);
    editor.commands.selectAll();
    toggleKind(editor, 'bullet');
    expect(kinds(editor)).toEqual(['bullet center', 'bullet justify', 'bullet right']);
  });
  test('refuses to go over the limits of the schema, and loses nothing', () => {
    const full = Array.from({ length: 100 }, (_, i) => paragraph([{ text: `${i}` }]));
    const { state, extensionManager } = edit(full);
    // Without a page, the editor leaves its plugins out.
    const guarded = state.reconfigure({ plugins: extensionManager.plugins });
    expect(guarded.apply(guarded.tr.split(2)).doc.eq(state.doc)).toBe(true);
    const typed = guarded.apply(guarded.tr.insertText('x', 2));
    expect(fromDocument(typed.doc.toJSON())[0]?.runs).toEqual([{ text: '0x' }]);
  });

  const paste = (editor: Editor, ...content: unknown[]) => {
    const said: string[] = [];
    const { schema } = editor.state;
    const slice = Slice.maxOpen(schema.nodeFromJSON(doc(...content)).content);
    const cleaned = cleanPaste(slice, editor.state, (message) => said.push(message));
    editor.view.dispatch(editor.state.tr.replaceSelection(cleaned));
    return said;
  };
  test('pastes the text, its marks and nothing else, aligned as where it lands', () => {
    const editor = edit([paragraph([{ text: 'ab' }], { kind: 'bullet', align: 'center' })]);
    editor.commands.setTextSelection(4);
    paste(
      editor,
      { type: 'heading', attrs: { level: 2, textAlign: 'right' }, content: [t('1\u0000', 'bold')] },
      p(t('10'), t('3', 'superscript'), t(' m', 'italic')),
    );
    expect(textOf(editor)).toEqual([
      paragraph([{ text: 'a' }, { text: '1', bold: true }], { kind: 'bullet', align: 'center' }),
      paragraph(
        [{ text: '10' }, { text: '3', position: 'super' }, { text: ' m', italic: true }, { text: 'b' }],
        { kind: 'bullet', align: 'center' },
      ),
    ]);
  });
  test('cuts what is pasted to the room left', () => {
    const long = Array.from({ length: 150 }, (_, i) => p(t(`${i}`)));
    const editor = edit([paragraph([{ text: 'x' }]), paragraph([{ text: 'y' }])]);
    editor.commands.setTextSelection(2);
    expect(paste(editor, ...long)).toEqual([texts.textEditor.cut]);
    expect(textOf(editor)).toHaveLength(100);
    expect(textOf(editor).at(-1)?.runs).toEqual([{ text: 'y' }]);
    editor.commands.selectAll();
    paste(editor, ...long);
    expect(textOf(editor)).toHaveLength(100);
  });
  test('keeps the words of a paste that has too many marks, and says so', () => {
    const mixed = (count: number) =>
      p(...Array.from({ length: count }, (_, i) => t('a', ...(i % 2 ? ['bold'] : []))));
    const wordsOf = (editor: Editor) =>
      textOf(editor).map(({ runs }) => runs.map(({ text }) => text).join(''));
    const editor = edit([paragraph([{ text: 'xy' }])]);
    editor.commands.setTextSelection(2);
    expect(paste(editor, mixed(250))).toEqual([texts.textEditor.plain]);
    expect(wordsOf(editor)).toEqual([`x${'a'.repeat(250)}y`]);
    // Each is short enough, but not both in one paragraph.
    const full = edit(fromDocument(doc(mixed(150))));
    full.commands.setTextSelection(76);
    expect(paste(full, mixed(100))).toEqual([texts.textEditor.plain]);
    expect(wordsOf(full)).toEqual(['a'.repeat(250)]);
    expect(fits(full.getJSON())).toBe(true);
    expect(paste(edit([paragraph([])]), p(t('a', 'bold')))).toEqual([]);
  });
});
