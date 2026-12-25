import type { FrozenParagraph, Paragraph } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import type { Kit } from './pages/text.tsx';

declare const kit: Kit;
type Drawn = { text: string; x: number; end: number; baseline: number; rows: number };

const open = async (page: Page) => {
  await page.goto('/tests/pages/text.html');
  await page.waitForFunction(() => 'kit' in window);
};
// Freezes and draws the samples.
const drawSamples = (page: Page, printing = false) =>
  page.evaluate(async (print) => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const blocks = [];
    for (const [name, input] of Object.entries(kit.samples))
      blocks.push({ name, width: input.width, paragraphs: await measurer.freeze(input) });
    kit.show(blocks, print);
    return blocks;
  }, printing);
// Reads the lines drawn with the ranges of the browser, in millimetres from their paragraph.
const readDrawn = (page: Page) =>
  page.evaluate(() => {
    const mm = (px: number) => kit.convert(px, 'px', 'mm');
    return [...document.querySelectorAll<HTMLElement>('[data-name]')].map((block) => ({
      name: block.dataset.name,
      paragraphs: [...block.querySelectorAll<HTMLElement>('[data-paragraph]')].map((paragraph) => {
        const origin = paragraph.getBoundingClientRect();
        return [...paragraph.querySelectorAll<HTMLElement>('[data-line]')].map((line): Drawn => {
          const texts: Text[] = [];
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) texts.push(walker.currentNode as Text);
          const text = texts.map((node) => node.data).join('');
          let left = text.length - text.trimEnd().length;
          const range = document.createRange();
          range.setStart(texts[0] as Text, 0);
          for (const node of texts.toReversed()) {
            const kept = Math.max(0, node.length - left);
            left -= node.length - kept;
            if (kept === 0) continue;
            range.setEnd(node, kept);
            break;
          }
          const rects = [...range.getClientRects()];
          const probe = document.createElement('span');
          probe.style.display = 'inline-block';
          line.append(probe);
          const baseline = probe.getBoundingClientRect().bottom;
          probe.remove();
          return {
            text,
            x: mm(Math.min(...rects.map((r) => r.left)) - origin.left),
            end: mm(Math.max(...rects.map((r) => r.right)) - origin.left),
            baseline: mm(baseline - origin.top),
            // A line that wraps goes back to the left.
            rows: 1 + rects.filter((r, i) => i > 0 && r.left < (rects[i - 1] as DOMRect).left).length,
          };
        });
      }),
    }));
  });
const textOf = (line: FrozenParagraph['lines'][number]) => line.runs.map((run) => run.text).join('');

test.beforeEach(async ({ page }) => open(page));

test('draws the frozen lines, at their place', async ({ page }) => {
  const blocks = await drawSamples(page);
  const gaps = { x: 0, end: 0, baseline: 0 };
  const compare = async () => {
    const drawn = await readDrawn(page);
    expect(drawn.length).toBe(10);
    blocks.forEach((block, b) => {
      block.paragraphs.forEach((paragraph, p) => {
        const lines = drawn[b]?.paragraphs[p] ?? [];
        expect(lines.map(({ text }) => text)).toEqual(paragraph.lines.map(textOf));
        paragraph.lines.forEach((line, l) => {
          const seen = lines[l] as Drawn;
          expect(seen.rows).toBe(1);
          const spaces =
            textOf(line)
              .trimEnd()
              .match(/[ \u00a0]/g)?.length ?? 0;
          gaps.x = Math.max(gaps.x, Math.abs(seen.x - line.x));
          gaps.end = Math.max(
            gaps.end,
            Math.abs(seen.end - (line.x + line.width + line.wordSpacing * spaces)),
          );
          gaps.baseline = Math.max(gaps.baseline, Math.abs(seen.baseline - line.baseline));
        });
      });
    });
  };
  await compare();
  console.log(`largest gaps in mm: ${JSON.stringify(gaps)}`);
  expect(Math.max(...Object.values(gaps))).toBeLessThanOrEqual(0.1);
  // Zoom of 125 %.
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 576,
    deviceScaleFactor: 1.25,
    mobile: false,
  });
  expect(await page.evaluate(() => devicePixelRatio)).toBe(1.25);
  await compare();
  console.log(`largest gaps in mm, zoomed: ${JSON.stringify(gaps)}`);
  expect(Math.max(...Object.values(gaps))).toBeLessThanOrEqual(0.1);
});

