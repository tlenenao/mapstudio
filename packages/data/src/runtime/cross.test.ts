import { describe, expect, test } from 'vitest';
import {
  type Counts,
  drawCounts,
  generator,
  intervalsOf,
  marginsOf,
  sumOf,
  tablesUpTo,
  transposed,
} from '../testing/crossed.ts';
import { type CrossOptions, crossDisclose } from './cross.ts';
import { disclose } from './disclosure.ts';

const isSmall = (count: number, threshold: number) => count > 0 && count < threshold;
/** The table as it is shown: '#' for a hidden cell. */
const shownOf = (counts: Counts, hidden: ReadonlySet<string>) =>
  counts.map((row, i) => row.map((count, j) => (hidden.has(`${i}:${j}`) ? '#' : count)));

/** With the totals of both groupings, as `compute` judges them. */
function crossed(
  counts: Counts,
  threshold: number,
  {
    of,
    margins = marginsOf(counts, threshold, of),
    ...amounts
  }: Partial<CrossOptions> & { of?: Counts } = {},
) {
  const hidden = crossDisclose(counts, threshold, { margins, ...(of ? { of } : {}), ...amounts });
  return { hidden, ...margins };
}

const nothingHidden = { rows: new Set<number>(), columns: new Set<number>(), total: false };

test('a hidden cell cannot be found from its row, nor from its column', () => {
  const counts = [
    [12, 2, 30],
    [15, 18, 22],
    [9, 14, 27],
  ];
  const { hidden } = crossed(counts, 5);
  expect(hidden).toContain('0:1');
  const inRow = (row: number) => [0, 1, 2].filter((column) => hidden.has(`${row}:${column}`)).length;
  const inColumn = (column: number) => [0, 1, 2].filter((row) => hidden.has(`${row}:${column}`)).length;
  for (const line of [0, 1, 2]) {
    expect(inRow(line)).not.toBe(1);
    expect(inColumn(line)).not.toBe(1);
  }
});
test('nothing small: nothing is hidden', () => {
  const found = crossed(
    [
      [12, 0],
      [5, 9],
    ],
    5,
  );
  expect(found).toEqual({ hidden: new Set(), rows: new Set(), columns: new Set(), total: false });
});
test('the smallest total: everything is hidden', () => {
  const { hidden, total } = crossed(
    [
      [1, 1],
      [0, 1],
    ],
    5,
  );
  expect([hidden.size, total]).toEqual([4, true]);
});
test('no row, or no column', () => {
  expect(crossed([], 5).hidden.size).toBe(0);
  expect(crossed([[], []], 5).hidden.size).toBe(0);
});

// Each row and each column of these tables would have no hidden cell, or at least two, with the small ones alone.
test('two hidden cells in each line are not enough: lines are combined', () => {
  const counts = [
    [3, 4, 20, 30],
    [4, 3, 2, 40],
    [50, 60, 3, 4],
    [70, 80, 4, 3],
  ];
  const small = new Set(
    counts.flatMap((row, i) => row.flatMap((count, j) => (isSmall(count, 5) ? [`${i}:${j}`] : []))),
  );
  // 1:2 is the hidden part of the first two rows, minus that of the first two columns.
  const visible = { ...nothingHidden, counts };
  const naive = intervalsOf({ ...visible, hidden: small }).find(({ cell }) => cell === '1:2');
  expect(naive).toEqual({ cell: '1:2', low: expect.closeTo(2, 6), high: expect.closeTo(2, 6) });
  const { hidden } = crossed(counts, 5);
  const found = intervalsOf({ ...visible, hidden }).find(({ cell }) => cell === '1:2');
  expect((found?.high ?? 0) - (found?.low ?? 0)).toBeGreaterThan(0.999);
});
test('a line that can only hold ones is hidden with its zeros', () => {
  const counts = [
    [1, 1, 1, 0],
    [20, 30, 40, 50],
    [25, 35, 45, 55],
  ];
  const { hidden } = crossed(counts, 3, { margins: nothingHidden });
  expect([0, 1, 2, 3].filter((column) => hidden.has(`0:${column}`))).toEqual([0, 1, 2, 3]);
});
test('totals judged elsewhere are kept', () => {
  const margins = { rows: new Set([1]), columns: new Set<number>(), total: false };
  const found = crossed(
    [
      [20, 30],
      [40, 50],
      [60, 70],
    ],
    5,
    { margins },
  );
  expect(found).toMatchObject(margins);
  // A visible cell of a row whose total is hidden would tell how large it is.
  expect([...found.hidden]).toEqual(expect.arrayContaining(['1:0', '1:1']));
});
test('what is left of a known denominator is judged too', () => {
  const [some, of] = [
    [
      [198, 60],
      [70, 80],
    ],
    [
      [200, 90],
      [100, 120],
    ],
  ];
  expect(crossed(some as Counts, 5).hidden.size).toBe(0);
  expect(crossed(some as Counts, 5, { of: of as Counts }).hidden).toContain('0:0');
});
test('hidden ones cannot be lowered: more cells are hidden', () => {
  // The reader knows that none of the nine is 0: three in each line can only be three ones.
  const counts = [
    [1, 1, 1, 30],
    [1, 1, 1, 40],
    [1, 1, 1, 50],
    [60, 70, 80, 90],
  ];
  const { hidden } = crossed(counts, 3, { margins: nothingHidden });
  expect(hidden.size).toBeGreaterThan(9);
});
test('a sum of 0 cannot be lowered: more cells are hidden', () => {
  const counts = [
    [2, 9, 30],
    [9, 9, 30],
    [30, 30, 30],
  ];
  const amounts = [
    [0, 0, 6],
    [5, 5, 6],
    [6, 6, 6],
  ];
  // With the counts alone, 0:0 and 0:1 are hidden in the first row: together 0, so 0 each.
  expect(crossed(counts, 5).hidden).toEqual(new Set(['0:0', '0:1', '1:0', '1:1']));
  const { hidden } = crossed(counts, 5, { amounts });
  const found = intervalsOf({ ...nothingHidden, counts: amounts, hidden });
  for (const { low, high } of found) expect(high - low).toBeGreaterThan(0.999);
});

