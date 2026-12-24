import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  type ComputedDocument,
  computedDocumentSchema,
  DEFAULT_THEME,
  type FrozenLine,
  type FrozenParagraph,
  frozenLayoutSchema,
  type Paragraph,
  type TextRun,
} from '../schema/index.ts';
import {
  canReuse,
  frozenLayoutOf,
  hyphenate,
  missingGlyphs,
  plainText,
  prepare,
  readableText,
  styleOf,
  textKey,
  typeset,
} from './index.ts';

// `·`: U+00AD, `_`: U+202F, `~`: U+00A0.
const show = (text: string) =>
  text.replaceAll('\u00ad', '·').replaceAll('\u202f', '_').replaceAll('\u00a0', '~');
const paragraph = (...runs: (string | TextRun)[]): Paragraph => ({
  kind: 'body',
  align: 'left',
  runs: runs.map((run) => (typeof run === 'string' ? { text: run } : run)),
});
const body = styleOf('body', 'body', DEFAULT_THEME, 10).style;

describe('hyphenate', () => {
  test.each([
    ['développement', 'dé·ve·lop·pe·ment'],
    ['Développement', 'Dé·ve·lop·pe·ment'],
    ['aujourd’hui, à fréquentation', 'au·jourd’hui, à fré·quen·ta·tion'],
    ["l'affluence", "l'af·fluence"],
    ['eau', 'eau'],
    ['rendez-vous', 'ren·dez-vous'],
    ['«\u00a0fréquentation\u00a0»', '«~fré·quen·ta·tion~»'],
  ])('%s', (text, expected) => {
    expect(show(hyphenate(text))).toBe(expected);
  });
  test.each([
    'https://exemple.example/developpement/frequentation',
    'developpement@frequentation.example',
    'dossier/developpement',
    'developpement2024',
    'frequentation_annuelle',
    'DÉVELOPPEMENT',
    'developpementDurable',
    // The author has already said where to break it.
    'fréquen\u00adtation',
    'x'.repeat(5000),
  ])('leaves %s as it is', (text) => {
    expect(hyphenate(text)).toBe(text);
  });
});

test('a soft hyphen stays only between two letters: it must not cut a number', () => {
  expect(show(hyphenate('12\u00ad345 a\u00ad b\u00ad\u00adc e\u0301\u00adt'))).toBe('12345 a bc e\u0301·t');
});

test('a title keeps the soft hyphens of its author, and only between letters', () => {
  expect(prepare([{ text: 'Répa\u00adration des 12\u00ad345 participations' }], false)).toEqual([
    { text: 'Répa\u00adration des 12345 participations' },
  ]);
});

