import { produce } from 'immer';
import { describe, expect, test } from 'vitest';
import { prepareCharts } from '../charts/index.ts';
import { byMonth, masked, resultOf } from '../charts/testing/index.ts';
import { GRID_TEMPLATE, type Template } from '../layout/index.ts';
import {
  type Block,
  type DataResult,
  DEFAULT_THEME,
  type Definition,
  type FormatId,
  formatIdSchema,
  type Placement,
  pageOf,
  parseDefinition,
  type SvgNode,
  type TextRole,
} from '../schema/index.ts';
import { VERSION_1 } from '../schema/testing/version-1.ts';
import { SKINS, themeOf } from '../theme/index.ts';
import { type CheckInput, checkPage, type Finding, fixOf, type RuleId } from './index.ts';
import {
  chartBlock,
  composed,
  type Extra,
  freely,
  imageBlock,
  inSlot,
  kpiBlock,
  mapBlock,
  pageWith,
  recompose,
  shapeBlock,
  textBlock,
} from './testing/index.ts';

// Not `beforeAll`: the lists of cases are composed before it.
await prepareCharts(['bar']);

const pageIn = (format: FormatId, blocks: Block[]) =>
  pageWith(blocks, (definition) => {
    definition.parameters.format = format;
  });
const withFormat = (blocks: Block[], format: FormatId, extra?: Extra) =>
  composed(pageIn(format, blocks), extra);
const input = (blocks: Block[], extra?: Extra) => composed(pageWith(blocks), extra);
const found = (page: CheckInput, rule: RuleId) => checkPage(page).filter((finding) => finding.rule === rule);
const rulesOf = (page: CheckInput) => checkPage(page).map(({ rule }) => rule);
const THEMES = [DEFAULT_THEME, ...SKINS.map(({ id, version }) => themeOf(`${id}@${version}`, SKINS))].flatMap(
  (theme) => theme ?? [],
);
const LONG =
  'Les réparations de l’atelier ont progressé en un an grâce à l’élargissement des horaires et à l’accueil.';
const USUAL = [
  textBlock('title', inSlot('banner'), 'Bilan des ateliers', 'title'),
  kpiBlock('repairs', inSlot('hero')),
  chartBlock('bars', inSlot('main')),
  textBlock('text', inSlot('side'), 'Les réparations progressent.'),
  textBlock('sources', inSlot('footer'), 'Source : Atelier', 'sources'),
];
// Changes what was computed, not the definition.
const drawnAs = (page: CheckInput, id: string, children: SvgNode[]): CheckInput =>
  produce(page, ({ document }) => {
    const content = document.pages[0]?.blocks.find((block) => block.id === id)?.content;
    if (content?.kind === 'drawing') content.drawing.children = children;
  });

describe('a page made by the engine alone raises nothing, but for the charts of a banner', () => {
  test.each(formatIdSchema.options)('%s, in every theme', (format) => {
    for (const theme of THEMES)
      for (const density of ['auto', 'airy', 'standard', 'dense'] as const) {
        const definition = pageWith(USUAL, (draft) => {
          draft.parameters.format = format;
          draft.template.density = density;
        });
        const page = composed(definition, { theme });
        const raised = checkPage(page).map((one) => [one.rule, one.block, one.detail.size, fixOf(one, page)]);
        // A fault of the engine: `fit` of the charts takes 7 points for the least on a screen too, and the body of a
        // banner has only 9. No size of block corrects it.
        const known = format === 'banner' ? [['small-text', 'bars', 8.1, null]] : [];
        expect([theme.ref, density, raised]).toEqual([theme.ref, density, known]);
      }
  });
  test('every form of chart, in every theme', () => {
    const kinds = ['bar', 'grouped-bar', 'stacked-bar-100', 'line', 'area', 'donut', 'histogram'] as const;
    for (const theme of THEMES)
      for (const kind of kinds) {
        const result = ['line', 'area'].includes(kind) ? byMonth([3, 5, 4, 8]) : resultOf();
        const page = input([chartBlock('chart', inSlot('main'), kind)], {
          theme,
          results: new Map([['chart', result]]),
        });
        expect([theme.ref, kind, checkPage(page)]).toEqual([theme.ref, kind, []]);
      }
  });
  test('the saved pages of version 1', () => {
    const raised = Object.entries(VERSION_1).flatMap(([name, saved]) =>
      THEMES.flatMap((theme) =>
        checkPage(composed(parseDefinition(saved) as Definition, { theme })).map(
          ({ rule, block }) => `${name} ${theme.ref} ${rule} ${block}`,
        ),
      ),
    );
    expect(raised).toMatchInlineSnapshot(`
      [
        "every-type default@1 missing-alt map-1",
        "every-type default@1 missing-alt table-1",
        "every-type default@1 missing-alt image-1",
        "every-type editorial@1 missing-alt map-1",
        "every-type editorial@1 missing-alt table-1",
        "every-type editorial@1 missing-alt image-1",
        "every-type institutional@1 missing-alt map-1",
        "every-type institutional@1 missing-alt table-1",
        "every-type institutional@1 missing-alt image-1",
        "every-type sober@1 missing-alt map-1",
        "every-type sober@1 missing-alt table-1",
        "every-type sober@1 missing-alt image-1",
        "editor default@1 overlap badge",
        "editor editorial@1 overlap badge",
        "editor institutional@1 overlap badge",
        "editor sober@1 overlap badge",
        "charts default@1 small-text line",
        "charts default@1 small-text area",
        "charts default@1 small-text donut",
        "charts default@1 small-text histogram",
        "charts editorial@1 small-text line",
        "charts editorial@1 small-text area",
        "charts editorial@1 small-text donut",
        "charts editorial@1 small-text histogram",
        "charts institutional@1 small-text line",
        "charts institutional@1 small-text area",
        "charts institutional@1 small-text donut",
        "charts institutional@1 small-text histogram",
        "charts sober@1 small-text line",
        "charts sober@1 small-text area",
        "charts sober@1 small-text donut",
        "charts sober@1 small-text histogram",
        "settings default@1 missing-alt table-1",
        "settings editorial@1 missing-alt table-1",
        "settings institutional@1 missing-alt table-1",
        "settings sober@1 missing-alt table-1",
      ]
    `);
  });
});

