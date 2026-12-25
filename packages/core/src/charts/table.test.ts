import { fileURLToPath } from 'node:url';
import { openSync } from 'fontkit';
import { expect, test } from 'vitest';
import {
  contrastRatio,
  type DataPoint,
  type DataResult,
  DEFAULT_THEME,
  type PageTheme,
  svgNodeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { inputOf } from './registry.ts';
import { describeTable, fitTable, renderTable, type TableDecor, type TableView, tableOf } from './table.ts';
import {
  byMonth,
  contextOf,
  faults,
  groups,
  masked,
  nodesOf,
  read,
  resultOf,
  textsOf,
} from './testing/index.ts';

const NONE: TableDecor = { bars: false, arrows: false, heat: false, sparkline: false };
const ALL: TableDecor = { bars: true, arrows: true, heat: true, sparkline: true };
const rowsOf = (count: number): DataPoint[] =>
  groups(...Array.from({ length: count }, (_, i) => 900 - 7 * i)).map((point) => ({
    ...point,
    previous: 600,
  }));
const other = (name: string, count: number) =>
  resultOf({
    name,
    unit: '%',
    decimals: 1,
    additivity: 'ratio',
    points: rowsOf(count).map(({ previous: _, ...point }) => point),
  });
// Five columns.
const fiveOf = (count: number, decor = NONE) =>
  tableOf(
    inputOf(resultOf({ points: rowsOf(count), compare: 'previous-year' }), {
      others: [other('Délai', count), other('Réemploi', count)],
    }),
    decor,
  );
const context = contextOf(120, 90, 10);

test('fifteen rows and five columns, whole', () => {
  const view = fiveOf(15);
  expect(view.columns).toHaveLength(5);
  const drawing = renderTable(view, context);
  expect(faults(drawing, 120, 90)).toEqual([]);
  expect(svgNodeSchema.safeParse(drawing).success).toBe(true);
  expect(drawing.attributes['font-size']).toBeCloseTo(3.528, 3);
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['ZONE', 'RÉPARATIONS', 'Zone 0', 'Zone 14']));
  expect(textsOf(drawing).join(' ')).not.toContain('affichée');
});
test('forty rows in the same frame: whole ones, and the number of the others', () => {
  const view = fiveOf(40);
  const drawing = renderTable(view, context);
  expect(textsOf(drawing)).toContain('25 lignes ne sont pas affichées');
  expect(textsOf(drawing).filter((text) => text.startsWith('Zone '))).toHaveLength(15);
  expect(faults(drawing, 120, 90)).toEqual([]);
  const shown = fitTable(view, context);
  expect([shown.rows.length, shown.cut]).toEqual([15, 25]);
  expect(describeTable('Zones', shown)).toMatch(/40 lignes, 5 colonnes.*25 lignes ne sont pas affichées\.$/);
  // Those that were already left out are added.
  expect(fitTable({ ...view, cut: 3 }, context).cut).toBe(28);
  expect(textsOf(renderTable({ ...fiveOf(15), cut: 1 }, contextOf(120, 95))).join(' ')).toContain(
    '1 ligne n’est pas affichée',
  );
});
test('« Autres » left out counts for the groups that it holds, not for one row', () => {
  const points = [...rowsOf(9), { key: '__others__', label: 'Autres', value: 9 }].map(
    ({ key, label, value }) => ({ key, label, value }),
  );
  const small = contextOf(90, 30);
  const look = (more: object) => {
    const view = tableOf(inputOf(resultOf({ points, ...more })), NONE);
    const shown = fitTable(view, small);
    expect(faults(renderTable(view, small), 90, 30)).toEqual([]);
    return {
      rows: shown.rows.length,
      drawn: textsOf(renderTable(view, small)).filter((text) => /affiché/.test(text)),
      told: describeTable('', shown),
      whole: describeTable('', view),
    };
  };
  // 18 groups: 9 of their own, and 9 together.
  const { rows, drawn, told, whole } = look({ foldedGroups: 9 });
  expect(rows).toBeLessThan(9);
  expect(drawn).toEqual([`${18 - rows} lignes ne sont pas affichées`]);
  expect(told).toContain(`${18 - rows} lignes ne sont pas affichées.`);
  expect(told).toContain('18 lignes, 2 colonnes');
  expect(whole).not.toContain('affiché');
  // How many it holds is not known, or must not be told.
  const unknown = look({});
  expect(unknown.drawn).toEqual([`${9 - rows} lignes et «\u00a0Autres\u00a0» ne sont pas affichées`]);
  expect(unknown.told).toContain(`${9 - rows} lignes et «\u00a0Autres\u00a0» ne sont pas affichées.`);
  const last = tableOf(inputOf(resultOf({ points: points.slice(-2) })), NONE);
  expect(describeTable('', { ...last, rows: last.rows.slice(0, 1), cut: 0, cutOthers: true })).toContain(
    '«\u00a0Autres\u00a0» n’est pas affiché.',
  );
});
test('rows are at least one and a half times as high as the text', () => {
  const { texts } = read(renderTable(fiveOf(12), context));
  const tops = texts.filter(({ text }) => text.startsWith('Zone ')).map(({ top }) => top);
  for (const [i, top] of tops.slice(1).entries())
    expect(top - (tops[i] as number)).toBeGreaterThanOrEqual(1.5 * 3.528 - 0.002);
});
test('a long text takes two lines, then an ellipsis; a figure is never cut', () => {
  const long = 'Atelier de réparation du quartier de la gare '.repeat(7).slice(0, 300);
  const points = [{ key: 'A', label: long, value: 1_234_567 }, ...groups(3, 2)];
  const drawing = renderTable(tableOf(inputOf(resultOf({ points })), NONE), contextOf(70, 60));
  const lines = textsOf(drawing).filter((text) => /telier|quartier|gare/.test(text));
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(/…$/);
  expect(textsOf(drawing)).toContain('1\u202f234\u202f567');
  expect(faults(drawing, 70, 60)).toEqual([]);
  // Too narrow for its figures: said, not cut.
  expect(textsOf(renderTable(fiveOf(4), contextOf(20, 60))).join(' ')).toBe(
    'Cadre trop petit pour ce tableau',
  );
});
test('figures are aligned on the right', () => {
  const view = tableOf(inputOf(resultOf({ points: groups(1200, 45, 3) })), NONE);
  const { texts } = read(renderTable(view, contextOf(90, 60)));
  const ends = texts.filter(({ text }) => /^\d/.test(text)).map(({ right }) => Math.round(right * 100));
  expect(ends).toHaveLength(3);
  expect(new Set(ends).size).toBe(1);
});
test('bars start from zero, on both sides of it when some values are negative', () => {
  const barsOf = (...values: number[]) =>
    nodesOf(
      renderTable(
        tableOf(inputOf(resultOf({ points: groups(...values) })), { ...NONE, bars: true }),
        contextOf(90, 60),
      ),
      'rect',
    ).map(({ attributes: a }) => ({ x: a.x ?? 0, width: a.width ?? 0 }));
  const [a, b, c] = barsOf(100, 50, 25);
  expect(new Set([a?.x, b?.x, c?.x]).size).toBe(1);
  expect((a?.width ?? 0) / (c?.width ?? 1)).toBeCloseTo(4, 1);
  const [up, down] = barsOf(100, -50);
  expect((down?.x ?? 0) + (down?.width ?? 0)).toBeCloseTo(up?.x ?? 0, 2);
});
test('a protected row is hatched, read as such, and shapes nothing', () => {
  const points = [...groups(50, 20), masked('A'), masked('B')];
  const view = tableOf(inputOf(resultOf({ points, compare: 'previous-year' })), ALL);
  expect(view.rows.at(-1)).toEqual({ cells: ['Zone B', null, null], masked: true });
  const drawing = renderTable(view, contextOf(90, 60));
  expect(textsOf(drawing)).toContain('Donnée protégée');
  expect(faults(drawing, 90, 60)).toEqual([]);
  expect(describeTable('', view)).toContain('Zone A : Réparations Donnée protégée');
  // The groups would give a masked total away.
  const total = tableOf(inputOf(resultOf({ total: null, totalMasked: true })), ALL);
  expect(JSON.stringify(total)).not.toMatch(/51|45|37/);
  const beside = tableOf(
    inputOf(resultOf(), { others: [resultOf({ points: [masked('Z04')], total: null })] }),
    NONE,
  );
  expect(beside.rows[0]?.cells).toEqual(['Indigo', '51', 'protégé']);
});
test('a protected comparison is not a missing one', () => {
  const [a, b, c] = groups(10, 20, 30) as [DataPoint, DataPoint, DataPoint];
  const points = [
    { ...a, previous: 8 },
    { ...b, previousMasked: true as const },
    { ...c, previous: null },
  ];
  const view = tableOf(inputOf(resultOf({ points, compare: 'previous-year' })), ALL);
  expect(view.rows.map(({ cells }) => cells[2])).toEqual(['+25\u202f%', 'protégé', 'n.\u00a0d.']);
});
test('a change has an arrow, a word, and a colour that follows the direction', () => {
  const points = groups(12, 8, 10).map((point) => ({ ...point, previous: 10 }));
  const draw = (direction: 'up-is-good' | 'down-is-good' | 'neutral') => {
    const view = tableOf(inputOf(resultOf({ points, direction, compare: 'previous-year' })), {
      ...NONE,
      arrows: true,
    });
    return { view, drawing: renderTable(view, contextOf(90, 60)) };
  };
  const fillsOf = (direction: Parameters<typeof draw>[0]) =>
    ['hausse', 'baisse', 'stable'].map(
      (word) =>
        nodesOf(draw(direction).drawing, 'text').find(({ children }) => children[0] === word)?.attributes
          .fill,
    );
  const { good, bad } = DEFAULT_THEME.colors;
  expect(fillsOf('up-is-good')).toEqual([good, bad, undefined]);
  expect(fillsOf('down-is-good')).toEqual([bad, good, undefined]);
  expect(fillsOf('neutral')).toEqual([undefined, undefined, undefined]);
  expect(faults(draw('neutral').drawing, 90, 60)).toEqual([]);
  expect(describeTable('Zones', draw('neutral').view)).toContain('Évolution baisse \u221220\u202f%');
});
test('classes go from the lowest to the highest, and their figures stay readable', () => {
  const heat = { ...NONE, heat: true };
  const classes = (...values: number[]) =>
    tableOf(inputOf(resultOf({ points: groups(...values) })), heat).rows.map((row) => row.heat);
  expect(classes(100, 79, 50, 21, 0)).toEqual([4, 3, 2, 1, 0]);
  expect(classes(5, 5)).toEqual([2, 2]);
  for (const theme of [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) as PageTheme)]) {
    const view = tableOf(inputOf(resultOf({ points: groups(100, 79, 50, 21, 0) })), heat);
    const drawing = renderTable(view, { ...contextOf(90, 60), theme });
    const fills = nodesOf(drawing, 'rect').map(({ attributes: a }) => a.fill as string);
    expect(fills).toHaveLength(5);
    const figures = nodesOf(drawing, 'text').filter(({ children }) => /^\d/.test(String(children[0])));
    for (const [i, { attributes: a }] of figures.entries())
      expect(contrastRatio(a.fill ?? theme.colors.text, fills[i] as string)).toBeGreaterThanOrEqual(4.5);
  }
});
test('a small line for each row, when its values follow each other in time', () => {
  const months = byMonth([1, 2, 3]).points;
  const result = resultOf({
    points: groups(6, 9),
    split: { kind: 'time', unit: 'month' },
    series: months.map(({ key }, i) => ({ key, label: key, points: groups(i + 1, i === 1 ? null : 4 - i) })),
  });
  const view = tableOf(inputOf(result), { ...NONE, sparkline: true });
  expect(view.rows.map(({ spark }) => spark)).toEqual([
    [1, 2, 3],
    [4, null, 2],
  ]);
  expect(view.rows[1]?.cells[2]).toBe('de 4 à 2');
  const drawing = renderTable(view, contextOf(90, 40));
  expect(faults(drawing, 90, 40)).toEqual([]);
  expect(textsOf(drawing)).not.toContain('de 4 à 2');
  const drawn = nodesOf(drawing, 'path').filter(({ attributes: a }) => a['stroke-width'] === 0.35);
  expect(drawn.map(({ attributes: a }) => a.d?.match(/M/g)?.length)).toEqual([1, 2]);
});
test('a typed table, of any columns', () => {
  const view: TableView = {
    columns: [
      { name: 'Lot', align: 'left', kind: 'text' },
      { name: 'Surface (km²)', align: 'right', kind: 'number' },
      { name: 'Remarque', align: 'left', kind: 'text' },
    ],
    rows: [{ cells: ['A', '12', null] }, { cells: ['B', null, 'À revoir'] }],
    cut: 0,
  };
  const drawing = renderTable(view, contextOf(90, 40));
  expect(textsOf(drawing)).toEqual(expect.arrayContaining(['SURFACE (km²)', 'À revoir', 'n.\u00a0d.']));
  expect(faults(drawing, 90, 40)).toEqual([]);
  expect(textsOf(renderTable({ ...view, rows: [] }, context)).join(' ')).toBe('Aucune donnée');
});
test('no fault in any frame, and a description that stays short', () => {
  for (const count of [1, 7, 60, 300])
    for (const [width, height] of [
      [12, 8],
      [40, 30],
      [60, 90],
      [120, 90],
      [180, 40],
    ] as const) {
      const view = fiveOf(count, ALL);
      const drawing = renderTable(view, contextOf(width, height));
      expect(faults(drawing, width, height), `${count} ${width}×${height}`).toEqual([]);
      expect(describeTable('Zones', fitTable(view, contextOf(width, height))).length).toBeLessThan(2000);
    }
  expect(describeTable('Zones', fiveOf(300, ALL))).toMatch(/Et \d+ autres lignes\.$/);
});