describe('typeset', () => {
  test.each([
    ['Bilan : l\'été "doux" ?', 'Bilan~: l’été «~doux~»_?'],
    ['12 %', '12_%'],
    ['1 234 €', '1_234~€'],
    ['de 1 234 567 à 2 345 678,5', 'de 1_234_567 à 2_345_678,5'],
    // Two numbers side by side, not one.
    ['en 2024 125 vélos', 'en 2024 125 vélos'],
    ['en 2024 125 000 vélos', 'en 2024 125_000 vélos'],
    ['Quoi ?! Non ; si !', 'Quoi_?! Non_; si_!'],
    ['« doux »', '«~doux~»'],
    ['l\'"été"', 'l’«~été~»'],
    ['"un "deux" trois"', '«~un «~deux~» trois~»'],
    ['("doux")', '(«~doux~»)'],
    ['un ""mot""’', 'un «~«~mot~»~»’'],
    ['"https://a.example"', '«~https://a.example~»'],
    ["d'a.example et l'11 mai", 'd’a.example et l’11 mai'],
    ['écran de 5" et 7"', 'écran de 5" et 7"'],
    ['un\ttab\r\nligne\rligne\u2028ligne', 'un tab\nligne\nligne\nligne'],
  ])('%s', (text, expected) => {
    expect(show(typeset(text))).toBe(expected);
  });
  test.each([
    '10:30',
    'de 10:30 à 11:45',
    'https://a.example',
    'https://a.example/l\'ete?a=1&b="2"',
    'nom@a.example',
    '01 23 45 67 89',
    '0800 123 456',
    '+33 612 345 678',
    '123 456 789 00012',
    'AB12 345',
    '3,141 592',
    '{"a":1,"b":"c"}',
    'x="1"',
    'a ?b :c !important %d',
  ])('leaves %s as it is', (text) => {
    expect(typeset(text)).toBe(text);
  });

  // Seeded: the same texts at each run.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const pieces = [
    ...[' ', ' ', ' ', ' ', '\u00a0', '\u202f', '\n', '\r', '\t', '\u2028', '\u00ad', '\u200d', '\u200f'],
    ...['"', '"', "'", "'", '«', '»', '’', '(', ')', '[', '…', '-', '–', '/', '.', ',', '=', '{', '_', '@'],
    ...[':', ';', '!', '?', '%', '€', '1', '23', '456', '2024', '0', '10:30', '://', '5"'],
    ...['a', 'été', 'l', 'fréquentation', 'DÉVELOPPEMENT', 'développement', 'e\u0301', '\u0301'],
    ...['👩‍👩‍👧', '😀', 'שלום', 'مرحبا', '١٢', 'a.example', 'İ', '★'],
  ];
  const texts = (count: number) => {
    const next = random(18);
    return Array.from({ length: count }, () =>
      Array.from({ length: Math.floor(next() * 14) }, () => pieces[Math.floor(next() * pieces.length)]).join(
        '',
      ),
    );
  };
  // Everything that typography may change, removed.
  const bare = (text: string) => text.replace(/[\s\u00ad"'’«»]/gu, '');
  test('any text: applied twice it changes nothing more, and nothing is lost or moved', () => {
    for (const text of texts(30_000)) {
      const once = typeset(text);
      expect(typeset(once), JSON.stringify(text)).toBe(once);
      expect(bare(once), JSON.stringify(text)).toBe(bare(text));
      const cut = hyphenate(once);
      expect(hyphenate(cut), JSON.stringify(text)).toBe(cut);
      expect(cut.replaceAll('\u00ad', '')).toBe(once.replaceAll('\u00ad', ''));
      expect(cut.isWellFormed()).toBe(true);
    }
  });
  test('any text: the same result however it is split into runs', () => {
    for (const text of texts(3000)) {
      if (text === '') continue;
      const middle = Math.floor(text.length / 2);
      const runs = [
        { text: text.slice(0, middle), bold: true },
        { text: text.slice(middle), italic: true },
      ];
      const whole = hyphenate(typeset(text));
      expect(
        prepare(runs.filter((run) => run.text !== ''))
          .map((run) => run.text)
          .join(''),
      ).toBe(whole);
    }
  });
  test('hostile texts take a time in proportion to their length', () => {
    for (const piece of ['(', '"', ' ', "a'", '1 234 ', '123 ', '"a ', 'é', '\u00ad', '.', 'a.', ' ?', '\r'])
      for (const end of ['', 'x', '"']) {
        const text = piece.repeat(200_000 / piece.length) + end;
        const start = performance.now();
        hyphenate(typeset(text));
        expect(performance.now() - start, JSON.stringify(piece + end)).toBeLessThan(1500);
      }
  });
});

describe('prepare', () => {
  test('reads the paragraph as a whole, whatever its runs', () => {
    const runs = prepare([
      { text: '"' },
      { text: 'Bilan', bold: true },
      { text: '" : l' },
      { text: "'", italic: true },
      { text: 'été' },
    ]);
    expect(runs.map((run) => show(run.text))).toEqual(['«~', 'Bilan', '~»~: l', '’', 'été']);
    expect(runs[1]).toEqual({ text: 'Bilan', bold: true });
  });
  test('drops a run left without text', () => {
    expect(prepare([{ text: 'a' }, { text: '\r', bold: true }, { text: '\nb' }])).toEqual([
      { text: 'a' },
      { text: '\nb' },
    ]);
  });
});

describe('missingGlyphs', () => {
  test('finds nothing to report in French text', () => {
    for (const family of ['Source Sans 3', 'Source Serif 4'] as const) {
      expect(missingGlyphs([paragraph('É œ ’ « » − \u202f € • … e\u0301 ł\n\u00ad')], family)).toEqual([]);
    }
  });
  test('names each character once, emoji whole', () => {
    expect(missingGlyphs([paragraph('★ a ★'), paragraph('👩‍👩‍👧 ש')], 'Source Sans 3')).toEqual([
      '★',
      '👩‍👩‍👧',
      'ש',
    ]);
  });
  test('knows the characters of the font files', () => {
    const root = resolve(import.meta.dirname, '../../../..');
    const script = resolve(root, 'scripts/font-coverage.mjs');
    execFileSync(process.execPath, [script, '--check'], { cwd: root, stdio: 'pipe' });
  });
});

describe('textKey', () => {
  const key = (change: Partial<Paragraph> = {}, style = body, width = 80) =>
    textKey({ ...paragraph('Bilan'), ...change }, style, width);
  test('is 16 hexadecimal digits', () => {
    expect(key()).toMatch(/^[0-9a-f]{16}$/);
  });
  test('changes with the text, its marks, its style and its width', () => {
    const keys = [
      key(),
      key({ runs: [{ text: 'Bilans' }] }),
      key({ runs: [{ text: 'Bilan', bold: true }] }),
      key({ runs: [{ text: 'Bilan', italic: true }] }),
      key({ runs: [{ text: 'Bilan', position: 'super' }] }),
      key({ align: 'justify' }),
      key({ kind: 'bullet' }),
      key({}, { ...body, size: 11 }),
      key({}, { ...body, family: 'Source Serif 4' }),
      key({}, body, 80.02),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
  test('is the same for the same text, whatever the order of the properties or the split into runs', () => {
    // PostgreSQL stores the properties of an object in its own order.
    const { family, ...rest } = body;
    const stored = { runs: [{ bold: true, text: 'Bilan' }], align: 'left', kind: 'body' } as const;
    const typed = { kind: 'body', align: 'left', runs: [{ text: 'Bilan', bold: true }] } as const;
    expect(textKey({ ...stored, runs: [...stored.runs] }, { ...rest, family }, 80)).toBe(
      textKey({ ...typed, runs: [...typed.runs] }, body, 80.001),
    );
    expect(key({ runs: [{ text: 'Bi' }, { text: 'lan', bold: false }] })).toBe(key());
  });
});

describe('styleOf', () => {
  const of = (...[role, kind, size = 10]: [...Parameters<typeof styleOf>] | [never, never, number?]) =>
    styleOf(role, kind, DEFAULT_THEME, size as number);
  test('gives the title its level and its size', () => {
    expect(styleOf('title', 'heading', DEFAULT_THEME, 10)).toEqual({
      tag: 'h1',
      style: { family: 'Source Serif 4', size: 26, lineHeight: 1.15, weight: 700, color: '#000000' },
    });
  });
  test('sources are never under 7 points', () => {
    expect(styleOf('sources', 'body', DEFAULT_THEME, 10)).toMatchObject({ tag: 'p', style: { size: 8 } });
    expect(styleOf('sources', 'body', DEFAULT_THEME, 8).style.size).toBe(7);
  });
  test('gives each paragraph its element', () => {
    const tags = (role: Parameters<typeof styleOf>[0]) =>
      (['heading', 'body', 'bullet'] as const).map((kind) => of(role as never, kind as never).tag);
    expect(tags('title')).toEqual(['h1', 'h1', 'li']);
    expect(tags('subtitle')).toEqual(['h2', 'p', 'li']);
    expect(tags('body')).toEqual(['h2', 'p', 'li']);
    expect(tags('sources')).toEqual(['p', 'p', 'li']);
  });
});

test('plainText gives the text without its marks', () => {
  expect(plainText([paragraph('a', { text: 'b', bold: true }), paragraph(), paragraph('c')])).toBe('ab\n\nc');
});

// Two lines cut inside "fréquentation", as the application freezes them.
const lineHeight = (body.size * body.lineHeight * 25.4) / 72;
const line = (runs: TextRun[], row: number, change: Partial<FrozenLine> = {}): FrozenLine => ({
  runs,
  x: 0,
  width: 30,
  baseline: (row + 0.7) * lineHeight,
  wordSpacing: 0,
  ...change,
});
const text = paragraph('La fréquentation : ', { text: 'forte', bold: true });
const lines = [
  line([{ text: 'La fréquen' }, { text: '-' }], 0),
  line([{ text: 'tation\u00a0: ' }, { text: 'forte', bold: true }], 1),
];
const frozen = { height: 2 * lineHeight, lines };

describe('readableText', () => {
  test('puts the words back together', () => {
    expect(readableText({ tag: 'p', lines })).toBe('La fréquentation\u00a0: forte');
  });
  test('keeps a hyphen that belongs to the text, and leaves the bullet out', () => {
    const list = [
      line([{ text: '•' }], 0),
      line([{ text: 'un rendez-' }], 0),
      line([{ text: 'vous' }, { text: '-', bold: true }], 1),
      line([{ text: 'là' }], 2),
    ];
    expect(readableText({ tag: 'li', lines: list })).toBe('un rendez-vous-là');
  });
});

describe('canReuse', () => {
  const accepts = (saved: Pick<FrozenParagraph, 'height' | 'lines'>, of = text, width = 40) =>
    canReuse(saved, of, body, width);
  test('accepts lines that give the paragraph back, wherever they are cut', () => {
    expect(accepts(frozen)).toBe(true);
    expect(
      accepts({
        ...frozen,
        lines: [
          line([{ text: 'La ' }], 0),
          line([{ text: 'fréquentation\u00a0: ' }, { text: 'forte', bold: true }], 1),
        ],
      }),
    ).toBe(true);
    expect(accepts({ height: lineHeight, lines: [] }, paragraph())).toBe(true);
  });
  const withRuns = (...runs: TextRun[]) => ({ ...frozen, lines: [line(runs, 0), lines[1] as FrozenLine] });
  test.each([
    ['another text', withRuns({ text: 'La défaite' }, { text: '-' })],
    ['a missing line', { height: lineHeight, lines: lines.slice(0, 1) }],
    ['no line', { height: lineHeight, lines: [] }],
    ['lines in another order', { ...frozen, lines: lines.toReversed() }],
    ['other marks', withRuns({ text: 'La fréquen', bold: true }, { text: '-', bold: true })],
    ['a hyphen that is not at a cut', withRuns({ text: 'La fréquen-' })],
    ['a hyphen of another style', withRuns({ text: 'La fréquen' }, { text: '-', italic: true })],
    ['an added invisible character', withRuns({ text: 'La \u200bfréquen' }, { text: '-' })],
    ['another height', { ...frozen, height: 500 }],
    ['a line out of its row', { ...frozen, lines: [lines[0], line(lines[1]?.runs ?? [], 0)] }],
    ['a line out of the frame', { ...frozen, lines: [lines[0], { ...lines[1], x: 500 }] }],
    ['a line before the frame', { ...frozen, lines: [lines[0], { ...lines[1], x: -5 }] }],
    ['words spread out of the frame', { ...frozen, lines: [{ ...lines[0], wordSpacing: 41 }, lines[1]] }],
    ['words over each other', { ...frozen, lines: [{ ...lines[0], wordSpacing: -1 }, lines[1]] }],
  ])('refuses %s', (_, saved) => {
    expect(accepts(saved as FrozenParagraph)).toBe(false);
  });
  test('a hyphen is accepted only inside a word', () => {
    const number = paragraph('Total 12345');
    const cut = [line([{ text: 'Total 12' }, { text: '-' }], 0), line([{ text: '345' }], 1)];
    expect(accepts({ ...frozen, lines: cut }, number)).toBe(false);
  });
  test('a list needs its bullet', () => {
    const item: Paragraph = { ...paragraph('Un'), kind: 'bullet' };
    const bullet = line([{ text: '•' }], 0);
    const one = line([{ text: 'Un' }], 0, { x: 4 });
    expect(accepts({ height: lineHeight, lines: [bullet, one] }, item)).toBe(true);
    expect(accepts({ height: lineHeight, lines: [one] }, item)).toBe(false);
    expect(accepts({ height: lineHeight, lines: [line([{ text: 'Faux' }], 0), one] }, item)).toBe(false);
  });
  test('ignores the soft hyphens typed by the author', () => {
    expect(accepts(frozen, paragraph('La fré\u00adquentation : ', { text: 'forte', bold: true }))).toBe(true);
  });
});

describe('frozenLayoutOf', () => {
  const withParagraphs = (paragraphs: FrozenParagraph[]): ComputedDocument => ({
    version: 1,
    title: 'Bilan',
    language: 'fr',
    bleed: 0,
    theme: DEFAULT_THEME,
    pages: [
      {
        format: 'a4-portrait',
        blocks: [
          {
            id: 'a',
            rect: { x: 0, y: 0, width: 80, height: 40 },
            rotation: 0,
            alt: null,
            content: { kind: 'text', paragraphs },
          },
          {
            id: 'b',
            rect: { x: 0, y: 40, width: 80, height: 40 },
            rotation: 0,
            alt: null,
            content: {
              kind: 'drawing',
              caption: paragraphs.slice(0, 1).map((p) => ({ ...p, key: 'caption' })),
              drawing: { tag: 'svg', attributes: {}, children: [] },
              drawingRect: { x: 0, y: 0, width: 80, height: 30 },
            },
          },
          {
            id: 'c',
            rect: { x: 0, y: 80, width: 80, height: 1 },
            rotation: 0,
            alt: null,
            content: { kind: 'shape', shape: 'line', fill: '#000000' },
          },
        ],
      },
    ],
    files: [],
    metadata: { author: '', date: '2026-01-15T10:00:00Z', revision: 1 },
  });
  const one = (key: string): FrozenParagraph => ({ tag: 'p', style: body, y: 0, key, ...frozen });
  test('keeps each key once, captions included', () => {
    const document = computedDocumentSchema.parse(withParagraphs([one('k1'), one('k2'), one('k1')]));
    const layout = frozenLayoutOf(document);
    expect(layout.paragraphs.map(({ key }) => key)).toEqual(['k1', 'k2', 'caption']);
    expect(layout.paragraphs[0]).toEqual({ key: 'k1', ...frozen });
    expect(frozenLayoutSchema.parse(layout)).toEqual(layout);
  });
  test('stays within what can be saved', () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({ ...one(`k${i}`), lines: [] }));
    expect(frozenLayoutSchema.safeParse(frozenLayoutOf(withParagraphs(many))).success).toBe(true);
  });
});