describe('contrast', () => {
  test('of a text with the block that is really behind it', () => {
    const page = (color: string) =>
      input([
        shapeBlock('blue', freely(20, 20, 100, 40), color),
        textBlock('text', freely(30, 30, 60, 20, 0, 1)),
      ]);
    expect(found(page('#1f5a96'), 'contrast')).toEqual([
      {
        ...{ rule: 'contrast', level: 'warning', block: 'text', others: ['blue'] },
        detail: { ratio: 2.9, needed: 4.5, color: '#000000', background: '#1f5a96' },
      },
    ]);
    expect(found(page('#ffffff'), 'contrast')).toEqual([]);
  });
  test('white on blue is readable, although the page is white', () => {
    const theme = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#ffffff' } };
    const text = textBlock('text', freely(30, 30, 60, 20, 0, 1));
    expect(
      found(input([shapeBlock('blue', freely(20, 20, 100, 40), '#1f5a96'), text], { theme }), 'contrast'),
    ).toEqual([]);
    // One end of the text leaves the blue block.
    const beside = shapeBlock('blue', freely(32, 20, 100, 40), '#1f5a96');
    expect(found(input([beside, text], { theme }), 'contrast')).toMatchObject([
      { others: [], detail: { ratio: 1, background: '#ffffff' } },
    ]);
  });
  test.each([
    // #767676 has 4.54:1 on white, #777777 has 4.47:1; #949494 has 3.03:1, #959595 has 2.99:1.
    ['a text', 'body', '#767676', '#777777'],
    ['a large text', 'title', '#949494', '#959595'],
  ] as const)('at the limit: %s', (_, role, enough, less) => {
    const page = (text: string) =>
      input([textBlock('text', inSlot('main'), 'Bilan', role)], {
        theme: { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text } },
      });
    expect(found(page(enough), 'contrast')).toEqual([]);
    expect(found(page(less), 'contrast')).toHaveLength(1);
  });
  test('of a long line, over its whole length', () => {
    const line = textBlock('text', freely(20, 20, 170, 20, 0, 1), LONG.slice(0, 85));
    const page = (x: number) => input([shapeBlock('band', freely(x, 15, 25, 30), '#000000'), line]);
    for (const x of [50, 75, 120])
      expect(found(page(x), 'contrast')).toMatchObject([{ others: ['band'], detail: { ratio: 1 } }]);
  });
  test('a line needs 3:1 once its colour is chosen', () => {
    const page = (color: string | null, shape: 'line' | 'frame' = 'line') =>
      input([shapeBlock('rule', freely(20, 20, 100, 4), color, shape)]);
    expect(found(page('#949494'), 'contrast')).toEqual([]);
    expect(found(page('#959595'), 'contrast')).toMatchObject([{ block: 'rule', detail: { needed: 3 } }]);
    expect(found(page('#959595', 'frame'), 'contrast')).toHaveLength(1);
    // A decoration of the theme.
    expect(found(page(null), 'contrast')).toEqual([]);
  });
  test('a text on a picture is to be looked at, unless something lies between them', () => {
    const [image, text] = [
      imageBlock('photo', freely(20, 20, 100, 60)),
      textBlock('text', freely(30, 30, 60, 20, 0, 2)),
    ];
    const images = new Map([['photo', { width: 4000, height: 3000 }]]);
    expect(found(input([image, text], { images }), 'contrast')).toEqual([
      { rule: 'contrast', level: 'warning', block: 'text', others: ['photo'], detail: { over: 'image' } },
    ]);
    const label = shapeBlock('label', freely(28, 28, 70, 30, 0, 1), '#ffffff');
    expect(found(input([image, label, text], { images }), 'contrast')).toEqual([]);
    expect(found(input([mapBlock('map', freely(20, 20, 100, 60)), text]), 'contrast')).toMatchObject([
      { detail: { over: 'map' } },
    ]);
  });
  test('inside a drawing, whatever its groups, its box and the turn of its block', () => {
    const label = (fill: string): SvgNode => ({
      tag: 'g',
      attributes: { transform: 'translate(20 20) rotate(90)', 'font-size': 4 },
      children: [
        { tag: 'circle', attributes: { cx: 0, cy: 0, r: 8, fill: '#1f5a96' }, children: [] },
        {
          tag: 'text',
          attributes: { x: 0, y: 1, 'text-anchor': 'middle', fill },
          children: [{ tag: 'tspan', attributes: {}, children: ['12'] }],
        },
      ],
    });
    const page = input([chartBlock('chart', freely(60, 60, 80, 60, 30))]);
    expect(found(drawnAs(page, 'chart', [label('#ffffff')]), 'contrast')).toEqual([]);
    expect(found(drawnAs(page, 'chart', [label('#24356b')]), 'contrast')).toMatchObject([
      { block: 'chart', others: [], detail: { background: '#1f5a96' } },
    ]);
  });
  test('a pictogram in a pale colour', () => {
    const theme = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, primary: '#ffe600' } };
    const icon = (tint: 'primary' | 'text'): Block => ({
      ...{ id: 'icon', type: 'pictogram', mode: 'auto', alt: null, icon: 'wrench', tint },
      placement: inSlot('side'),
    });
    expect(found(input([icon('primary')], { theme }), 'contrast')).toHaveLength(1);
    expect(found(input([icon('text')], { theme }), 'contrast')).toEqual([]);
  });
});

