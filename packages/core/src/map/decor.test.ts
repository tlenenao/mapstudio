import { crc32, inflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { faults, measureText, nodesOf, read, textsOf } from '../charts/testing/index.ts';
import {
  contrastRatio,
  DEFAULT_THEME,
  type Rect,
  type Renderer,
  type SvgNode,
  svgNodeSchema,
} from '../schema/index.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { type DecorInput, drawDecor } from './decor.ts';
import { type Legend, legendOf } from './legend.ts';
import { paint } from './picture.ts';
import { ramps } from './ramps.ts';
import {
  classes,
  LIMITS_10_20_40,
  line,
  marker,
  randomOf,
  randomRenderer,
  TYPES,
  withRenderer,
  ZONES,
} from './testing/index.ts';

const EXTENT = { x: 0, y: 5_621_521, wkid: 3857, scale: 100_000 };
const NOTHING = { legend: 'none', scaleBar: false, north: false, locator: false } as const;
const ALL = { scaleBar: true, north: true, locator: true };
const RED: [number, number, number, number] = [255, 0, 0, 255];
const legendFor = (renderer: Renderer, theme = DEFAULT_THEME) =>
  legendOf(
    { setting: withRenderer(renderer), facts: ZONES, original: null },
    theme,
    null,
    null,
    ramps,
  ) as Legend;
const inputOf = (changes: Partial<DecorInput> = {}): DecorInput => ({
  ...{ size: { width: 120, height: 90 }, body: 10, legends: [], decor: NOTHING, extent: EXTENT },
  ...{ rotation: 0, insets: [], locator: null, theme: DEFAULT_THEME, measurer: measureText },
  ...changes,
});
const drawn = (changes: Partial<DecorInput>) => {
  const result = drawDecor(inputOf(changes));
  if (!result.decor) throw new Error('nothing drawn');
  return { ...result, decor: result.decor };
};
const themes = [DEFAULT_THEME, ...SKINS.map(({ id }) => themeOf(`${id}@1`, SKINS) ?? DEFAULT_THEME)];

test.each(Object.keys(TYPES))('%s: clean in every skin, below and beside', (type) => {
  for (const theme of themes)
    for (const legend of ['below', 'right'] as const) {
      const legends = [legendFor(TYPES[type] as Renderer, theme)];
      const decor = { ...ALL, legend };
      const result = drawn({ legends, theme, decor, rotation: 20, imposed: true });
      expect(result.overflow).toBe(false);
      expect(svgNodeSchema.safeParse(result.decor).success).toBe(true);
      expect(faults(result.decor, 120, 90)).toEqual([]);
      expect(textsOf(result.decor).join(' ')).toContain(legends[0]?.title);
      const { width, height } = result.frame;
      expect(legend === 'below' ? [width, height < 90] : [height, width < 120]).toEqual([
        ...[legend === 'below' ? 120 : 90, true],
      ]);
    }
});
test('a picture is laid at its size, mixed with the page', () => {
  const outline = 'M0,0H0.085V0.085H0Z';
  const picture = { type: 'picture', columns: 2, rows: 1, pixels: '/wAA/wAAAAA=', outline } as const;
  const symbol = { type: 'picture', image: paint(picture, 0.5, '#ffffff') } as const;
  const legends: Legend[] = [
    { title: 'Sites', layer: 'Sites', entries: [{ kind: 'swatch', label: '', symbol }] },
  ];
  const { decor } = drawn({ legends, decor: { ...NOTHING, legend: 'below' } });
  expect(svgNodeSchema.safeParse(decor).success).toBe(true);
  const [image] = nodesOf(decor, 'image');
  const { width, height, href = '' } = image?.attributes ?? {};
  // Another address, or a transparency.
  for (const other of ['https://example.org/a.png', `${href}" x="`, href.replace('CAIA', 'CAYA')]) {
    const accepts = (address: string) =>
      svgNodeSchema.safeParse({ tag: 'image', attributes: { href: address }, children: [] }).success;
    expect([accepts(href), accepts(other)]).toEqual([true, false]);
  }
  // 300 dots per inch.
  expect([width, height]).toEqual([expect.closeTo(0.169, 3), expect.closeTo(0.085, 3)]);
  // The empty dot is cut: over a coloured shape, its white would be seen.
  const clip = image?.attributes['clip-path'];
  expect(clip).toBe(`path('${outline}')`);
  for (const other of ["path('M0,0')url(#a)", 'url(#a)', "path('M0,0');fill:url(#a)"])
    expect(
      svgNodeSchema.safeParse({ ...image, attributes: { ...image?.attributes, 'clip-path': other } }).success,
    ).toBe(false);
  const png = Buffer.from(href.split(',')[1] as string, 'base64');
  const size = png.readUInt32BE(33);
  expect(png.toString('latin1', 37, 41)).toBe('IDAT');
  expect(png.readUInt32BE(41 + size)).toBe(crc32(png.subarray(37, 41 + size)));
  expect([...inflateSync(png.subarray(41, 41 + size))]).toEqual([0, 255, 128, 128, 255, 255, 255]);
});
test('nothing asked, nothing drawn', () => {
  expect(drawDecor(inputOf({ legends: [legendFor(LIMITS_10_20_40)] }))).toEqual({
    ...{ frame: { x: 0, y: 0, width: 120, height: 90 }, decor: null, boxes: [], overflow: false },
  });
});
test('three layers: the names go from the top one to the bottom one', () => {
  const legends = ['bas', 'milieu', 'haut'].map((title) => ({ ...legendFor(LIMITS_10_20_40), title }));
  for (const legend of ['below', 'right'] as const) {
    const { decor } = drawn({ legends, decor: { ...NOTHING, legend } });
    const titles = textsOf(decor).filter((text) => /bas|milieu|haut/.test(text));
    expect(titles).toEqual(['haut', 'milieu', 'bas']);
  }
});
test('it says where it draws, and not the map between', () => {
  const extent = { ...EXTENT, x: 2000, y: EXTENT.y + 1000, scale: 25_000 };
  const { boxes, frame } = drawn({
    legends: [legendFor(LIMITS_10_20_40)],
    decor: { ...NOTHING, legend: 'below', scaleBar: true },
    insets: [{ extent, width: 80, height: 40 }],
  });
  expect(boxes).toHaveLength(3);
  const [inset, scale, legend] = boxes;
  expect(inset?.width).toBeCloseTo(20);
  expect((scale?.y ?? 0) + (scale?.height ?? 0)).toBeLessThan(frame.height);
  expect(legend?.y).toBeGreaterThan(frame.height);
});
test('two layers with the same title have their names', () => {
  const one = legendFor(LIMITS_10_20_40);
  const legends = [one, { ...one, layer: 'Quartiers' }, { ...one, title: 'Autre' }];
  const { decor } = drawn({
    legends,
    decor: { ...NOTHING, legend: 'right' },
    size: { width: 200, height: 150 },
  });
  const texts = textsOf(decor).join(' ');
  for (const title of ['Quartiers – Taux de réparation', 'Zones – Taux de réparation'])
    expect(texts).toContain(title);
  expect(texts).not.toContain('Zones – Autre');
});
test('too small: the map keeps its share, whole legends only, and the lack is said', () => {
  const legends = Array.from({ length: 6 }, (_, i) => ({
    ...legendFor(LIMITS_10_20_40),
    title: `Couche ${i}`,
  }));
  for (const [width, height] of [
    [60, 40],
    [40, 60],
    [20, 15],
    [5, 5],
  ] as const)
    for (const legend of ['below', 'right'] as const) {
      const size = { width, height };
      const { decor, frame, overflow } = drawDecor(inputOf({ size, legends, decor: { ...NOTHING, legend } }));
      expect(overflow).toBe(true);
      expect(frame.width * frame.height).toBeGreaterThanOrEqual(0.6 * width * height - 0.01);
      // Under 40 mm there is no room even for the words: `overflow` alone says it.
      expect(decor === null).toBe(Math.min(width, height) < 40);
      if (!decor) continue;
      expect(faults(decor, width, height)).toEqual([]);
      const texts = textsOf(decor).join(' ');
      expect(texts).toMatch(/incomplète/);
      expect(texts.match(/plus de 40/g)?.length).toBe(texts.match(/Couche/g)?.length);
    }
});
test('a limit is never cut: a frame too narrow for it has no legend', () => {
  const legends = [legendFor(classes(0, 1_234_567_890, 2_345_678_901, 3_456_789_012))];
  const size = { width: 25, height: 90 };
  const { decor, overflow } = drawDecor(inputOf({ size, legends, decor: { ...NOTHING, legend: 'right' } }));
  expect(overflow).toBe(true);
  expect(decor ? textsOf(decor).join('') : '').not.toMatch(/\d/);
});
test('north turns with the ground, clockwise as the view does, and shows itself when it is not up', () => {
  const direction = (rotation: number) => {
    const { decor } = drawn({ rotation, decor: { ...NOTHING, north: rotation === 0 } });
    const [letter] = read(decor).texts;
    const [disc] = nodesOf(decor, 'circle');
    const x = ((letter?.left ?? 0) + (letter?.right ?? 0)) / 2 - (disc?.attributes.cx ?? 0);
    const y = ((letter?.top ?? 0) + (letter?.bottom ?? 0)) / 2 - (disc?.attributes.cy ?? 0);
    return [Math.sign(Math.round(x)) + 0, Math.sign(Math.round(y)) + 0];
  };
  expect(drawDecor(inputOf()).decor).toBeNull();
  expect(direction(0)).toEqual([0, -1]);
  expect(direction(90)).toEqual([1, 0]);
  expect(direction(-90)).toEqual([-1, 0]);
  expect(direction(180)).toEqual([0, 1]);
});
test('the scale is that of the ground, and only when it was asked', () => {
  const extent = { ...EXTENT, scale: 25_000 / Math.SQRT1_2 };
  const texts = (imposed: boolean) =>
    textsOf(drawn({ extent, imposed, decor: { ...NOTHING, scaleBar: true } }).decor);
  expect(texts(true)).toEqual(['1\u00a0km', '1:25\u202f000 environ']);
  expect(texts(false)).toEqual(['1\u00a0km']);
});

// Without what makes the line stand out: the last path is the line.
const lineOf = (changes: Partial<DecorInput>): Rect | null => {
  const { decor } = drawDecor(inputOf(changes));
  const path = decor && nodesOf(decor, 'path').at(-1);
  if (!path) return null;
  const { points } = read({ ...path, tag: 'path' } as SvgNode);
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const round = (value: number) => Math.round(value * 100) / 100;
  return { x: round(x), y: round(y), width: round(Math.max(...xs) - x), height: round(Math.max(...ys) - y) };
};
test('the linked map is a rectangle at its place', () => {
  const extent = { ...EXTENT, x: 2000, y: EXTENT.y + 1000, scale: 25_000 };
  const inset = { extent, width: 80, height: 40 };
  const at = (changes: object) => [{ ...inset, extent: { ...extent, ...changes } }];
  // 80 mm at 1:25,000 are 20 mm at 1:100,000; 2,000 m to the east, 20 mm; 1,000 m to the north, 10 mm up.
  expect(lineOf({ insets: [inset] })).toEqual({ x: 70, y: 30, width: 20, height: 10 });
  // The ground turned by a quarter, clockwise: the north is on the right, the east at the bottom.
  expect(lineOf({ insets: [inset], rotation: 90, decor: NOTHING })).not.toBeNull();
  const [first] = nodesOf(drawn({ insets: [inset], rotation: 90 }).decor, 'path');
  const { points } = read(first as SvgNode);
  expect([Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))]).toEqual([65, 75]);
  expect([Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([, y]) => y))]).toEqual([55, 75]);
  // Entirely out, or all around: no edge to see.
  expect(lineOf({ insets: at({ x: 50_000 }) })).toBeNull();
  expect(lineOf({ insets: at({ scale: 1_000_000 }) })).toBeNull();
  // Another projection cannot be compared; the names of the same one can.
  expect(lineOf({ insets: at({ wkid: 32631 }) })).toBeNull();
  expect(lineOf({ insets: at({ wkid: 102100 }) })).not.toBeNull();
  // Too small to be seen: a mark around its centre.
  expect(lineOf({ insets: [{ ...inset, width: 1, height: 1 }] })).toMatchObject({ x: 79, width: 2 });
  // Half out: cut at the edge.
  expect(lineOf({ insets: at({ x: 6000 }) })).toMatchObject({ x: 110, width: 10 });
});
test('the locator is in a corner, 22 mm at most, and never larger than it was drawn', () => {
  const placed = (size: number, changes: Partial<DecorInput> = {}) => {
    const locator = { tag: 'svg' as const, children: [], attributes: { viewBox: `0 0 ${size} ${size}` } };
    const { decor, overflow } = drawDecor(
      inputOf({ locator, decor: { ...NOTHING, locator: true }, ...changes }),
    );
    return { box: decor && nodesOf(decor, 'svg')[0]?.attributes, overflow };
  };
  expect(placed(40).box).toMatchObject({ width: 22, height: 22 });
  expect(placed(15).box).toMatchObject({ width: 15, height: 15 });
  expect(placed(40, { size: { width: 20, height: 20 } })).toEqual({ box: null, overflow: true });
  const broken = { tag: 'svg' as const, children: [], attributes: {} };
  expect(placed(1, { locator: broken })).toEqual({ box: null, overflow: true });
});
test('lines are never thinner than a quarter of a point', () => {
  const legends = [legendFor({ type: 'simple', symbol: line(RED, 0.01) })];
  const { decor } = drawn({ legends, decor: { ...NOTHING, legend: 'below' } });
  expect(nodesOf(decor, 'path')[0]?.attributes['stroke-width']).toBeCloseTo(0.088, 3);
});
test('a light area is closed by a line that can be seen, whatever its own outline', () => {
  const white = { ...line([255, 255, 255, 255], 1) };
  const area = (color: typeof RED | null, outline: typeof white) =>
    ({ type: 'esriSFS', style: 'esriSFSSolid', color, outline }) as const;
  const edgeOf = (symbol: ReturnType<typeof area>, theme = DEFAULT_THEME) => {
    const legends = [legendFor({ type: 'simple', symbol }, theme)];
    const { decor } = drawn({ legends, theme, decor: { ...NOTHING, legend: 'below' } });
    return nodesOf(decor, 'rect')[0]?.attributes ?? {};
  };
  for (const theme of themes) {
    const { stroke, ...edge } = edgeOf(area([250, 250, 250, 255], white), theme);
    expect(contrastRatio(String(stroke), theme.colors.background)).toBeGreaterThan(3);
    expect(edge['stroke-width']).toBeCloseTo(0.088, 3);
  }
  // Its own, when it is seen, or when it is the whole drawing.
  expect(edgeOf(area(RED, line([0, 0, 0, 255], 1))).stroke).toBe('#000000');
  expect(edgeOf(area(null, line([255, 220, 0, 255], 1))).stroke).toBe('#ffdc00');
});
test('a turned marker turns against the clock, as in ArcGIS', () => {
  const symbol = { ...marker(RED, 20), style: 'esriSMSTriangle' as const, angle: 90 };
  const { decor } = drawn({
    legends: [legendFor({ type: 'simple', symbol })],
    decor: { ...NOTHING, legend: 'below' },
  });
  const [tip, ...others] = read(nodesOf(decor, 'path')[0] as SvgNode).points as [number, number][];
  expect(others.every(([x]) => x >= (tip?.[0] ?? 0))).toBe(true);
});
test('hundreds of random legends, in random blocks', () => {
  const random = randomOf(7);
  let whole = 0;
  for (let round = 0; round < 1500; round++) {
    const [width, height] = [30 + random() * 200, 30 + random() * 200];
    const count = 1 + Math.floor(random() * 3);
    const legends = Array.from({ length: count }, () => legendFor(randomRenderer(random))).filter(Boolean);
    const legend = random() < 0.5 ? 'below' : 'right';
    const { decor, frame, overflow } = drawn({
      ...{ size: { width, height }, legends, decor: { ...ALL, legend }, rotation: 30 },
    });
    expect(svgNodeSchema.safeParse(decor).success).toBe(true);
    expect(faults(decor, width, height)).toEqual([]);
    expect(frame.width * frame.height).toBeGreaterThanOrEqual(
      0.6 * width * height - 0.001 * (width + height),
    );
    if (overflow) continue;
    whole++;
    const texts = textsOf(decor).join(' ').replaceAll(/\s/g, '');
    const labels = legends.flatMap(({ title, entries }) => [
      title,
      ...entries.flatMap((entry) => {
        if (entry.kind === 'ramp') return [entry.from, entry.to];
        return entry.kind === 'sizes' ? entry.sizes.map(({ label }) => label) : [entry.label];
      }),
    ]);
    for (const label of labels) expect(texts).toContain(label.replaceAll(/\s/g, ''));
  }
  expect(whole).toBeGreaterThan(700);
});