test('justified lines end at the edge, except the last', async ({ page }) => {
  const blocks = await drawSamples(page);
  for (const name of ['justified', 'marks', 'positions']) {
    const lines = blocks.find((block) => block.name === name)?.paragraphs[0]?.lines ?? [];
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines.slice(0, -1)) {
      const spaces =
        textOf(line)
          .trimEnd()
          .match(/[ \u00a0]/g)?.length ?? 0;
      expect(line.width + line.wordSpacing * spaces).toBeCloseTo(60, 1);
    }
    expect(lines.at(-1)?.wordSpacing).toBe(0);
  }
});

test('cuts words with a hyphen, and an address without one', async ({ page }) => {
  const blocks = await drawSamples(page);
  const linesOf = (name: string) =>
    blocks.find((block) => block.name === name)?.paragraphs[0]?.lines.map(textOf) ?? [];
  expect(linesOf('justified').filter((line) => line.endsWith('-')).length).toBeGreaterThan(0);
  const wide = linesOf('wide');
  expect(wide.some((line) => line.endsWith('-'))).toBe(true);
  const address = wide.slice(0, wide.findIndex((line) => line.includes('et ')) + 1);
  expect(address.join('')).toContain('https://exemple.example/ateliers/reparations/2024 et');
});

test('cuts a word of a title only when it is wider than the column', async ({ page }) => {
  const lines = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const large = kit.samples.large as Parameters<typeof measurer.freeze>[0];
    const freeze = async (input: typeof large) =>
      (await measurer.freeze(input))[0]?.lines.map((line) => line.runs.map((run) => run.text).join(''));
    return [await freeze(large), await freeze({ ...large, width: 45 })];
  });
  expect(lines[0]).toEqual(['Réparer ', 'plutôt que ', 'remplacer']);
  expect(lines[1]?.join('|')).toMatch(/rem-\|placer$/);
});

test('cuts with a hyphen only the words of a title that are too wide, capitals included', async ({
  page,
}) => {
  const lines = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const freeze = async (text: string) =>
      (
        await measurer.freeze(
          kit.input([kit.one([{ text }], { kind: 'heading' })], { role: 'title', width: 60 }),
        )
      )[0]?.lines.map((line) =>
        line.runs
          .map((run) => run.text)
          .join('')
          .trimEnd(),
      );
    return [
      await freeze('DÉVELOPPEMENT INTERCOMMUNAUTAIRE'),
      await freeze('Accompagnement intercommunautaire'),
      await freeze('Réparer plutôt que anticonstitutionnellement'),
    ];
  });
  expect(lines).toEqual([
    ['DÉVELOPPE-', 'MENT IN-', 'TERCOMMU-', 'NAUTAIRE'],
    ['Accompa-', 'gnement in-', 'tercommu-', 'nautaire'],
    // Before, "plutôt" was cut too.
    ['Réparer', 'plutôt que', 'anticonstitu-', 'tionnelle-', 'ment'],
  ]);
});

test('refuses a page where a millimetre is not one', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const tried: Record<string, string> = {};
    for (const style of [
      'position: fixed; top: 9px; left: 3px',
      'transform: translate(5px, 7px)',
      'transform: scale(0.5)',
      'transform: scale(1, 1.1)',
      'transform: rotate(30deg)',
      'transform: rotate(180deg)',
      'zoom: 1.5',
      'display: none',
    ]) {
      const host = document.createElement('div');
      host.style.cssText = style;
      document.body.append(host);
      tried[style] = await kit.createMeasurer(host, null).then(
        () => 'measures',
        (error: Error) => error.message,
      );
      host.remove();
    }
    return tried;
  });
  const refusal = 'Text cannot be measured here: hidden, zoomed or transformed';
  expect(Object.values(seen)).toEqual(['measures', 'measures', ...Array.from({ length: 6 }, () => refusal)]);
});