describe('text', () => {
  const written = (size: number, format: FormatId) => {
    const page = withFormat([textBlock('text', inSlot('main'))], format);
    return produce(page, ({ document }) => {
      const content = document.pages[0]?.blocks[0]?.content;
      if (content?.kind === 'text') for (const { style } of content.paragraphs) style.size = size;
    });
  };
  test.each([
    ['a4-portrait', 7, 6.9],
    ['slide', 9, 8.9],
  ] as const)('too small: %s', (format, enough, less) => {
    expect(found(written(enough, format), 'small-text')).toEqual([]);
    expect(found(written(less, format), 'small-text')).toMatchObject([
      { level: 'warning', block: 'text', detail: { size: less, least: enough } },
    ]);
  });
  test('only the sources and the notes may be as small as the engine makes them on a banner', () => {
    const page = (role: TextRole) =>
      produce(withFormat([textBlock('text', inSlot('main'), 'Bilan', role)], 'banner'), ({ document }) => {
        const content = document.pages[0]?.blocks[0]?.content;
        if (content?.kind === 'text') for (const { style } of content.paragraphs) style.size = 7.2;
      });
    expect([page('sources'), page('note')].flatMap(checkPage)).toEqual([]);
    expect(found(page('body'), 'small-text')).toMatchObject([{ detail: { size: 7.2, least: 9 } }]);
  });
  test('out of its frame', () => {
    // A single line. An automatic density would take a smaller text.
    const page = (height: number) =>
      composed(
        pageWith([textBlock('text', freely(20, 20, 60, height))], ({ template }) => {
          template.density = 'airy';
        }),
      );
    const { body } = page(5).layout.grid;
    const line = (body * 1.4 * 25.4) / 72;
    expect(found(page(line - 0.04), 'text-outside')).toEqual([]);
    expect(found(page(line - 0.06), 'text-outside')).toEqual([
      { rule: 'text-outside', level: 'blocking', block: 'text', others: [], detail: { by: 0.1 } },
    ]);
    // A word wider than its column.
    expect(
      found(input([textBlock('text', freely(20, 20, 9, 20), 'Réparations')]), 'text-outside'),
    ).toHaveLength(1);
  });
  test('a drawing out of its frame', () => {
    const page = input([chartBlock('chart', freely(20, 20, 80, 60))]);
    const bar = (x: number): SvgNode => ({
      tag: 'rect',
      attributes: { x, y: 1, width: 5, height: 5 },
      children: [],
    });
    expect(found(drawnAs(page, 'chart', [bar(75.04)]), 'text-outside')).toEqual([]);
    expect(found(drawnAs(page, 'chart', [bar(75.06)]), 'text-outside')).toMatchObject([
      { level: 'blocking' },
    ]);
    const line: SvgNode = { tag: 'line', attributes: { x1: 1, x2: -1, y1: 0, y2: 0 }, children: [] };
    expect(found(drawnAs(page, 'chart', [line]), 'text-outside')).toHaveLength(1);
  });
  test('near the edge of the paper, or beyond', () => {
    const page = (x: number, format: FormatId = 'a4-portrait') =>
      found(withFormat([textBlock('text', freely(x, 20, 60, 20))], format), 'safe-zone');
    expect(page(5)).toEqual([]);
    expect(page(4.9)).toMatchObject([{ level: 'warning', detail: { margin: 4.9, least: 5 } }]);
    expect(page(-1)).toMatchObject([{ level: 'blocking', detail: { margin: -1 } }]);
    // Nobody cuts a screen.
    expect(page(1, 'slide')).toEqual([]);
    expect(page(-1, 'slide')).toMatchObject([{ level: 'blocking' }]);
  });
});

