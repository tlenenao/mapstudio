import { mergeRuns, type Paragraph, type RichText, type TextRun } from '@mapstudio/core';
// Types only: this module is part of the editor screen, and TipTap is loaded later.
import type { JSONContent } from '@tiptap/core';

// As in the schema of a definition.
export const MAX_PARAGRAPHS = 100;
const MAX_RUNS = 200;
// 5,000 UTF-16 units at most, and never half a character at the end.
const PARTS = /[\s\S]{1,4999}[^\uD800-\uDBFF]?/g;
// What a definition cannot store. `Cs`: a surrogate without its other half.
const UNREADABLE = /[^\P{Cc}\t\n\r]|[\p{Cs}\uFFFE\uFFFF]/gu;

const ALIGNMENTS: readonly unknown[] = ['left', 'center', 'right', 'justify'] satisfies Paragraph['align'][];

function nodesOf({ text, bold, italic, position }: TextRun): JSONContent[] {
  const marks = [
    ...(bold ? [{ type: 'bold' }] : []),
    ...(italic ? [{ type: 'italic' }] : []),
    ...(position ? [{ type: position === 'super' ? 'superscript' : 'subscript' }] : []),
  ];
  // Every other part is a line feed. As text, the browser would give it back as a space.
  return text.split(/(\r\n?|\n)/).flatMap((part, i): JSONContent[] => {
    if (part === '') return [];
    return [
      i % 2 ? { type: 'hardBreak', attrs: { text: part }, marks } : { type: 'text', text: part, marks },
    ];
  });
}

export function toDocument(text: RichText): JSONContent {
  const content: JSONContent[] = [];
  for (const { kind, align, runs } of text) {
    const node: JSONContent = {
      type: kind === 'heading' ? 'heading' : 'paragraph',
      attrs: { textAlign: align, ...(kind === 'heading' && { level: 2 }) },
      content: mergeRuns(runs, Number.POSITIVE_INFINITY).flatMap(nodesOf),
    };
    if (kind !== 'bullet') {
      content.push(node);
      continue;
    }
    const item = { type: 'listItem', content: [node] };
    const last = content.at(-1);
    if (last?.type === 'bulletList') last.content?.push(item);
    else content.push({ type: 'bulletList', content: [item] });
  }
  return { type: 'doc', content };
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

function runOf({ type, text, attrs, marks }: Fields): TextRun {
  const feed = isFields(attrs) && (attrs.text === '\r' || attrs.text === '\r\n') ? attrs.text : '\n';
  const has = (name: string) =>
    Array.isArray(marks) && marks.some((mark) => isFields(mark) && mark.type === name);
  return {
    text: type === 'hardBreak' ? feed : typeof text === 'string' ? text.replace(UNREADABLE, '') : '',
    ...(has('bold') && { bold: true }),
    ...(has('italic') && { italic: true }),
    ...(has('superscript') ? { position: 'super' } : has('subscript') && { position: 'sub' }),
  };
}

const partsOf = (runs: readonly TextRun[]): TextRun[] =>
  mergeRuns(runs, Number.POSITIVE_INFINITY).flatMap((run) =>
    (run.text.match(PARTS) ?? []).map((text) => ({ ...run, text })),
  );
export const withoutMarks = (paragraph: Paragraph): Paragraph => ({
  ...paragraph,
  runs: partsOf(paragraph.runs.map(({ text }) => ({ text }))),
});
// Too many changes of marks: the marks go rather than the words.
export function limited(paragraph: Paragraph): Paragraph {
  if (paragraph.runs.length <= MAX_RUNS) return paragraph;
  const plain = withoutMarks(paragraph);
  return { ...plain, runs: plain.runs.slice(0, MAX_RUNS) };
}

// Without the limits. A loop, because a deep document would overflow the stack.
export function read(document: unknown): RichText {
  const paragraphs: RichText = [];
  // The one that receives the text. Text outside any paragraph starts one.
  let open: Paragraph | null = null;
  const start = (kind: Paragraph['kind'], align: unknown): Paragraph => {
    const paragraph = {
      kind,
      align: ALIGNMENTS.includes(align) ? (align as Paragraph['align']) : 'left',
      runs: [],
    };
    paragraphs.push(paragraph);
    return paragraph;
  };
  const END = {};
  const stack = [{ node: document, listed: false, inside: false }];
  for (let next = stack.pop(); next; next = stack.pop()) {
    const { node, listed, inside } = next;
    if (node === END) open = null;
    if (node === END || !isFields(node)) continue;
    const { type, attrs, content } = node;
    if (type === 'text' || type === 'hardBreak') {
      const run = runOf(node);
      if (run.text === '') continue;
      open ??= start(listed ? 'bullet' : 'body', null);
      open.runs.push(run);
      continue;
    }
    const isParagraph = type === 'paragraph' || type === 'heading';
    if (isParagraph) {
      const kind = listed ? 'bullet' : type === 'heading' ? 'heading' : 'body';
      open = start(kind, isFields(attrs) ? attrs.textAlign : null);
    } else if (!inside) open = null;
    if (isParagraph || !inside) stack.push({ node: END, listed, inside });
    if (!Array.isArray(content)) continue;
    for (const child of content.toReversed())
      stack.push({ node: child, listed: listed || type === 'listItem', inside: inside || isParagraph });
  }
  return paragraphs.map((paragraph) => ({ ...paragraph, runs: partsOf(paragraph.runs) }));
}

// Takes anything, pasted content included: the result can always be stored.
export const fromDocument = (document: JSONContent): RichText =>
  read(document).slice(0, MAX_PARAGRAPHS).map(limited);

// Whether `fromDocument` keeps everything.
export function fits(document: JSONContent): boolean {
  const text = read(document);
  return text.length <= MAX_PARAGRAPHS && text.every(({ runs }) => runs.length <= MAX_RUNS);
}

// Turns `from` into `to`, and writes only what differs.
function update<T>(
  from: T[],
  to: readonly T[],
  spell: (item: T) => string,
  write: (at: number, item: T) => void,
) {
  const [before, after] = [from.map(spell), to.map(spell)];
  if (before.length === after.length) {
    to.forEach((item, i) => {
      if (before[i] !== after[i]) write(i, item);
    });
    return;
  }
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  from.splice(start, before.length - start - end, ...to.slice(start, after.length - end));
}
const spellParagraph = (paragraph: Paragraph) => JSON.stringify(fromDocument(toDocument([paragraph])));
const spellMarks = ({ bold, italic, position }: TextRun) => `${!!bold} ${!!italic} ${position}`;

// For the recipe of a change: every keystroke is sent, and must not send the whole text again.
export function writeText(draft: RichText, text: RichText): void {
  update(draft, text, spellParagraph, (at, { kind, align, runs }) => {
    const paragraph = draft[at] as Paragraph;
    paragraph.kind = kind;
    paragraph.align = align;
    const old = paragraph.runs;
    update(
      old,
      runs,
      (run) => `${spellMarks(run)} ${run.text}`,
      (i, run) => {
        const same = old[i];
        if (same && spellMarks(same) === spellMarks(run)) same.text = run.text;
        else old[i] = run;
      },
    );
  });
}