test('a drawing uses the font it was measured with, whatever the page around', async ({ page }) => {
  const drawn = await page.evaluate(async () => {
    const { measureText } = await kit.createMeasurer(kit.host, null);
    await kit.prepareCharts(['bar']);
    const context = { ...kit.contextOf(80, 50), measureText };
    const parent = document.createElement('div');
    parent.style.cssText = 'width: 80mm; font-family: monospace; text-rendering: geometricPrecision';
    document.body.append(parent);
    return [
      kit.renderChart('bar', kit.inputOf(kit.resultOf()), context),
      kit.renderKpi('Réparations terminées', kit.resultOf(), context),
    ].map((drawing) => {
      parent.innerHTML = kit.svgToString(drawing);
      return [...parent.querySelectorAll('text')].map((text) => {
        const { fontFamily, fontSize, fontWeight } = getComputedStyle(text);
        const measured = measureText(text.textContent ?? '', {
          family: 'Source Sans 3',
          // In the unit of the drawing: a millimetre.
          size: kit.convert(Number.parseFloat(fontSize), 'mm', 'pt'),
          weight: fontWeight === '700' ? 700 : 400,
        });
        return {
          text: text.textContent ?? '',
          fontFamily,
          measured,
          width: (text as SVGTextElement).getComputedTextLength(),
        };
      });
    });
  });
  for (const texts of drawn) {
    expect(texts.length).toBeGreaterThan(1);
    for (const { text, fontFamily, measured, width } of texts) {
      expect(fontFamily).toBe('"Source Sans 3"');
      expect(width - measured, text).toBeLessThanOrEqual(0.02);
      expect(measured - width, text).toBeLessThanOrEqual(text.length / 64);
    }
  }
});

test('uses the lines already frozen, without measuring', async ({ page }) => {
  const result = await page.evaluate(async () => {
    // The second line is short: the word moved to it fits.
    const input = kit.input([
      kit.one([{ text: 'Les ateliers ont accueilli une nouvelle participante ce mois.' }]),
    ]);
    const first = await kit.createMeasurer(kit.host, null);
    const [paragraph] = await first.freeze(input);
    if (!paragraph) throw new Error('No paragraph');
    // The last word of the first line, moved by hand to the second one.
    const [one, two, ...rest] = structuredClone(paragraph.lines) as typeof paragraph.lines;
    const [a, b] = [one?.runs[0], two?.runs[0]];
    if (!one || !two || !a || !b) throw new Error('No line');
    const cut = a.text.trimEnd().lastIndexOf(' ') + 1;
    const hyphen = one.runs.length > 1;
    b.text = a.text.slice(cut) + b.text;
    a.text = a.text.slice(0, cut);
    if (hyphen) one.runs.pop();
    for (const [line, { text }] of [
      [one, a],
      [two, b],
    ] as const)
      line.width = first.measureText(text.trimEnd(), { family: 'Source Sans 3', size: 10, weight: 400 });
    if (two.width > 60) throw new Error('Too long');
    const saved = (lines: typeof paragraph.lines) =>
      ({ version: 1, paragraphs: [{ key: paragraph.key, height: paragraph.height, lines }] }) as const;
    let reads = 0;
    for (const prototype of [Range.prototype, Element.prototype]) {
      const read = prototype.getClientRects;
      prototype.getClientRects = function (this: Range & Element) {
        reads++;
        return read.call(this);
      };
    }
    const freeze = async (layout: unknown) => {
      const measurer = await kit.createMeasurer(kit.host, layout as never);
      reads = 0;
      const [again] = await measurer.freeze(input);
      return { lines: again?.lines, reads };
    };
    const lines = [one, two, ...rest];
    const other = structuredClone(lines) as typeof lines;
    const word = other[1]?.runs[0];
    if (word) word.text = 'Un texte qui n’est pas dans la page ';
    const far = structuredClone(lines) as typeof lines;
    if (far[1]) far[1].x = 9000;
    return {
      lines,
      measured: paragraph.lines,
      kept: await freeze(saved(lines)),
      crafted: await freeze(saved(other)),
      hidden: await freeze(saved(far)),
      broken: await freeze({ version: 1, paragraphs: [{ key: paragraph.key }] }),
      beside: await freeze({ version: 1, paragraphs: [...saved(lines).paragraphs, { key: 'other' }] }),
    };
  });
  expect(result.lines).not.toEqual(result.measured);
  expect(result.kept).toEqual({ lines: result.lines, reads: 0 });
  expect(result.beside).toEqual(result.kept);
  for (const refused of [result.crafted, result.hidden, result.broken]) {
    expect(refused.lines).toEqual(result.measured);
    expect(refused.reads).toBeGreaterThan(0);
  }
});