describe('places', () => {
  const at = (id: string, x: number, y: number, rotation = 0, z = 1) =>
    chartBlock(id, freely(x, y, 40, 30, rotation, z));
  test('a free block over a text, not over the empty part of its frame', () => {
    const text = textBlock('text', inSlot('main'), 'Bilan');
    const { x = 0, y = 0 } = input([text]).layout.rects.text ?? {};
    expect(found(input([text, at('free', x + 5, y)]), 'overlap')).toEqual([
      { rule: 'overlap', level: 'warning', block: 'free', others: ['text'], detail: {} },
    ]);
    expect(found(input([text, at('free', x + 5, y + 20)]), 'overlap')).toEqual([]);
    // Under the text, it is only its background; a frame goes around it.
    const behind = textBlock('text', freely(30, 30, 40, 20, 0, 2));
    expect(found(input([behind, shapeBlock('back', freely(20, 20, 80, 40))]), 'overlap')).toEqual([]);
    const frame = shapeBlock('frame', freely(20, 20, 80, 40, 0, 3), null, 'frame');
    expect(found(input([behind, frame]), 'overlap')).toEqual([]);
  });
  test('a photograph that hides most of another one is only told', () => {
    const page = (x: number, rotation = 0) =>
      input([
        imageBlock('under', freely(20, 20, 40, 30)),
        imageBlock('over', freely(x, 20, 40, 30, rotation, 1)),
      ]);
    expect(checkPage(page(35))).toEqual([
      { rule: 'overlap', level: 'info', block: 'over', others: ['under'], detail: {} },
    ]);
    expect(checkPage(page(20, 90))).toHaveLength(1);
    expect(checkPage(page(45))).toEqual([]);
  });
  test('a photograph or a map cut by the edge of the paper, beyond the bleed', () => {
    const page = (block: Block, format: FormatId = 'a4-portrait') =>
      found(withFormat([block], format), 'safe-zone');
    // The bleed is 3 mm.
    expect(page(imageBlock('photo', freely(-3, -3, 216, 100)))).toEqual([]);
    expect(page(imageBlock('photo', freely(-4, 20, 60, 40)))).toEqual([
      { rule: 'safe-zone', level: 'warning', block: 'photo', others: [], detail: { margin: -4, least: -3 } },
    ]);
    expect(page(mapBlock('map', freely(180, 20, 60, 40)))).toHaveLength(1);
    expect(page(imageBlock('photo', freely(-4, 20, 60, 40)), 'slide')).toEqual([]);
  });
  test('two blocks of the grid', () => {
    const page = (shift: number) =>
      produce(input([chartBlock('a', inSlot('main')), chartBlock('b', inSlot('side'))]), ({ document }) => {
        const [a, b] = document.pages[0]?.blocks ?? [];
        if (a && b) b.rect.x = a.rect.x + a.rect.width - shift;
      });
    expect(found(page(0.01), 'overlap')).toEqual([]);
    expect(found(page(0.02), 'overlap')).toEqual([
      { rule: 'overlap', level: 'blocking', block: 'b', others: ['a'], detail: {} },
    ]);
  });
  test('free blocks closer than the gutter', () => {
    const { gutter } = input([at('a', 20, 20)]).layout.grid;
    const page = (gap: number, rotation = 0) => input([at('a', 20, 20), at('b', 60 + gap, 20, rotation, 2)]);
    expect(found(page(gutter), 'too-close')).toEqual([]);
    expect(found(page(gutter - 0.1), 'too-close')).toMatchObject([
      { block: 'b', others: ['a'], detail: { least: gutter } },
    ]);
    expect(found(page(0), 'too-close')).toHaveLength(1);
    // One on the other is a choice.
    expect(found(page(-10), 'too-close')).toEqual([]);
    // Turned by 45°, its box is wider than itself is near: only its real outline counts.
    const corner = input([at('a', 20, 20), chartBlock('b', freely(62, 52, 30, 30, 45, 2))]);
    expect(found(corner, 'too-close')).toEqual([]);
    // A caption is meant to be close to its picture; two texts are not.
    const caption = textBlock('caption', freely(20, 53, 40, 8, 0, 2));
    for (const above of [
      at('a', 20, 20),
      imageBlock('a', freely(20, 20, 40, 30)),
      mapBlock('a', freely(20, 20, 40, 30)),
    ])
      expect(found(input([above, caption]), 'too-close')).toEqual([]);
    expect(found(input([textBlock('a', freely(20, 49, 40, 8)), caption]), 'too-close')).toHaveLength(1);
    // A line under a title is meant to be there.
    const rule = shapeBlock('rule', freely(20, 51, 40, 1, 0, 2), null, 'line');
    expect(found(input([at('a', 20, 20), rule]), 'too-close')).toEqual([]);
  });
  test('more than one figure in the first place, unless the template is made for it', () => {
    const page = input([
      kpiBlock('a', inSlot('hero', 0)),
      kpiBlock('b', inSlot('hero', 1)),
      kpiBlock('c', inSlot('side')),
    ]);
    expect(found(page, 'two-heroes')).toMatchObject([{ block: 'b', others: ['a'] }]);
    const wants = [{ slot: 'hero', block: 'figure', question: null, count: 2, optional: false }] as const;
    expect(found({ ...page, template: { ...GRID_TEMPLATE, wants } }, 'two-heroes')).toEqual([]);
  });
  test('crowded, as the layout says', () => {
    const page = input([]);
    expect(found({ ...page, layout: { ...page.layout, crowded: true } }, 'crowded')).toEqual([
      { rule: 'crowded', level: 'warning', block: null, others: [], detail: { density: 'airy' } },
    ]);
  });
});

