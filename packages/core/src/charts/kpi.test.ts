import { expect, test } from 'vitest';
import { DEFAULT_THEME, svgNodeSchema } from '../schema/index.ts';
import { renderFigure } from './figures.ts';
import { renderKpi } from './kpi.ts';
import { inputOf } from './registry.ts';
import { contextOf, faults, nodesOf, resultOf, textsOf } from './testing/index.ts';

const { good, bad, text } = DEFAULT_THEME.colors;
const compared = (previousTotal: number, changes = {}) =>
  resultOf({ compare: 'previous-period', previousTotal, ...changes });

test('the figure in bold, four times the body at most, then the label and the change', () => {
  const drawing = renderKpi('Réparations', compared(200), contextOf(110, 40));
  expect(textsOf(drawing)).toEqual([
    '240',
    'Réparations',
    '+20\u202f%, hausse par rapport à la période précédente',
  ]);
  const [value] = nodesOf(drawing, 'text');
  expect(value?.attributes).toMatchObject({ 'font-weight': 700, 'font-size': 14.111 });
  expect(faults(drawing, 110, 40)).toEqual([]);
});
test.each([
  ['up-is-good', 200, good, 'hausse'],
  ['up-is-good', 300, bad, 'baisse'],
  ['down-is-good', 200, bad, 'hausse'],
  ['down-is-good', 300, good, 'baisse'],
  ['neutral', 200, text, 'hausse'],
  ['up-is-good', 240, text, 'stable'],
])('%s, from %d', (direction, previous, fill, word) => {
  const drawing = renderKpi('Réparations', compared(previous, { direction }), contextOf(60, 40));
  expect(nodesOf(drawing, 'path')).toHaveLength(1);
  expect(nodesOf(drawing, 'path')[0]?.attributes.fill).toBe(fill);
  expect(textsOf(drawing).join(' ')).toContain(word);
});
test('the short change says what it is compared with', () => {
  const texts = (compare: string, previousTotal = 200) =>
    textsOf(renderKpi('Réparations', compared(previousTotal, { compare }), contextOf(55, 18)));
  expect(texts('previous-year')).toContain('+20\u202f% sur un an');
  expect(texts('previous-period')).toContain('+20\u202f% d’une période à l’autre');
  expect(texts('previous-period', 240)).toContain('stable d’une période à l’autre');
  expect(texts('previous-year', 240)).toContain('stable sur un an');
});
test('no text under 7 points: the change goes first, then a sentence', () => {
  const sizes = (width: number, height: number, body = 10) => {
    const drawing = renderKpi(
      'Attente moyenne avant la prise en charge',
      compared(200),
      contextOf(width, height, body),
    );
    const all = [drawing, ...nodesOf(drawing, 'text')].flatMap(({ attributes: a }) => a['font-size'] ?? []);
    return { texts: textsOf(drawing), smallest: (Math.min(...all) * 72) / 25.4 };
  };
  const small = sizes(40, 12);
  expect(small.texts[0]).toBe('240');
  expect(small.texts.join(' ')).not.toContain('%');
  expect(small.smallest).toBeGreaterThan(6.99);
  expect(sizes(20, 8).texts.join(' ')).toBe('Cadre trop petit pour ce chiffre');
  // A page whose text is already smaller keeps its own size.
  expect(sizes(20, 8, 4).texts[0]).toBe('240');
});
test('masked or missing: a sentence, no figure, no change', () => {
  const masked = renderKpi(
    'Réparations',
    compared(200, { total: null, totalMasked: true }),
    contextOf(60, 40),
  );
  expect(textsOf(masked)).toEqual(['Donnée protégée', 'Réparations']);
  expect(textsOf(renderKpi('Réparations', compared(200, { total: null }), contextOf(90, 40)))[0]).toBe(
    'Aucune donnée pour cette période',
  );
});
test('a figure is never cut: a long unit goes after the label', () => {
  const result = resultOf({ total: 123456.7, decimals: 1, unit: 'minutes par intervention' });
  expect(textsOf(renderKpi('Attente', result, contextOf(60, 40)))).toEqual([
    '123\u202f456,7',
    'Attente (minutes par',
    'intervention)',
  ]);
});
test.each([1.7e308, -123456789012345, 0, 5e-324])('%d, with awkward names, in every frame', (total) => {
  for (const label of [
    '',
    'x'.repeat(5000),
    'Réparations de vélos '.repeat(9),
    '👩‍🔧'.repeat(60),
    'שלום עולם',
  ])
    for (const unit of ['', '%', 'kilomètres parcourus par jour'])
      for (const [width, height] of [
        [12, 8],
        [30, 20],
        [60, 40],
        [180, 60],
      ] as const) {
        const result = compared(total / 3, { total, unit, decimals: 6 });
        const drawing = renderKpi(label, result, contextOf(width, height));
        expect(faults(drawing, width, height)).toEqual([]);
        expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
        expect(textsOf(drawing)[0]).not.toContain('…');
        if (width === 180) expect(textsOf(drawing).join(' ')).not.toContain('Cadre');
      }
});
test('a figure without anything else', () => {
  const result = compared(200);
  expect(renderFigure('figure', 'Réparations', inputOf(result), contextOf(60, 40))).toEqual(
    renderKpi('Réparations', result, contextOf(60, 40)),
  );
});
test('a long name is whole on three lines, or smaller, before it is cut', () => {
  const name = 'Délai moyen entre le dépôt et le retour de l’objet';
  const written = (width: number, height: number) =>
    textsOf(renderKpi(name, compared(200), contextOf(width, height))).join(' ');
  expect(written(40, 40)).toContain(name);
  expect(written(40, 40)).toContain('%');
  expect(written(24, 15)).toContain('…');
});