test('refuses saved lines longer than they say, without reading the layout', async ({ page }) => {
  const result = await page.evaluate(async () => {
    let reads = 0;
    for (const prototype of [Range.prototype, Element.prototype])
      for (const name of ['getClientRects', 'getBoundingClientRect'] as const) {
        const read = prototype[name] as () => never;
        prototype[name] = function (this: Range & Element) {
          reads++;
          return read.call(this);
        };
      }
    const first = await kit.createMeasurer(kit.host, null);
    const reuse = async (input: Kit['samples'][string], change: (p: FrozenParagraph) => object) => {
      const [paragraph] = await first.freeze(input);
      if (!paragraph) throw new Error('No paragraph');
      const { key, height, lines } = paragraph;
      const entry = { key, height, lines, ...change(paragraph) };
      const measurer = await kit.createMeasurer(kit.host, { version: 1, paragraphs: [entry] });
      reads = 0;
      const [again] = await measurer.freeze(input);
      return { reused: reads === 0, same: JSON.stringify(again?.lines) === JSON.stringify(lines) };
    };
    const { left, right, centred, list, marks } = kit.samples;
    if (!left || !right || !centred || !list || !marks) throw new Error('No sample');
    const narrow = (x: number) => (p: FrozenParagraph) => ({
      lines: p.lines.map((line) => ({ ...line, x, width: 0 })),
    });
    return {
      untouched: await reuse(marks, () => ({})),
      oneLine: await reuse(left, ({ height, lines }) => ({
        height: height / lines.length,
        lines: [{ ...lines[0], width: 60, runs: [{ text: kit.typeset(kit.long) }] }],
      })),
      right: await reuse(right, narrow(60)),
      centred: await reuse(centred, narrow(30)),
    };
  });
  const measuredAgain = { reused: false, same: true };
  expect(result).toEqual({
    untouched: { reused: true, same: true },
    oneLine: measuredAgain,
    right: measuredAgain,
    centred: measuredAgain,
  });
});

test('measures again only the paragraph that changed', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const text = (middle: string) =>
      kit.input([
        kit.one([{ text: kit.long }]),
        kit.one([{ text: middle }]),
        kit.one([{ text: `${kit.long} Fin.` }], { align: 'justify' }),
      ]);
    const nodes: string[] = [];
    const read = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function () {
      nodes.push((this.startContainer as Text).data);
      return read.call(this);
    };
    const before = await measurer.freeze(text('Avant'));
    nodes.length = 0;
    const after = await measurer.freeze(text('Après'));
    const seen = [...new Set(nodes)];
    nodes.length = 0;
    // Two at once, then lower in the block.
    const [one, two] = await Promise.all([measurer.freeze(text('Deux')), measurer.freeze(text('Deux'))]);
    nodes.length = 0;
    const lower = await measurer.freeze(kit.input([kit.one([]), ...text('Deux').text]));
    return {
      same: before.map((paragraph, i) => paragraph === after[i]),
      seen,
      together: one.map((paragraph, i) => paragraph === two[i]),
      moved: lower[1]?.lines === one[0]?.lines && (lower[1]?.y ?? 0) > 0,
      reads: nodes.length,
    };
  });
  expect(result.same).toEqual([true, false, true]);
  expect(result.seen).toEqual(['Après']);
  expect(result.together).toEqual([true, true, true]);
  expect(result.moved).toBe(true);
  expect(result.reads).toBe(0);
});