describe('colours', () => {
  const HUES = ['#d62728', '#e0a100', '#2ca02c', '#17becf', '#1f5a96', '#9467bd', '#e377c2'];
  const shapes = (colors: string[]) =>
    colors.map((color, i) => shapeBlock(`s${i}`, freely(10 + 20 * i, 20, 10, 10), color));
  test('more than six hues, greys and shades left out', () => {
    expect(
      found(input(shapes([...HUES.slice(0, 6), '#174a7c', '#888888', '#000000'])), 'too-many-colors'),
    ).toEqual([]);
    expect(found(input(shapes(HUES)), 'too-many-colors')).toEqual([
      {
        ...{ rule: 'too-many-colors', level: 'warning', block: null, detail: { count: 7, most: 6 } },
        others: ['s0', 's1', 's2', 's3', 's4', 's5', 's6'],
      },
    ]);
  });
  test('a colour out of the theme', () => {
    const { series, palettes } = DEFAULT_THEME;
    const known = [series[3], palettes.sequential[1], '#ffffff'].flatMap((color) => color ?? []);
    expect(found(input(shapes(known)), 'off-palette')).toEqual([]);
    expect(found(input(shapes(['#1f5a97'])), 'off-palette')).toMatchObject([
      { block: 's0', detail: { color: '#1f5a97' } },
    ]);
  });
  test('of a gradient too', () => {
    const gradient = (from: string): Block => ({
      ...shapeBlock('shape', inSlot('side')),
      paint: { kind: 'gradient', from, to: null, direction: 'down' },
    });
    expect(found(input([gradient('#1f5a96')]), 'off-palette')).toEqual([]);
    expect(found(input([gradient('#ff00ff')]), 'off-palette')).toHaveLength(1);
  });
});