const draws = Array.from({ length: 1000 }, (_, index) => {
  const random = generator(7919 * (index + 1));
  const [height, width] = [2 + random(6), 2 + random(5)];
  const threshold = [3, 5, 11][random(3)] as number;
  return { counts: drawCounts(random, height, width, [2, 6, 20, 60][random(4)] as number), threshold };
});
test.each([
  {
    counts: [
      [6, 39],
      [1, 4],
    ],
    of: [
      [22, 100],
      [2, 8],
    ],
    cell: '1:0',
  },
  {
    counts: [
      [4, 0],
      [3, 1],
      [7, 3],
      [0, 0],
    ],
    of: [
      [12, 0],
      [12, 2],
      [24, 7],
      [3, 1],
    ],
    cell: '1:1',
  },
  {
    counts: [
      [11, 9, 13, 22],
      [6, 41, 2, 14],
      [16, 21, 21, 4],
      [8, 6, 1, 0],
    ],
    of: [
      [14, 14, 17, 33],
      [12, 78, 3, 19],
      [25, 39, 26, 6],
      [12, 10, 2, 0],
    ],
    cell: '3:2',
  },
])('1 of 2 is not known by subtraction, cell $cell', ({ counts, of, cell }) => {
  const found = intervalsOf({ counts, of, ...crossed(counts, 3, { of }) }).find((one) => one.cell === cell);
  expect((found?.high ?? 0) - (found?.low ?? 0)).toBeGreaterThanOrEqual(1);
});

// Found by the review: no loop at all, and the search stopped there.
test.each([
  {
    counts: [
      [10, 3],
      [3, 0],
    ],
    of: [
      [11, 9],
      [13, 9],
    ],
  },
  {
    counts: [
      [30, 43],
      [17, 55],
      [39, 0],
      [36, 0],
    ],
    of: [
      [31, 50],
      [17, 58],
      [44, 0],
      [39, 0],
    ],
  },
])('one person left is not known when there is no loop: $counts', ({ counts, of }) => {
  const { hidden, ...margins } = crossed(counts, 3, { of });
  expect(margins).toEqual(nothingHidden);
  const found = intervalsOf({ counts, of, hidden, ...margins }).find(({ cell }) => cell === '0:0');
  expect((found?.high ?? 0) - (found?.low ?? 0)).toBeGreaterThan(0.999);
});
test('a sum of 2 rows is not known when there is no loop', () => {
  const [counts, amounts] = [
    [
      [8, 18],
      [44, 1],
    ],
    [
      [8, 0],
      [0, 2],
    ],
  ];
  const shown = crossed(counts, 5, { amounts });
  for (const { low, high } of intervalsOf({ ...shown, counts: amounts }))
    expect(high - low).toBeGreaterThan(0.999);
});
test('a row at 100 % may not be shown beside the table, which protects itself', () => {
  const [counts, of] = [
    [
      [0, 12, 0],
      [8, 2, 11],
    ],
    [
      [4, 12, 10],
      [8, 2, 11],
    ],
  ];
  expect(shownOf(counts, crossed(counts, 3, { of }).hidden).flat()).toEqual(new Array(6).fill('#'));
});
// Found by the review: the second column is at 100 %, so 2 of 60 was the only hidden cell of its row.
test('a line at 0 or 100 % never leaves a single hidden cell across it', () => {
  const [counts, of] = [
    [
      [40, 2],
      [30, 25],
      [20, 18],
    ],
    [
      [40, 60],
      [30, 50],
      [20, 40],
    ],
  ];
  const { hidden } = crossed(counts, 5, { of });
  expect([hidden.has('0:0'), hidden.has('0:1')]).toEqual([true, true]);
});