test('any text: the lines put end to end give the text back, inside the column', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const found: string[] = [];
    let reads = 0;
    const read = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function () {
      reads++;
      return read.call(this);
    };
    const segmenter = new Intl.Segmenter('fr', { granularity: 'grapheme' });
    let seed = 7;
    const next = () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    const pieces = [
      ...[' ', ' ', ' ', ' ', '  ', '\n', '\t', '\u00a0', '\u00ad', '-', '"', "'", ' ?', ' : ', '’'],
      ...['fréquentation', 'développement', 'rendez-vous', 'a', 'été', '12 345', '10:30', '😀', '👩‍👩‍👧'],
      ...['e\u0301te\u0301', 'שלום עולם', 'مرحبا', 'https://a.example/b/c', 'ł', '★', 'x'.repeat(40)],
    ];
    const random = () =>
      Array.from({ length: 1 + Math.floor(next() * 25) }, () => pieces[Math.floor(next() * pieces.length)]);
    const texts: Paragraph['runs'][] = [
      [],
      [{ text: ' ' }],
      [{ text: ' '.repeat(5000) }],
      [{ text: '\n\n\n' }],
      [{ text: '\u00ad\u00ad' }],
      [{ text: 'x'.repeat(5000) }],
      [{ text: 'é😀'.repeat(300) }],
      [{ text: 'שלום '.repeat(80) }],
      ...Array.from({ length: 400 }, () =>
        random().map((text) => ({
          text: text as string,
          ...(next() < 0.2 ? { bold: true } : {}),
          ...(next() < 0.1 ? { position: 'super' as const } : {}),
        })),
      ),
    ];
    for (const runs of texts) {
      const width = [0.5, 12, 30, 60][Math.floor(next() * 4)] as number;
      const align = (['left', 'center', 'right', 'justify'] as const)[Math.floor(next() * 4)] ?? 'left';
      const kind = (['body', 'heading', 'bullet'] as const)[Math.floor(next() * 3)] ?? 'body';
      const of = kit.one(runs, { align, kind });
      const [paragraph] = await measurer.freeze(kit.input([of], { width }));
      const source = runs.map((run) => run.text).join('');
      const problem = (what: string) =>
        found.push(`${what}: ${JSON.stringify(source.slice(0, 80))} in ${width}`);
      if (!paragraph) {
        problem('no paragraph');
        continue;
      }
      const { style } = kit.styleOf('body', kind, kit.DEFAULT_THEME, 10);
      if (!kit.canReuse(paragraph, of, style, width)) problem('refused once saved');
      const { key, height } = paragraph;
      const saved = { version: 1, paragraphs: [{ key, height, lines: paragraph.lines }] } as const;
      const reopened = await kit.createMeasurer(kit.host, structuredClone(saved) as never);
      reads = 0;
      await reopened.freeze(kit.input([of], { width }));
      if (reads > 0) problem('measured again once saved');
      const lines = kind === 'bullet' ? paragraph.lines.slice(1) : paragraph.lines;
      // Without the hyphens of the cuts: a run of its own, with the marks of the run before.
      const same = (a?: Paragraph['runs'][number], b?: Paragraph['runs'][number]) =>
        !a?.bold === !b?.bold && a?.position === b?.position;
      const back = lines
        .flatMap(({ runs: all }) =>
          all.at(-1)?.text === '-' && all.length > 1 && same(all.at(-1), all.at(-2)) ? all.slice(0, -1) : all,
        )
        .map((run) => run.text)
        .join('');
      if (back !== kit.typeset(source).replaceAll('\u00ad', ''))
        problem(`other text ${JSON.stringify(back)}`);
      // Chromium breaks with the kerning of the letter that follows, then draws without it: up to 0.1 em over.
      const kerning = kit.convert(style.size, 'pt', 'mm') / 10;
      for (const line of lines) {
        const text = line.runs.map((run) => run.text).join('');
        const letters = [...segmenter.segment(text.trimEnd())].length;
        // Arabic letters are joined in the paragraph and not at a cut: their width changes. The fonts have none.
        if (letters > 2 && !/\p{Script=Arabic}/u.test(text) && line.x + line.width > width + 0.1 + kerning)
          problem(`a line of ${line.width} mm`);
        if (line.x < 0 || line.wordSpacing < 0) problem('a line out of place');
      }
      const whole = [...segmenter.segment(back)].length;
      const parts = lines.reduce(
        (sum, line) => sum + [...segmenter.segment(line.runs.map((run) => run.text).join(''))].length,
        0,
      );
      if (parts < whole) problem('a character cut in two');
    }
    return found;
  });
  expect(problems).toEqual([]);
});