describe('content', () => {
  const data = (change: Partial<DataResult>, other: Partial<DataResult> = {}) =>
    input([chartBlock('a', inSlot('main')), chartBlock('b', inSlot('side'))], {
      results: new Map([
        ['a', resultOf(other)],
        ['b', resultOf(change)],
      ]),
    });
  test('the resolution of what is shown of an image', () => {
    const page = (
      width: number,
      format: FormatId = 'a4-portrait',
      crop?: { x: number; y: number; width: number; height: number },
    ) =>
      found(
        withFormat([imageBlock('image', freely(20, 20, 100, 75), crop)], format, {
          images: new Map([['photo', { width, height: (width * 3) / 4 }]]),
        }),
        'low-resolution',
      );
    expect(page(600)).toMatchObject([{ block: 'image', detail: { density: 152, least: 200 } }]);
    expect(page(787)).toHaveLength(1);
    expect(page(788)).toEqual([]);
    expect(page(1000, 'a4-portrait', { x: 0, y: 0, width: 0.5, height: 0.5 })).toMatchObject([
      { detail: { density: 127 } },
    ]);
    // A screen format is made of its own pixels.
    expect([page(377, 'slide').length, page(378, 'slide').length]).toEqual([1, 0]);
  });
  test('what is protected or not final is only told', () => {
    const points = [
      masked('Z1'),
      { key: 'Z2', label: 'Zone 2', value: 4, previous: null, previousMasked: true as const },
    ];
    expect(
      checkPage(data({ points, total: null, totalMasked: true })).filter(({ rule }) => rule === 'masked'),
    ).toEqual([{ rule: 'masked', level: 'info', block: 'b', others: [], detail: { count: 3 } }]);
    // A crossed table whose cells are all protected has no column.
    expect(found(data({ series: [], seriesMasked: true }), 'masked')).toMatchObject([
      { detail: { count: 1 } },
    ]);
    expect(found(data({ series: [] }), 'masked')).toEqual([]);
    expect(found(data({ provisional: true }), 'provisional')).toMatchObject([{ level: 'info', block: 'b' }]);
    expect(rulesOf(data({}))).toEqual([]);
  });
  test('one indicator written in two ways', () => {
    expect(found(data({ indicator: 'repairs@2', decimals: 1 }), 'units')).toMatchObject([
      { block: 'b', others: ['a'], detail: { decimals: 1, otherDecimals: 0 } },
    ]);
    expect(found(data({ unit: 'h' }), 'units')).toHaveLength(1);
    expect(found(data({ indicator: 'delay@1', unit: 'h' }), 'units')).toEqual([]);
    expect(found(data({ typed: true, unit: 'h' }, { typed: true }), 'units')).toEqual([]);
  });
  test('an image without a text alternative', () => {
    const page = (alt: string | null) => input([{ ...imageBlock('image', inSlot('side')), alt }]);
    expect(found(page('Un atelier'), 'missing-alt')).toEqual([]);
    expect(found(page(null), 'missing-alt')).toMatchObject([{ block: 'image' }]);
    // Nothing is chosen yet; a shape is a decoration.
    const empty = { ...imageBlock('image', inSlot('side')), alt: null, asset: null };
    expect(found(input([empty, shapeBlock('shape', inSlot('side'))]), 'missing-alt')).toEqual([]);
  });
  test('a long table, on paper only', () => {
    const page = (count: number, format: FormatId = 'a4-portrait') => {
      const table: Block = {
        ...{ id: 'table', type: 'table', mode: 'auto', alt: 'Prix', title: null, placement: inSlot('main') },
        data: { from: 'table', table: 'prices', columns: [0] },
        decor: { bars: false, arrows: false, heat: false, sparkline: false },
      };
      const definition = pageIn(format, [table]);
      definition.tables.push({
        ...{ id: 'prices', name: 'Prix', source: 'Atelier', date: '2026-01-15' },
        columns: [{ name: 'Lot', kind: 'text' }],
        rows: Array.from({ length: count }, (_, i) => [`Lot ${i}`]),
      });
      return found(composed(definition), 'long-table');
    };
    expect(page(15)).toEqual([]);
    expect(page(16)).toMatchObject([{ block: 'table', detail: { rows: 16, most: 15 } }]);
    expect(page(16, 'story')).toEqual([]);
  });
  test('a chart that waits for its data is not judged', () => {
    const page = input([chartBlock('chart', inSlot('main'))]);
    const pale: SvgNode = {
      tag: 'text',
      attributes: { x: 5, y: 9, fill: '#dddddd', 'font-size': 1 },
      children: ['12'],
    };
    expect(rulesOf(drawnAs(page, 'chart', [pale]))).toEqual(['contrast', 'small-text']);
    expect(rulesOf(drawnAs({ ...page, results: new Map() }, 'chart', [pale]))).toEqual([]);
  });
});

test('the name of a type that is not drawn yet is not a text of the page', () => {
  const page = input([{ ...imageBlock('image', freely(20, 20, 10, 10)), asset: null }]);
  const name: SvgNode = { tag: 'text', attributes: { x: -5, y: 5, 'font-size': 1 }, children: ['Image'] };
  expect(checkPage(drawnAs(page, 'image', [name]))).toEqual([]);
});

test('what stops the export comes first, then the reading order', () => {
  const page = input(
    [
      imageBlock('photo', inSlot('side')),
      shapeBlock('b', freely(10, 200, 10, 10, 0, 2), '#ff00ff'),
      shapeBlock('a', freely(30, 200, 10, 10, 0, 1), '#ff00ff'),
      textBlock('text', freely(20, 20, 60, 2, 0, 3)),
    ],
    { images: new Map([['photo', { width: 10, height: 10 }]]) },
  );
  const told = checkPage(page).map(({ rule, block }) => `${rule} ${block}`);
  expect(told).toEqual(['text-outside text', 'low-resolution photo', 'off-palette a', 'off-palette b']);
  expect(checkPage(page)).toEqual(checkPage(page));
});