describe('1,000 drawn tables', () => {
  test('no row and no column with a visible total has a single hidden cell', () => {
    for (const { counts, threshold } of draws) {
      const { hidden, rows, columns } = crossed(counts, threshold);
      const single = (table: string[][], known: ReadonlySet<number>) =>
        table.some((line, i) => !known.has(i) && line.filter((cell) => hidden.has(cell)).length === 1);
      const cells = counts.map((row, i) => row.map((_, j) => `${i}:${j}`));
      const turned = (counts[0] ?? []).map((_, j) => counts.map((_, i) => `${i}:${j}`));
      expect([counts, single(cells, rows), single(turned, columns)]).toEqual([counts, false, false]);
    }
  });
  test('every small count is hidden, and the totals are those of `disclose`', () => {
    for (const { counts, threshold } of draws) {
      const { hidden, rows, columns } = crossed(counts, threshold);
      const forgotten = shownOf(counts, hidden)
        .flat()
        .filter((cell) => cell !== '#' && isSmall(cell as number, threshold));
      expect(forgotten).toEqual([]);
      expect(rows).toEqual(disclose(counts.map(sumOf), threshold).hidden);
      expect(columns).toEqual(disclose(transposed(counts).map(sumOf), threshold).hidden);
    }
  });
  // Against a reader who combines all that is shown, but does not know the rule. The next check is about the rule.
  test('from all that is shown, every hidden cell has more than one possible value', () => {
    let checked = 0;
    for (const { counts, threshold } of draws) {
      const { hidden, rows, columns, total } = crossed(counts, threshold);
      for (const { cell, low, high } of intervalsOf({ counts, hidden, rows, columns, total })) {
        const [row = 0, column = 0] = cell.split(':').map(Number);
        const count = counts[row]?.[column] as number;
        // The check itself: the true value is always possible.
        if (low > count + 1e-6 || high < count - 1e-6)
          throw new Error(`${cell} of ${JSON.stringify(counts)}`);
        if (high - low < 0.999) expect([counts, threshold, cell, low, high]).toBe('several values');
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
  test('of known denominators: no small numerator, nor small remainder, is known', () => {
    let checked = 0;
    for (const [index, { counts: of, threshold }] of draws.slice(0, 100).entries()) {
      const random = generator(index + 1);
      const share = [5, 30, 95][random(3)] as number;
      const counts = of.map((row) =>
        row.map(
          (all) => Array.from({ length: all }, () => random(100)).filter((draw) => draw < share).length,
        ),
      );
      const shown = crossed(counts, threshold, { of });
      for (const { cell, low, high } of intervalsOf({ counts, of, ...shown })) {
        const [row = 0, column = 0] = cell.split(':').map(Number);
        const [some, all] = [counts[row]?.[column] as number, of[row]?.[column] as number];
        // Known without harm: a value that is not small, and 0 or 100 % of a small denominator, itself not published.
        const isSmall = (value: number) => value > 0 && value < threshold;
        if (some === 0 || some === all || !(isSmall(some) || isSmall(all - some))) continue;
        if (high - low < 0.999) expect([counts, of, threshold, cell, low, high]).toBe('several values');
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
  }, 60_000);
  test('the order of the rows and of the columns changes nothing, nor which of the two is in rows', () => {
    for (const [index, { counts, threshold }] of draws.slice(0, 300).entries()) {
      const random = generator(index + 1);
      const shuffled = (size: number) =>
        Array.from({ length: size }, (_, rank) => ({ rank, draw: random(1e6) }))
          .sort((a, b) => a.draw - b.draw)
          .map(({ rank }) => rank);
      const [rows, columns] = [shuffled(counts.length), shuffled(counts[0]?.length ?? 0)];
      const { hidden } = crossed(counts, threshold);
      const moved = rows.map((row) => columns.map((column) => counts[row]?.[column] as number));
      const back = [...crossed(moved, threshold).hidden].map((cell) => {
        const [row = 0, column = 0] = cell.split(':').map(Number);
        return `${rows[row]}:${columns[column]}`;
      });
      expect(new Set(back)).toEqual(hidden);
      const turned = [...crossed(transposed(counts), threshold).hidden];
      expect(new Set(turned.map((cell) => cell.split(':').reverse().join(':')))).toEqual(hidden);
    }
  });
});

/**
 * Against a reader who knows the rule and tries every table: those that would be shown in the same way must not
 * agree on any small count. What the totals alone give away is not counted: phase 1 answers for it.
 */
describe('every table up to a total', () => {
  function givenAway(
    tables: Iterable<Counts>,
    threshold: number,
    show: (counts: Counts) => { totals: unknown; cells: unknown },
  ): string[] {
    const seen = new Map<string, { possible: Set<number>[]; totals: string }>();
    const byTotals = new Map<string, Set<number>[]>();
    for (const counts of tables) {
      const { totals, cells } = show(counts);
      const [known, view] = [JSON.stringify(totals), JSON.stringify([totals, cells])];
      const all = counts.flat();
      const one = seen.get(view) ?? { possible: all.map(() => new Set<number>()), totals: known };
      const other = byTotals.get(known) ?? all.map(() => new Set<number>());
      for (const [place, count] of all.entries()) {
        one.possible[place]?.add(count);
        other[place]?.add(count);
      }
      seen.set(view, one);
      byTotals.set(known, other);
    }
    return [...seen].flatMap(([view, { possible, totals }]) =>
      possible.some(
        (values, place) =>
          values.size === 1 &&
          isSmall([...values][0] as number, threshold) &&
          (byTotals.get(totals)?.[place]?.size ?? 0) > 1,
      )
        ? [view]
        : [],
    );
  }
  const masked = (values: number[], hidden: ReadonlySet<number>) =>
    values.map((value, place) => (hidden.has(place) ? '#' : value));

  test.each([
    { height: 2, width: 2, most: 20, threshold: 5 },
    { height: 2, width: 3, most: 13, threshold: 3 },
    { height: 2, width: 3, most: 14, threshold: 4 },
    { height: 3, width: 3, most: 8, threshold: 3 },
  ])('counts, $height × $width up to $most, threshold $threshold', ({ height, width, most, threshold }) => {
    const found = givenAway(tablesUpTo(height, width, most), threshold, (counts) => {
      const { hidden, rows, columns, total } = crossed(counts, threshold);
      const totals = [
        masked(counts.map(sumOf), rows),
        masked(transposed(counts).map(sumOf), columns),
        total ? '#' : sumOf(counts.flat()),
      ];
      return { totals, cells: shownOf(counts, hidden) };
    });
    expect(found).toEqual([]);
  });
  /** The first two columns are the numerator, the last two what is left of the denominator. */
  function shownRate(both: Counts) {
    const some = both.map((row) => row.slice(0, 2));
    const of = both.map((row) => [0, 1].map((j) => (row[j] as number) + (row[j + 2] as number)));
    const { hidden, rows, columns, total } = crossed(some, 3, { of });
    const totals = [
      masked(some.map(sumOf), rows),
      masked(transposed(some).map(sumOf), columns),
      total ? '#' : sumOf(some.flat()),
      of,
    ];
    return { totals, cells: shownOf(some, hidden) };
  }
  test('rates of known denominators, 2 × 2 up to 10, threshold 3', () => {
    expect(givenAway(tablesUpTo(2, 4, 10), 3, shownRate)).toEqual([]);
  });
  test('rates of 11 and 9, 13 and 9, threshold 3', () => {
    const upTo = (most: number) => Array.from({ length: most + 1 }, (_, count) => count);
    const tables = upTo(11).flatMap((a) =>
      upTo(9).flatMap((b) =>
        upTo(13).flatMap((c) =>
          upTo(9).map((d) => [
            [a, b, 11 - a, 9 - b],
            [c, d, 13 - c, 9 - d],
          ]),
        ),
      ),
    );
    expect(givenAway(tables, 3, shownRate)).toEqual([]);
  });
});