test('measures the same width as the browser draws', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.style.width = '200mm';
    svg.style.textRendering = 'geometricPrecision';
    document.body.append(svg);
    const drawn = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    svg.append(drawn);
    const texts = [
      ...[
        'AVATAR WAVE Tokyo',
        'Réparations par zone',
        '1 234 567 €',
        '12\u202f%',
        'Té. Yo, LT',
        'office affluent',
      ],
      ...['11 071', 'Łódź', 'Atelier de… nord', 'i', '\u202f', 'e\u0301te\u0301', kit.long],
    ];
    const plain = document.createElement('span');
    plain.style.cssText = 'position: absolute; white-space: pre; text-rendering: geometricPrecision';
    document.body.append(plain);
    let worst = { gap: 0, text: '', size: 0 };
    // Widest and narrowest SVG text against the measure, for each letter.
    const inSvg = { over: 0, under: 0 };
    let kerning = 0;
    // The charts write sizes in thousandths of a millimetre.
    for (const family of ['Source Sans 3', 'Source Serif 4'] as const)
      for (const weight of [400, 700] as const)
        for (const mm of [1.764, 2.469, 3.175, 3.881, 7.056, 12.7, 21.167])
          for (const text of texts) {
            const size = kit.convert(mm, 'mm', 'pt');
            const measured = measurer.measureText(text, { family, weight, size });
            plain.style.font = `${weight} ${mm}mm '${family}'`;
            plain.textContent = text;
            const gap = Math.abs(measured - kit.convert(plain.getBoundingClientRect().width, 'px', 'mm'));
            if (gap > worst.gap) worst = { gap, text: text.slice(0, 20), size };
            drawn.setAttribute('font-family', `'${family}'`);
            drawn.setAttribute('font-weight', String(weight));
            drawn.setAttribute('font-size', String(mm));
            drawn.textContent = text;
            const seen = drawn.getComputedTextLength();
            inSvg.over = Math.max(inSvg.over, seen - measured);
            inSvg.under = Math.max(inSvg.under, (measured - seen) / text.length);
            if (text.startsWith('AVATAR')) {
              const alone = [...text].reduce(
                (sum, letter) => sum + measurer.measureText(letter, { family, weight, size }),
                0,
              );
              kerning = Math.max(kerning, alone - measured);
            }
          }
    plain.remove();
    svg.remove();
    const thin = (text: string) =>
      measurer.measureText(text, { family: 'Source Sans 3', weight: 400, size: 1000 });
    return { worst, inSvg, kerning, thin: thin('\u202f') / thin(' ') };
  });
  console.log(`measureText: ${JSON.stringify(result)}`);
  expect(result.worst.gap).toBeLessThanOrEqual(0.01);
  // Chromium rounds each letter of a drawing down to 1/64 of its unit, here a millimetre: never wider than measured.
  expect(result.inSvg.over).toBeLessThanOrEqual(0.02);
  expect(result.inSvg.under).toBeLessThanOrEqual(1 / 64);
  // Kerning is really there.
  expect(result.kerning).toBeGreaterThan(0.5);
  // No glyph for U+202F: half a space, and not the one of another font.
  expect(result.thin).toBeCloseTo(0.5, 2);
});

test('gives every figure the same width', async ({ page }) => {
  const widths = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    return [...'0123456789'].map((figure) =>
      kit.convert(
        measurer.measureText(figure.repeat(10), { family: 'Source Sans 3', size: 100, weight: 400 }),
        'mm',
        'pt',
      ),
    );
  });
  // 10 figures of 100 points: 1 point is 0.001 em.
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
});