const small = { width: 600, height: 450 };
const photo = new Map([['photo', small]]);
// Charts that `main` can hold on this page.
const FULL = 21;
const LIMITED: Template = { ...GRID_TEMPLATE, maxBlocks: { airy: 1, standard: 1, dense: 3 } };
const free = (id: string, place: Placement) => chartBlock(id, place);
const FIXABLE: [string, CheckInput][] = [
  [
    'contrast',
    input([
      shapeBlock('blue', freely(20, 20, 100, 40), '#1f5a96'),
      textBlock('text', freely(30, 30, 60, 20, 0, 1)),
    ]),
  ],
  ['contrast', input([shapeBlock('rule', freely(20, 20, 100, 4), '#dde2e7', 'line')])],
  ['small-text', withFormat([free('chart', freely(20, 20, 60, 40))], 'slide')],
  ['text-outside', input([textBlock('text', freely(20, 20, 60, 10), LONG)])],
  [
    'text-outside',
    input([
      textBlock('text', inSlot('main', 0, { cols: 3, rows: 1 }), LONG),
      chartBlock('chart', inSlot('main', 1)),
    ]),
  ],
  ['overlap', input([textBlock('text', inSlot('main'), LONG), free('free', freely(20, 100, 60, 40))])],
  [
    'too-many-colors',
    input(
      ['#1f5a96', '#b4470f', '#1f7a45', '#7a4fa3', '#8a6a00', '#a83268', '#1b7a85'].map((color, i) =>
        shapeBlock(`s${i}`, freely(10 + 20 * i, 20, 10, 10), color),
      ),
    ),
  ],
  [
    'crowded',
    input([chartBlock('a', inSlot('main')), chartBlock('b', inSlot('side'))], { template: LIMITED }),
  ],
  ['low-resolution', input([imageBlock('image', freely(20, 20, 100, 75))], { images: photo })],
  [
    'low-resolution',
    input([imageBlock('image', inSlot('main', 0, { cols: 8, rows: 6 }))], { images: photo }),
  ],
  ['off-palette', input([shapeBlock('shape', freely(20, 20, 30, 30), '#1f5a99')])],
  [
    'off-palette',
    input([
      {
        ...shapeBlock('shape', freely(20, 20, 30, 30)),
        paint: { kind: 'gradient', from: '#1f5a99', to: '#ff00ff', direction: 'down' },
      },
    ]),
  ],
  ['too-close', input([free('a', freely(20, 20, 50, 40)), free('b', freely(72, 20, 50, 40, 0, 1))])],
  // The closest place would cover the first one.
  ['too-close', input([kpiBlock('a', freely(20, 20, 60, 40)), kpiBlock('b', freely(84, 20, 60, 40, 0, 1))])],
  ['safe-zone', input([textBlock('text', freely(1, 20, 60, 20))])],
  ['safe-zone', input([imageBlock('image', freely(-20, 20, 60, 40))])],
  ['safe-zone', input([textBlock('text', freely(180, 290, 60, 20, 20), LONG)])],
  ['two-heroes', input([kpiBlock('a', inSlot('hero')), kpiBlock('b', inSlot('hero', 1))])],
];
test.each(FIXABLE)('the proposed fix of %s removes it', (rule, page) => {
  const [finding] = checkPage(page);
  expect(finding?.rule).toBe(rule);
  const fix = fixOf(finding as Finding, page);
  expect(fix).not.toBeNull();
  const after = checkPage(
    recompose(
      page,
      produce(page.definition, (draft) => fix?.(draft)),
    ),
  );
  expect(after).toEqual([]);
});

test.each(FIXABLE)('on the second page, %s is found and fixed there only', (_, alone) => {
  const { definition, document } = alone;
  const first = { id: 'page-0', blocks: [kpiBlock('c', inSlot('hero')), kpiBlock('d', inSlot('hero', 1))] };
  const page = {
    ...{ ...alone, page: 1 },
    definition: { ...definition, pages: [first, ...definition.pages] },
    document: { ...document, pages: [...input(first.blocks).document.pages, ...document.pages] },
  };
  expect(checkPage(page)).toEqual(checkPage(alone));
  const [finding] = checkPage(alone);
  const fixed = (one: CheckInput) =>
    produce(one.definition, (draft) => fixOf(finding as Finding, one)?.(draft)).pages;
  expect(fixed(page)).toEqual([first, ...fixed(alone)]);
});

