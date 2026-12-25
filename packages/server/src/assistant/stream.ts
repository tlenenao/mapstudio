import { type AssistContext, figuresIn, holdsAddress } from '@mapstudio/core';

// The longest explanation that `replySchemaFor` accepts.
const MAX_SAY = 600;
const START = /^\s*\{\s*"say"\s*:\s*"/;
// What a JSON string may hold, whole escapes only. Their letters are small ones.
const WHOLE = /^(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/u;
const PART_OF_ESCAPE = /^\\(?:u[0-9a-fA-F]{0,3})?$/;
const HOLE = /\{([^{}.]*)\.([^{}.]*)\}/y;
// Text that turns around, and what a sentence has no use for.
const HIDDEN = /\p{Bidi_Control}|[^\P{Cc}\t\n\r]/u;

// How the numbers of `figuresIn` begin, without accents. One that is missing here is still never shown whole.
const STEMS = [
  'un,zero,deux,trois,quatr,cinq,six,sept,huit,neuf,neuv,dix,diz,onz,douz,treiz,quatorz,quinz,seiz,vingt,trent',
  'quarant,cinquant,soixant,septant,huitant,octant,nonant,cent,mil,billi,trilli,pourcent,numero,second,demi',
  'moiti,tiers,quart,duo,trio,doubl,redoubl,tripl,quadrupl,quintupl,sextupl,decupl,centupl',
].flatMap((line) => line.split(','));
const ROMAN = /^[IVXLCDM]+(?:e|es|er|em|eme)?$/;
// What may be between two parts of one number.
const LINK = /^(?:[ \-.,\u2044%‰]|et?)$/i;

type Atom = { text: string; at: number };
/** Words, numbers and other signs, written as `figuresIn` reads them. `at`: the place in `text`. */
function atomsOf(text: string): Atom[] {
  let [folded, at] = ['', 0];
  const places: number[] = [];
  for (const sign of text) {
    const read = sign.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');
    folded += read;
    for (let i = 0; i < read.length; i++) places.push(at);
    at += sign.length;
  }
  return [...folded.matchAll(/\p{L}+|\p{N}+|./gsu)].map(({ 0: one, index }) => ({
    text: one,
    at: places[index] as number,
  }));
}

/** Where a number begins that what follows could still change. `isAccent`: the next letter has an accent. */
function pendingFrom(atoms: readonly Atom[], end: number, isAccent: boolean): number {
  let from = end;
  for (let i = atoms.length - 1; i >= 0; i--) {
    const { text, at } = atoms[i] as Atom;
    const isLast = i === atoms.length - 1;
    // In a number, only the letter E has accents.
    const word = text.toLowerCase() + (isLast && isAccent ? 'e' : '');
    const isPart =
      /^\p{N}/u.test(text) ||
      ROMAN.test(text) ||
      STEMS.some(
        (stem) => word.startsWith(stem) || (isLast && /^\p{L}/u.test(word) && stem.startsWith(word)),
      );
    if (isPart) from = at;
    else if (!LINK.test(text)) break;
  }
  return from;
}

/** Where the first number begins that the request does not hold. */
function figureFrom(text: string, atoms: readonly Atom[], request: string): number {
  const numbers = figuresIn(text).join('|');
  const start = atoms.findLast(({ at }) => {
    const before = text.slice(0, at);
    // A place inside a number would give two numbers, or another one.
    const both = [...figuresIn(before), ...figuresIn(text.slice(at))].join('|');
    return both === numbers && figuresIn(before, request).length === 0;
  });
  return start?.at ?? 0;
}

/** Where the first sign begins that `parseReply` refuses: a hole that no fact has, or a character that hides. */
function refusedFrom(text: string, facts: AssistContext['facts']): number {
  for (let i = 0; i < text.length; i++) {
    if (HIDDEN.test(text.charAt(i)) || text[i] === '}') return i;
    if (text[i] !== '{') continue;
    HOLE.lastIndex = i;
    const [hole = '', id, name = ''] = HOLE.exec(text) ?? [];
    if (!facts.some((fact) => fact.id === id && fact.holes.includes(name))) return i;
    i += hole.length - 1;
  }
  return -1;
}
/** Where a text begins to hold an address or a token. */
function addressFrom(text: string): number {
  let end = 1;
  while (end < text.length && !holdsAddress(text.slice(0, end))) end++;
  return end - 1;
}

/**
 * Reads the explanation in an answer that is not finished: each piece gives what may be shown after the last one.
 * It stops before what `parseReply` refuses, and waits for the end of a number or of a hole. The whole explanation,
 * once checked, takes the place of these pieces: here a number is one of the request or stops the reading, as what
 * the actions do is only known at the end.
 */
export function createSayReader(
  request: string,
  facts: AssistContext['facts'] = [],
): (piece: string) => string {
  // Not read yet: the beginning of the answer, then what follows the last whole character.
  let rest = '';
  let say = '';
  let shown = 0;
  let hasBegun = false;
  let isOver = false;

  return (piece) => {
    if (isOver) return '';
    rest += piece;
    if (!hasBegun) {
      const start = START.exec(rest);
      if (!start) {
        isOver = rest.length > MAX_SAY;
        return '';
      }
      rest = rest.slice(start[0].length);
      hasBegun = true;
    }
    const whole = WHOLE.exec(rest)?.[0] ?? '';
    say += JSON.parse(`"${whole}"`);
    rest = rest.slice(whole.length);
    let text = say.slice(0, MAX_SAY);
    const isLong = say.length > MAX_SAY;
    // The end of the text, or what JSON refuses.
    let isWhole = rest !== '' && !PART_OF_ESCAPE.test(rest);

    // The first half of a character waits for the other one. Alone, it ends the reading.
    const half = text.search(/\p{Cs}/u);
    if (half >= 0) {
      if (half < text.length - 1 || /[\udc00-\udfff]/.test(text.charAt(half))) isWhole = true;
      text = text.slice(0, half);
    }
    isOver = isWhole || isLong;
    // A hole is shown once it is closed, and never if it is not one.
    const refused = refusedFrom(text, facts);
    if (refused >= 0) text = text.slice(0, refused);
    else if (!isWhole)
      text = text.slice(0, pendingFrom(atomsOf(text), text.length, /^\\u00[c-f]/i.test(rest)));
    if (figuresIn(text, request).length > 0) {
      text = text.slice(0, figureFrom(text, atomsOf(text), request));
      isOver = true;
    }
    // A space: what is on both sides of a hole does not become one word.
    const read = text.replace(/\{[^{}]*\}/g, (hole) => ' '.repeat(hole.length));
    if (holdsAddress(read)) {
      text = text.slice(0, addressFrom(read));
      isOver = true;
    }
    const more = text.slice(shown);
    shown = Math.max(shown, text.length);
    return more;
  };
}
