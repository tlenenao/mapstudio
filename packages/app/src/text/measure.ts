import {
  convert,
  type FontFamily,
  type MeasureText,
  mergeRuns,
  type TextRun,
  type TextStyle,
} from '@mapstudio/core';
import { runClass } from '../page/FrozenText.tsx';
import styles from '../page/frozen-text.module.css';

const FAMILIES: readonly FontFamily[] = ['Source Sans 3', 'Source Serif 4'];
const FONTS_TIMEOUT = 10_000;
const nameOf = ({ family, weight, style }: Pick<FontFace, 'family' | 'weight' | 'style'>) =>
  `${family.replaceAll(/["']/g, '')} ${weight} ${style}`;

// The browser refuses to read a sheet whose own file did not come.
function rulesOf(sheet: CSSStyleSheet): CSSRule[] {
  try {
    return [...sheet.cssRules];
  } catch {
    return [];
  }
}
// A face that failed gives its first failure for ever: only a new one, from the same rule, asks for its file again.
function renew(missing: ReadonlySet<string>): void {
  for (const sheet of document.styleSheets)
    rulesOf(sheet).forEach((rule, i) => {
      if (!(rule instanceof CSSFontFaceRule)) return;
      const read = (name: string) => rule.style.getPropertyValue(name);
      const face = { family: read('font-family'), weight: read('font-weight'), style: read('font-style') };
      if (!missing.has(nameOf(face))) return;
      sheet.deleteRule(i);
      sheet.insertRule(rule.cssText, i);
    });
}