test('measures and draws with exact widths', async ({ page }) => {
  const rendering = await page.evaluate(async () => {
    const measurer = await kit.createMeasurer(kit.host, null);
    const seen = new Set<string>();
    const read = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function () {
      seen.add(getComputedStyle(this.startContainer.parentElement as Element).textRendering);
      return read.call(this);
    };
    const paragraphs = await measurer.freeze(kit.input([kit.one([{ text: kit.long }])]));
    kit.show([{ name: 'one', width: 60, paragraphs }]);
    const line = document.querySelector('[data-line] span') as Element;
    return { measured: [...seen], drawn: getComputedStyle(line).textRendering };
  });
  expect(rendering).toEqual({ measured: ['geometricprecision'], drawn: 'geometricprecision' });
});

test('gives whole words to a screen reader, and nothing more to a printer', async ({ page }) => {
  await drawSamples(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Réparer plutôt que remplacer');
  await expect(page.getByRole('listitem')).toHaveCount(2);
  const snapshot = await page.locator('[data-name=justified]').ariaSnapshot();
  expect(snapshot).toContain('La fréquentation des ateliers de réparation augmente régulièrement :');
  expect(snapshot).not.toMatch(/\p{L}-/u);
  await expectAccessible(page);
  const whole = 'La fréquentation des ateliers de réparation augmente';
  expect(await page.locator('[data-name=justified] [data-copy]').textContent()).toContain(whole);
  await drawSamples(page, true);
  await expect(page.locator('[data-copy]')).toHaveCount(0);
  await expect(page.locator('main [aria-hidden]')).toHaveCount(0);
  await expect(page.locator('[data-line]').first()).toBeVisible();
});

test('never holds the page for more than 50 ms', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const result = await page.evaluate(async () => {
    const first = await kit.createMeasurer(kit.host, null);
    const texts = (length: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        kit.one([{ text: `${i} ${kit.long.repeat(Math.ceil(length / kit.long.length))}`.slice(0, length) }], {
          align: 'justify',
        }),
      );
    const tasks: number[] = [];
    const observer = new PerformanceObserver((list) =>
      tasks.push(...list.getEntries().map((entry) => entry.duration)),
    );
    const run = async (paragraphs: Paragraph[], measurer = first) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      tasks.length = 0;
      const start = new Event('x').timeStamp;
      await measurer.freeze(kit.input(paragraphs));
      const duration = new Event('x').timeStamp - start;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { duration: Math.round(duration), longest: Math.max(0, ...tasks) };
    };
    observer.observe({ type: 'longtask' });
    await run(texts(300, 2));
    const page = texts(300, 30);
    const usual = await run(page);
    const paragraphs = (await first.freeze(kit.input(page))).map(({ key, height, lines }) => ({
      key,
      height,
      lines,
    }));
    const reopened = await kit.createMeasurer(kit.host, { version: 1, paragraphs });
    return {
      usual,
      saved: await run(page, reopened),
      again: await run(texts(300, 30)),
      long: await run(texts(5000, 3)),
    };
  });
  console.log(`freeze, processor slowed 4 times: ${JSON.stringify(result)}`);
  expect(result.usual.longest).toBeLessThanOrEqual(50);
  expect(result.saved.longest).toBeLessThanOrEqual(50);
});

test.describe('fonts', () => {
  test('loads the letters of every European language before measuring', async ({ page }) => {
    const statuses = await page.evaluate(async () => {
      await kit.createMeasurer(kit.host, null);
      return [...document.fonts].map(({ status }) => status);
    });
    expect(new Set(statuses)).toEqual(new Set(['loaded']));
  });
  test('a font that fails is an error that names it', async ({ page }) => {
    await page.route(/source-serif-4-latin-700-normal.*woff/, (route) => route.abort());
    await page.reload();
    const error = page.evaluate(() => kit.createMeasurer(kit.host, null).then(() => {}));
    await expect(error).rejects.toThrow('Fonts not loaded: Source Serif 4 700 normal');
  });
  test('a font that never comes is an error after a delay', async ({ page }) => {
    test.setTimeout(30_000);
    await page.route(/source-sans-3-latin-400-normal.*woff/, () => {});
    await page.reload();
    const error = page.evaluate(() => kit.createMeasurer(kit.host, null).then(() => {}));
    await expect(error).rejects.toThrow('Fonts not loaded: Source Sans 3 400 normal');
  });
});
