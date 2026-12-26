import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  type ComputedDocument,
  computedDocumentSchema,
  contrastRatio,
  DEFAULT_THEME,
  type Definition,
  type FrozenLine,
  type FrozenParagraph,
  frozenLayoutSchema,
  newDefinition,
  type PageTheme,
  type Paragraph,
  pageOf,
  type TextRole,
  type TextRun,
} from '../schema/index.ts';
import { DEFAULT_CHARTER, SKINS, themeOf } from '../theme/index.ts';
import {
  authoredLayout,
  canReuse,
  frozenLayoutOf,
  hyphenate,
  missingGlyphs,
  plainText,
  prepare,
  readableText,
  savedLines,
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
    'developpement.frequentation',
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

test('a title: only the words that would be cut are hyphenated, capitals included', () => {
  const runs = [{ text: 'Ré\u00adparer le DÉVELOP' }, { text: 'PEMENT régional', italic: true }];
  // Position in the text shown, without its soft hyphens, inside the third word.
  const cut = prepare(runs, [15]).map((run) => show(run.text));
  expect(cut).toEqual(['Ré·parer le DÉ·VE·LOP·', 'PE·MENT régional']);
  // Cut after the apostrophe: a better place is before it.
  expect(prepare([{ text: "Fait aujourd'hui" }], [14]).map((run) => show(run.text))).toEqual([
    'Fait au·jourd’hui',
  ]);
  // Between two words, no word is cut.
  expect(prepare(runs, [8, 11]).map((run) => show(run.text))).toEqual([
    'Ré·parer le DÉVELOP',
    'PEMENT régional',
  ]);
});

test('a soft hyphen stays only between two letters: it must not cut a number', () => {
  expect(show(hyphenate('12\u00ad345 a\u00ad b\u00ad\u00adc e\u0301\u00adt'))).toBe('12345 a bc e\u0301·t');
});

test('a title keeps the soft hyphens of its author, and only between letters', () => {
  expect(prepare([{ text: 'Répa\u00adration des 12\u00ad345 participations' }], [])).toEqual([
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
    ['1 250 m² et 3 km', '1_250~m² et 3~km'],
    ['de 9 h à 18 h 30, 17 km/h', 'de 9~h à 18~h 30, 17~km/h'],
    ['48 GWh, 1,4 °C, 450 k€, 5 €/m²', '48~GWh, 1,4~°C, 450~k€, 5~€/m²'],
    ['voir le n° 12, p. 24', 'voir le n°~12, p.~24'],
    ['N° 12, pp. 24-25, 5 mn', 'N°~12, pp.~24-25, 5~mn'],
    ['M. Durand et Mme Martin', 'M.~Durand et Mme~Martin'],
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
    // Not units.
    'en 2019 l’atelier',
    'en 2024 m’a',
    '5 minutes',
    '12 habitants',
    '3 s’il',
    'cap. 24 et AM. Durand',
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
    ...[
      'm²',
      'm',
      'h',
      'km/h',
      '°C',
      'k€',
      'GWh',
      'n°',
      'p.',
      'M.',
      'Mme',
      'Durand',
      'a',
      'été',
      'l',
      'fréquentation',
      'DÉVELOPPEMENT',
      'développement',
      'e\u0301',
      '\u0301',
    ],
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
      key({}, { ...body, lineHeight: 1.5 }),
      key({}, { ...body, weight: 700 }),
      key({}, { ...body, color: '#123456' }),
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
  test('the other roles', () => {
    const of = (role: TextRole) => {
      const { tag, style } = styleOf(role, 'body', DEFAULT_THEME, 10);
      return [tag, style.size, style.weight, style.family === DEFAULT_THEME.fonts.title];
    };
    expect(of('overline')).toEqual(['p', 9, 700, false]);
    expect(of('standfirst')).toEqual(['p', 12, 400, false]);
    expect(of('takeaways')).toEqual(['p', 10.5, 400, false]);
    expect(of('quote')).toEqual(['p', 13, 400, true]);
    expect(of('note')).toEqual(['p', 8, 400, false]);
    // As the sources: still readable once printed.
    expect(styleOf('note', 'body', DEFAULT_THEME, 8).style.size).toBe(7);
  });
  test('takes the weight of the titles from the theme, and their colour from the band of the panels', () => {
    const sober = themeOf('sober@1', SKINS) as PageTheme;
    const institutional = themeOf('institutional@1', SKINS) as PageTheme;
    for (const [role, kind] of [
      ['title', 'body'],
      ['body', 'heading'],
    ] as const) {
      expect(styleOf(role, kind, sober, 10).style).toMatchObject({ weight: 400, color: '#000000' });
      expect(styleOf(role, kind, institutional, 10).style.weight).toBe(700);
    }
    expect(styleOf('overline', 'body', sober, 10).style.weight).toBe(700);
    // The colour of a charter may be too light to be read.
    for (const primary of ['#1f5a96', '#ffe14a']) {
      const { colors } = DEFAULT_CHARTER;
      const charter = { ...DEFAULT_CHARTER, colors: { ...colors, primary } };
      const theme = themeOf('institutional@1', SKINS, charter) as PageTheme;
      const { color } = styleOf('title', 'body', theme, 10).style;
      expect(contrastRatio(color, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(color).not.toBe('#000000');
    }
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
    ['a line a little out of the frame', { ...frozen, lines: [lines[0], { ...lines[1], x: 11 }] }],
    ['a line moved inside the frame', { ...frozen, lines: [lines[0], { ...lines[1], x: 5 }] }],
    ['a line wider than the frame', { ...frozen, lines: [{ ...lines[0], width: 52 }, lines[1]] }],
    ['words spread without justification', { ...frozen, lines: [{ ...lines[0], wordSpacing: 1 }, lines[1]] }],
    [
      'two lines almost on each other',
      {
        ...frozen,
        lines: [
          { ...lines[0], baseline: 0.99 * lineHeight },
          { ...lines[1], baseline: 1.01 * lineHeight },
        ],
      },
    ],
  ])('refuses %s', (_, saved) => {
    expect(accepts(saved as FrozenParagraph)).toBe(false);
  });
  test('refuses a line feed inside a line, drawn over the next one', () => {
    const two = paragraph('Un\nDeux');
    const cut = [line([{ text: 'Un\n' }], 0), line([{ text: 'Deux' }], 1)];
    expect(accepts({ ...frozen, lines: cut }, two)).toBe(true);
    expect(accepts({ height: lineHeight, lines: [line([{ text: 'Un\nDeux' }], 0)] }, two)).toBe(false);
  });
  test('justified words end inside the frame', () => {
    const justified = { ...text, align: 'justify' as const };
    const spread = (wordSpacing: number) => ({
      ...frozen,
      lines: [{ ...lines[0], wordSpacing } as FrozenLine, lines[1] as FrozenLine],
    });
    // One space in the first line, 10 mm free.
    expect(accepts(spread(10), justified)).toBe(true);
    expect(accepts(spread(10.2), justified)).toBe(false);
  });
  test.each([
    ['center', 5],
    ['right', 10],
  ] as const)('a line aligned to the %s stands where its width puts it', (align, x) => {
    const at = (place: number) => ({ ...frozen, lines: lines.map((one) => ({ ...one, x: place })) });
    expect(accepts(at(x), { ...text, align })).toBe(true);
    for (const wrong of [0, x - 1, x + 1]) expect(accepts(at(wrong), { ...text, align })).toBe(false);
  });
  test('one character may be wider than its column, by itself', () => {
    const one = (width: number, wordSpacing = 0) =>
      accepts(
        { height: lineHeight, lines: [line([{ text: '😀 a' }], 0, { width, wordSpacing })] },
        { ...paragraph('😀 a'), align: 'justify' },
        1,
      );
    expect(one(5)).toBe(true);
    expect(one(5, 0.5)).toBe(false);
    expect(one(12)).toBe(false);
  });
  test('a hyphen is accepted only inside a word', () => {
    const number = paragraph('Total 12345');
    const cut = [line([{ text: 'Total 12' }, { text: '-' }], 0), line([{ text: '345' }], 1)];
    expect(accepts({ ...frozen, lines: cut }, number)).toBe(false);
  });
  test('a list needs its bullet, at its place', () => {
    const item: Paragraph = { ...paragraph('Un'), kind: 'bullet' };
    const bullet = line([{ text: '•' }], 0, { width: 2 });
    const one = line([{ text: 'Un' }], 0, { x: (1.2 * body.size * 25.4) / 72 });
    const list = (...all: FrozenLine[]) => accepts({ height: lineHeight, lines: all }, item);
    expect(list(bullet, one)).toBe(true);
    expect(list(one)).toBe(false);
    expect(list({ ...bullet, runs: [{ text: 'Faux' }] }, one)).toBe(false);
    expect(list({ ...bullet, x: 3 }, one)).toBe(false);
    expect(list({ ...bullet, baseline: 0.5 * lineHeight }, one)).toBe(false);
    expect(list({ ...bullet, wordSpacing: 1 }, one)).toBe(false);
    expect(list(bullet, { ...one, x: 0 })).toBe(false);
  });
  test('ignores the soft hyphens typed by the author', () => {
    expect(accepts(frozen, paragraph('La fré\u00adquentation : ', { text: 'forte', bold: true }))).toBe(true);
  });
});

describe('savedLines', () => {
  const entry = (key: string) => ({ key, ...frozen });
  test('one bad entry does not lose the others', () => {
    const saved = { version: 1, paragraphs: [entry('a'), { ...entry('b'), height: -1 }, null, entry('c')] };
    expect([...savedLines(saved)]).toEqual([
      ['a', entry('a')],
      ['c', entry('c')],
    ]);
  });
  test('nothing to read, another version or too much: no line', () => {
    const many = Array.from({ length: 60_000 }, () => 0);
    for (const saved of [
      null,
      undefined,
      [],
      { version: 2, paragraphs: [entry('a')] },
      { version: 1, paragraphs: 'a' },
      { version: 1, paragraphs: [entry('a'), ...many] },
    ])
      expect(savedLines(saved).size).toBe(0);
  });
});

describe('frozenLayoutOf', () => {
  const withParagraphs = (paragraphs: FrozenParagraph[]): ComputedDocument => ({
    version: 2,
    title: 'Bilan',
    language: 'fr',
    bleed: 0,
    theme: DEFAULT_THEME,
    pages: [
      {
        title: 'Page 1',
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
              caption: paragraphs.slice(0, 1).map((p) => ({ ...p, tag: 'h2' as const, key: 'caption' })),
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
    metadata: { author: '', date: '2026-01-15T10:00:00Z', revision: 1, sources: [], dataDate: null },
  });
  const one = (key: string): FrozenParagraph => ({ tag: 'p', style: body, y: 0, key, ...frozen });
  const said = (text: string): FrozenParagraph => ({ ...one('said'), lines: [line([{ text }], 0)] });
  const withText = (text: string): Definition => {
    const definition = newDefinition('page-1');
    pageOf(definition).blocks.push({
      ...{
        id: 'a',
        type: 'text',
        role: 'body',
        mode: 'locked',
        alt: null,
        group: null,
        text: [paragraph(text)],
      },
      placement: { mode: 'grid', slot: 'main', order: 0, span: null },
    });
    return definition;
  };
  // The one of `frozen`, as it was typed.
  const written = withText('La fréquentation : forte');
  test('keeps each key once, captions included', () => {
    const document = computedDocumentSchema.parse(withParagraphs([one('k1'), one('k2'), one('k1')]));
    const layout = frozenLayoutOf(document, written);
    expect(layout.paragraphs.map(({ key }) => key)).toEqual(['k1', 'k2', 'caption']);
    expect(layout.paragraphs[0]).toEqual({ key: 'k1', ...frozen });
    expect(frozenLayoutSchema.parse(layout)).toEqual(layout);
  });
  test('saves the title of a drawing, and never what is said beside its values', () => {
    const document = withParagraphs([one('k1')]);
    const { content } = document.pages[0]?.blocks[1] ?? {};
    if (content?.kind !== 'drawing') throw new Error(content?.kind);
    // « Son secteur : 35 », or the message of an error.
    content.caption.push(one('note'));
    expect(frozenLayoutOf(document, written).paragraphs.map(({ key }) => key)).toEqual(['k1', 'caption']);
  });
  test('saves the lines of a caption without the room that its panel leaves beside them', () => {
    const plain = withParagraphs([one('k1')]);
    const moved = structuredClone(plain);
    const { content } = moved.pages[0]?.blocks[1] ?? {};
    if (content?.kind !== 'drawing') throw new Error(content?.kind);
    content.caption = content.caption.map((caption) => ({
      ...caption,
      lines: caption.lines.map((line) => ({ ...line, x: line.x + 4.2 })),
    }));
    expect(frozenLayoutOf(moved, written).paragraphs).toHaveLength(2);
    expect(frozenLayoutOf(moved, written)).toEqual(frozenLayoutOf(plain, written));
  });
  test('leaves out what the page wrote from the data: other people read these lines', () => {
    const page = withParagraphs([one('k1'), said('Zone 0 : 4\u202f217 dossiers')]);
    expect(frozenLayoutOf(page, written).paragraphs.map(({ key }) => key)).toEqual(['k1', 'caption']);
    // The author removed that text since.
    expect(frozenLayoutOf(page, newDefinition('page-1')).paragraphs).toEqual([]);
  });
  test('finds a text that the author wrote, whatever its typography, its cuts and its bullet', () => {
    const [bullet, ...rest] = ['•', "L'ate", 'lier : 1 200'].map(typeset).map((text) => line([{ text }], 0));
    rest[0]?.runs.push({ text: '-' });
    const layout = {
      version: 1 as const,
      paragraphs: [{ key: 'a', height: 5, lines: [bullet as FrozenLine, ...rest] }],
    };
    expect(authoredLayout(withText("L'ate\u00adlier : 1 200"), layout)).toEqual(layout);
    expect(authoredLayout(withText('atelier'), layout).paragraphs).toEqual([]);
  });
  test('stays within what can be saved', () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({ ...one(`k${i}`), lines: [] }));
    expect(frozenLayoutSchema.safeParse(frozenLayoutOf(withParagraphs(many), written)).success).toBe(true);
  });
});