// Every file of both families, and not only those of the letters met so far: a width measured before its file has
// come would be the width of another font, without any error.
export async function loadFonts(): Promise<void> {
  const facesNow = () =>
    [...document.fonts].filter((face) => FAMILIES.some((family) => nameOf(face).startsWith(family)));
  // The page itself may have asked for them since, and failed.
  renew(new Set(facesNow().flatMap((face) => (face.status === 'error' ? nameOf(face) : []))));
  const faces = facesNow();
  if (faces.length === 0) throw new Error(`Fonts not loaded: ${FAMILIES.join(', ')}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, FONTS_TIMEOUT);
  });
  await Promise.race([Promise.allSettled(faces.map((face) => face.load())), late]);
  clearTimeout(timer);
  const missing = new Set(faces.filter(({ status }) => status !== 'loaded').map(nameOf));
  if (missing.size === 0) return;
  renew(missing);
  throw new Error(`Fonts not loaded: ${[...missing].join(', ')}`);
}

export function createMeasureText(): MeasureText {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) throw new Error('No canvas');
  return (text, { family, size, weight }) => {
    pen.font = `${weight} ${convert(size, 'pt', 'px')}px '${family}'`;
    // After the font, which resets nothing today but is the first thing the browser reads.
    pen.textRendering = 'geometricPrecision';
    pen.fontKerning = 'normal';
    return convert(pen.measureText(text).width, 'px', 'mm');
  };
}

function element(className: string, parent: Element): HTMLElement {
  const created = document.createElement('div');
  created.className = className;
  parent.append(created);
  return created;
}
function write(runs: readonly TextRun[], parent: Element): Text[] {
  return runs.map((run) => {
    const span = document.createElement('span');
    span.className = runClass(run);
    const text = document.createTextNode(run.text);
    span.append(text);
    parent.append(span);
    return text;
  });
}
const isBlank = (run: TextRun | undefined) => run !== undefined && run.text.trimEnd() === '';
// Without the spaces at the end, which take no room.
export function trimEnd(runs: readonly TextRun[]): TextRun[] {
  const kept = [...runs];
  while (isBlank(kept.at(-1))) kept.pop();
  const last = kept.pop();
  return last ? [...kept, { ...last, text: last.text.trimEnd() }] : [];
}
// The part of the runs between two positions.
function slice(runs: readonly TextRun[], start: number, end: number): TextRun[] {
  let at = 0;
  return runs.flatMap((run) => {
    const text = run.text.slice(Math.max(0, start - at), Math.max(0, end - at));
    at += run.text.length;
    return text === '' ? [] : [{ ...run, text }];
  });
}

const SOFT_HYPHEN = '\u00ad';

export type Ruler = {
  // Runs of each line, and its natural width in millimetres without the spaces at its end.
  lines(runs: readonly TextRun[], style: TextStyle, width: number): { runs: TextRun[]; width: number }[];
  // From the middle of a line down to its baseline, as a share of the font size.
  baselineOf(family: FontFamily): number;
};

// `host`: a visible part of the page, outside any `transform` or `zoom`.
export function createRuler(host: HTMLElement): Ruler {
  const baselines = new Map<FontFamily, number>();
  function inPage<T>(use: (root: HTMLElement) => T): T {
    const root = element(`${styles.type} ${styles.measure}`, host);
    root.lang = 'fr';
    root.ariaHidden = 'true';
    try {
      return use(root);
    } finally {
      root.remove();
    }
  }
  // Elsewhere, the lines would be wrong without any error. Checked once: the host must not change afterwards.
  inPage((root) => {
    const probe = element('', root);
    probe.style.cssText = 'position: absolute; left: 100mm; top: 50mm';
    const [from, to] = [root.getBoundingClientRect(), probe.getBoundingClientRect()];
    const gap = Math.hypot(
      convert(to.left - from.left, 'px', 'mm') - 100,
      convert(to.top - from.top, 'px', 'mm') - 50,
    );
    if (gap > 0.05) throw new Error('Text cannot be measured here: hidden, zoomed or transformed');
  });
  const dress = (target: HTMLElement, { family, size, weight, lineHeight }: TextStyle) => {
    target.style.fontFamily = `'${family}'`;
    target.style.fontSize = `${size}pt`;
    target.style.fontWeight = String(weight);
    target.style.lineHeight = String(lineHeight);
  };

  // Positions where the browser starts a new line in one paragraph without line feeds.
  function breaksOf(column: HTMLElement, texts: readonly Text[], length: number, row: number): number[] {
    const { top } = column.getBoundingClientRect();
    const starts: number[] = [];
    let total = 0;
    for (const text of texts) {
      starts.push(total);
      total += text.length;
    }
    const range = document.createRange();
    // All rows have the same height, and the middle of a superscript stays in its own.
    const rowOf = (index: number, first: number): number => {
      for (let i = index; i >= first; i--) {
        const n = starts.findLastIndex((start) => start <= i);
        const [node, offset] = [texts[n] as Text, i - (starts[n] as number)];
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        const rect = [...range.getClientRects()].at(-1);
        // A character that is not drawn belongs to the row before it.
        if (rect) return Math.floor((rect.top + rect.bottom - 2 * top) / 2 / row);
      }
      return -1;
    };
    const breaks: number[] = [];
    let start = 0;
    let step = 64;
    while (start < length) {
      const current = rowOf(start, start);
      // The rows only go down: from the length of the line before, then by halves.
      let [low, high] = [start, start + step];
      while (high < length && rowOf(high, start) <= current) [low, high] = [high, high + step];
      high = Math.min(high, length);
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (rowOf(middle, start) <= current) low = middle;
        else high = middle;
      }
      if (high < length) breaks.push(high);
      step = Math.max(8, Math.ceil((high - start) * 1.25));
      start = high;
    }
    return breaks;
  }

  return {
    lines: (runs, style, width) =>
      inPage((root) => {
        dress(root, style);
        const row = convert(style.size * style.lineHeight, 'pt', 'px');
        const text = runs.map((run) => run.text).join('');
        const parts: { runs: TextRun[]; hyphen: boolean }[] = [];
        for (let from = 0; from < text.length; ) {
          const feed = text.indexOf('\n', from);
          const to = feed === -1 ? text.length : feed;
          const inside = slice(runs, from, to);
          const column = element(styles.column as string, root);
          column.style.width = `${width}mm`;
          const breaks = breaksOf(column, write(inside, column), to - from, row).map((at) => from + at);
          const ends = [...breaks, to];
          ends.forEach((end, i) => {
            const start = i === 0 ? from : (ends[i - 1] as number);
            // The line feed stays at the end of its line.
            const last = end === to && feed !== -1 ? end + 1 : end;
            parts.push({
              runs: slice(runs, start, last),
              hyphen: end < to && text[end - 1] === SOFT_HYPHEN,
            });
          });
          from = to + (feed === -1 ? 0 : 1);
        }
        const lines = parts
          .map(({ runs: part, hyphen }) => {
            const shown = part.map((run) => ({ ...run, text: run.text.replaceAll(SOFT_HYPHEN, '') }));
            const line = mergeRuns(shown.filter((run) => run.text !== ''));
            const last = line.at(-1);
            // Its own run, see `readableText`.
            return hyphen && last ? [...line, { ...last, text: '-' }] : line;
          })
          .filter((line) => line.length > 0);
        // Drawn again one by one, hyphens included: their real widths, kerning included.
        root.replaceChildren();
        const singles = lines.map((line) => {
          const single = element(styles.single as string, root);
          write(trimEnd(line), single);
          return single;
        });
        return lines.map((line, i) => ({
          runs: line,
          width: convert((singles[i] as HTMLElement).getBoundingClientRect().width, 'px', 'mm'),
        }));
      }),
    baselineOf(family) {
      const known = baselines.get(family);
      if (known !== undefined) return known;
      // Very large, because the browser rounds the metrics to a pixel.
      const size = 1000;
      const measured = inPage((root) => {
        dress(root, { family, size, weight: 400, lineHeight: 1, color: '#000000' });
        const line = element(styles.single as string, root);
        const probe = document.createElement('span');
        probe.style.display = 'inline-block';
        line.append('x', probe);
        const { top, height } = line.getBoundingClientRect();
        return (probe.getBoundingClientRect().bottom - top - height / 2) / convert(size, 'pt', 'px');
      });
      baselines.set(family, measured);
      return measured;
    },
  };
}