test('no fix is proposed when it would not help, or would cost something else', () => {
  const fixes = (page: CheckInput) =>
    checkPage(page).map((finding) => [finding.rule, fixOf(finding, page) !== null]);
  // The photograph stays under the text.
  const over = [imageBlock('photo', freely(20, 20, 40, 30)), textBlock('text', freely(25, 25, 30, 20, 0, 1))];
  expect(fixes(input(over, { images: photo }))).toEqual([['contrast', false]]);
  // Too small for a single cell.
  const tiny = new Map([['photo', { width: 20, height: 15 }]]);
  expect(fixes(input([imageBlock('image', inSlot('main'))], { images: tiny }))).toEqual([
    ['low-resolution', false],
  ]);
  // No room left in the slot; a word that no height makes narrower.
  const banner = textBlock('text', inSlot('footer'), `${LONG} ${LONG} ${LONG} ${LONG}`);
  expect(fixes(input([banner]))).toEqual([['text-outside', false]]);
  const word = textBlock('text', freely(20, 20, 9, 20), 'Réparations');
  expect(fixes(input([word]))).toEqual([['text-outside', false]]);
  // Already the densest; and nothing to do about what is only told.
  const none: Template = { ...GRID_TEMPLATE, maxBlocks: { airy: 0, standard: 0, dense: 0 } };
  const results = new Map([['a', resultOf({ provisional: true })]]);
  expect(fixes(input([chartBlock('a', inSlot('main'))], { template: none, results }))).toEqual([
    ['crowded', false],
    ['provisional', false],
  ]);
});

test('no fix is proposed when it would damage the rest of the page', () => {
  const fixed = (rule: RuleId, page: CheckInput) => {
    const [finding] = found(page, rule);
    expect(finding).toBeDefined();
    return fixOf(finding as Finding, page) !== null;
  };
  const slide = (x: number, ...others: Block[]) =>
    withFormat([free('chart', freely(x, 20, 60, 40)), ...others], 'slide');
  expect(fixed('small-text', slide(20))).toBe(true);
  // Larger, the chart would cover the photograph, or leave the page.
  expect(fixed('small-text', slide(20, imageBlock('photo', freely(84, 20, 60, 40, 0, 1))))).toBe(false);
  expect(fixed('small-text', slide(444))).toBe(false);
  // On a banner, a chart never writes larger than this, whatever its size.
  expect(fixed('small-text', withFormat([free('chart', freely(20, 20, 60, 30))], 'banner'))).toBe(false);
  // In the margin, the chart would be too close to the next one.
  const edge = free('edge', freely(1, 20, 60, 40, 0, 1));
  expect(fixed('safe-zone', input([edge]))).toBe(true);
  expect(fixed('safe-zone', input([edge, free('next', freely(78, 20, 60, 40))]))).toBe(false);
  // What was only told would become a warning: further to the right, the photograph also hides the words.
  const images = (...turned: Block[]) =>
    input([
      ...turned,
      imageBlock('left', freely(15, 60, 60, 100, 0, 1)),
      imageBlock('under', freely(95, 85, 30, 30, 0, 2)),
      imageBlock('over', freely(79, 85, 60, 40, 0, 3)),
    ]);
  expect(fixed('too-close', images())).toBe(true);
  expect(fixed('too-close', images(textBlock('text', freely(100, 104, 50, 8, 180))))).toBe(false);
  // The slot is full: the figure would disappear.
  const full = Array.from({ length: FULL }, (_, i) => chartBlock(`c${i}`, inSlot('main', i)));
  const heroes = [kpiBlock('a', inSlot('hero')), kpiBlock('b', inSlot('hero', 1))];
  expect(fixed('two-heroes', input(heroes))).toBe(true);
  expect(fixed('two-heroes', input([...heroes, ...full]))).toBe(false);
  // A coloured panel would lose its place and its size.
  const panel = shapeBlock('panel', freely(20, 100, 100, 100), '#1f5a96');
  expect(fixed('overlap', input([textBlock('text', inSlot('main'), LONG), panel]))).toBe(false);
});

test('a large page is checked fast enough for an idle moment', () => {
  const blocks = Array.from({ length: 200 }, (_, i) =>
    i % 2 === 0
      ? textBlock(`b${i}`, freely(10 + (i % 10) * 19, 10 + Math.floor(i / 10) * 14, 17, 12, 0, i))
      : chartBlock(`b${i}`, freely(10 + (i % 10) * 19, 10 + Math.floor(i / 10) * 14, 17, 12, 0, i)),
  );
  const page = input(blocks);
  checkPage(page);
  // The best of five, with room: this code is instrumented here, beside a hundred other files. It catches a check
  // that grows out of hand; the 50 ms of an idle moment are for the browser to measure.
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now();
    checkPage(page);
    return performance.now() - start;
  });
  expect(Math.min(...times)).toBeLessThan(200);
  expect(pageOf(page.definition).blocks).toHaveLength(200);
});