const named = (...keys: string[]) =>
  keys.map((key, i) => ({ key, label: key === '__others__' ? 'Autres' : `Zone ${key}`, value: 90 - 10 * i }));
const second = (points: DataPoint[], changes = {}) => resultOf({ name: 'Délai', points, ...changes });
test('an indicator that has other groups: no figure of another group, nothing lost in silence', () => {
  const main = resultOf({ points: named('A', 'B', '__others__') });
  const view = tableOf(inputOf(main, { others: [second(named('C', 'A', 'D', '__others__'))] }), NONE);
  expect(view.rows.map(({ cells }) => cells[2])).toEqual(['80', 'non détaillé', 'non comparable']);
  const note =
    'Délai : non affichés : Zone C, Zone D, Autres ; «\u00a0non détaillé\u00a0» : dans «\u00a0Autres\u00a0» ou sans donnée';
  expect(view.notes).toEqual([note]);
  for (const width of [90, 60]) {
    const drawing = renderTable(view, contextOf(width, 60));
    expect(textsOf(drawing).join(' ')).toContain(note);
    expect(faults(drawing, width, 60)).toEqual([]);
  }
  expect(describeTable('Zones', view)).toContain(`${note}.`);
  // Without "Autres", a group that is not there has no data.
  const whole = tableOf(inputOf(main, { others: [second(named('A', 'C'))] }), NONE);
  expect(whole.rows.map(({ cells }) => cells[2])).toEqual(['90', 'n.\u00a0d.', 'non comparable']);
  expect(whole.notes).toEqual(['Délai : non affichés : Zone C']);
  const many = second(named('A', ...'CDEFGHI'));
  expect(tableOf(inputOf(main, { others: [many] }), NONE).notes?.[0]).toMatch(/Zone E et 4 autres$/);
});
test('an indicator that has the same groups, in any order, fills them all', () => {
  const main = resultOf({ points: named('A', 'B', '__others__') });
  const view = tableOf(inputOf(main, { others: [second(named('B', 'A', '__others__'))] }), NONE);
  expect(view.rows.map(({ cells }) => cells[2])).toEqual(['80', '90', '70']);
  expect(view.notes).toBeUndefined();
});
test('two long names never read the same', () => {
  const start = 'Atelier municipal de réparation et de prêt de vélos du quartier de la gare centrale';
  const points = ['nord', 'sud'].map((end, i) => ({ key: end, label: `${start} ${end}`, value: 5 - i }));
  for (const width of [90, 60, 40]) {
    const drawing = renderTable(tableOf(inputOf(resultOf({ points })), NONE), contextOf(width, 60));
    const words = textsOf(drawing).join(' ');
    expect(words, `${width}`).toMatch(/nord.*sud/);
    expect(faults(drawing, width, 60)).toEqual([]);
  }
});
test('small lines: their scale is said, and so are protected months', () => {
  const [a, b, c] = ['G0', 'G1', 'G2'] as [string, string, string];
  const at = (key: string, value: number | null): DataPoint =>
    value === null ? { ...masked(key), label: key } : { key, label: key, value };
  const timed = (changes: Partial<DataResult> = {}) =>
    resultOf({
      points: groups(6, 9, 4),
      split: { kind: 'time', unit: 'month' },
      series: [1, 2, 3, 4].map((i) => ({
        key: `2020-0${i}`,
        label: '',
        points: [at(a, i), at(b, i === 2 || i === 3 ? null : i), at(c, null)],
      })),
      ...changes,
    });
  const view = tableOf(inputOf(timed()), { ...NONE, sparkline: true });
  expect(view.rows.map(({ cells }) => cells[2])).toEqual([
    'de 1 à 4',
    'de 1 à 4 (Donnée protégée)',
    'protégé',
  ]);
  // Every month protected: none is given.
  const none = tableOf(inputOf(timed({ series: [], seriesMasked: true })), { ...NONE, sparkline: true });
  expect(none.rows.map(({ cells }) => cells[2])).toEqual(['protégé', 'protégé', 'protégé']);
  const drawing = renderTable(view, contextOf(90, 60));
  expect(textsOf(drawing)).toEqual(
    expect.arrayContaining(['Tendance : échelle propre à chaque ligne', 'Donnée protégée', 'protégé']),
  );
  expect(faults(drawing, 90, 60)).toEqual([]);
  const plain = timed({ points: groups(6) });
  expect(
    textsOf(renderTable(tableOf(inputOf(plain), { ...NONE, sparkline: true }), contextOf(90, 60))),
  ).not.toContain('Donnée protégée');
  // Months would add up to what is masked: that of all the groups, or of one.
  const total = tableOf(inputOf(timed({ total: null, totalMasked: true })), { ...NONE, sparkline: true });
  expect(total.columns.map(({ kind }) => kind)).not.toContain('spark');
  expect(total.rows.some(({ spark }) => spark)).toBe(false);
  const one = timed({ points: [...groups(6), { ...masked(b) }] });
  expect(tableOf(inputOf(one), { ...NONE, sparkline: true }).rows[1]).toEqual({
    cells: ['Zone G1', null, null],
    masked: true,
  });
});
test('a masked total hides the figures that add up to it, in every indicator', () => {
  const beside = second(named('A', 'B'), { total: null, totalMasked: true });
  const view = tableOf(inputOf(resultOf({ points: named('A', 'B') }), { others: [beside] }), NONE);
  expect(view.rows.map(({ cells }) => cells[2])).toEqual(['protégé', 'protégé']);
  const points = named('A', 'B').map((point) => ({ ...point, previous: 7 }));
  const before = resultOf({
    points,
    compare: 'previous-year',
    previousTotal: null,
    previousTotalMasked: true,
  });
  const changes = tableOf(inputOf(before), ALL);
  expect(changes.rows.map(({ cells }) => cells[2])).toEqual(['protégé', 'protégé']);
  expect(changes.rows.some(({ change }) => change)).toBe(false);
});
test('a head is written smaller rather than cut, and never without its unit', () => {
  const headed = (name: string, width: number) => {
    const others = [
      second(groups(3, 2), { name, unit: 'jours ouvrés' }),
      second(groups(1, 2), { name, unit: 'km' }),
    ];
    const drawing = renderTable(
      tableOf(inputOf(resultOf({ points: groups(3, 2) }), { others }), NONE),
      contextOf(width, 60),
    );
    expect(faults(drawing, width, 60)).toEqual([]);
    return textsOf(drawing).join(' ');
  };
  for (const width of [120, 90, 75]) {
    const words = headed('Durée moyenne de réparation', width);
    expect(words, `${width}`).toContain('(jours ouvrés)');
    expect(words).toContain('(km)');
    expect(words).not.toContain('…');
  }
  expect(headed('Durée moyenne constatée avant la réparation complète des vélos '.repeat(3), 90)).toContain(
    '(km)',
  );
});
test('coloured cells stay in the frame, whatever their column', () => {
  for (const width of [90, 60, 40]) {
    const drawing = renderTable(
      tableOf(inputOf(resultOf({ points: groups(9, 5, 1) })), { ...NONE, heat: true }),
      contextOf(width, 40),
    );
    for (const { attributes: a } of nodesOf(drawing, 'rect')) {
      expect(a.x ?? 0).toBeGreaterThanOrEqual(0);
      expect((a.x ?? 0) + (a.width ?? 0)).toBeLessThanOrEqual(width + 0.001);
    }
  }
});
test('a sentence that ends with an abbreviation has one full stop', () => {
  const view = tableOf(inputOf(resultOf({ points: named('A') }), { others: [second(named('C'))] }), NONE);
  expect(describeTable('Zones', view)).toContain('Délai n.\u00a0d. ');
  expect(describeTable('Zones', view)).not.toContain('..');
});

// Advance widths of the ten digits, in units of the font of the application.
const FILES = '../../../app/node_modules/@fontsource/source-sans-3/files/source-sans-3-latin-';
function digitsOf(weight: number): number[] {
  const font = openSync(fileURLToPath(new URL(`${FILES}${weight}-normal.woff2`, import.meta.url)));
  if (!('glyphForCodePoint' in font)) throw new Error('Several fonts in one file');
  return Array.from({ length: 10 }, (_, digit) => font.glyphForCodePoint(48 + digit).advanceWidth);
}
test.each([400, 700])('the ten digits of the font have one width, weight %d', (weight) => {
  const widths = digitsOf(weight);
  expect(widths[0]).toBeGreaterThan(300);
  expect(new Set(widths).size).toBe(1);
});
