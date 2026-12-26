import { type Block, type ComputedBlock, DEFAULT_THEME, SKINS, type SvgNode, themeOf } from '@mapstudio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { definitionOf } from '../editor/testing.ts';
import { type Composition, compose } from './compose.ts';
import { imageFor } from './pixels.ts';
import { fakeMeasurer } from './testing.ts';

vi.mock('./pixels.ts', async (original) => ({
  ...(await original<typeof import('./pixels.ts')>()),
  imageFor: vi.fn(async (_asset, _frame, crop) => ({
    ...{ width: 10, height: 10, type: 'image/png', base64: btoa(`${crop.width}`), density: 300 },
  })),
}));
afterEach(() => vi.clearAllMocks());

const free = (x = 10) => ({
  placement: {
    mode: 'free' as const,
    slot: null,
    density: null,
    rect: { x, y: 10, width: 60, height: 40 },
    rotation: 0,
    z: 1,
  },
});
const base = (id: string) => ({ id, mode: 'auto' as const, alt: null, group: null, ...free() });
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };
const image = (id: string, asset: string | null, more: object = {}): Block =>
  ({ ...base(id), mode: 'locked', type: 'image', asset, crop: WHOLE, tone: 'original', ...more }) as Block;
const pictogram = (icon: string, tint: string): Block =>
  ({ ...base('icon'), type: 'pictogram', icon, tint }) as Block;
const shape = (kind: string, paint: object): Block =>
  ({ ...base('shape'), type: 'shape', shape: kind, paint }) as Block;
const qr = (url: string, more: object = {}): Block => ({ ...base('qr'), type: 'qr', url, ...more }) as Block;

/** The page, asked for again as the editor does, until nothing comes any more. */
async function pageOf(
  blocks: Block[],
  read?: (id: string) => Promise<Blob | SvgNode>,
  theme = DEFAULT_THEME,
) {
  const auth = {};
  const state = { asked: true, tries: 0, reads: 0 };
  // The same one for the life of a screen.
  const ask = () => {
    state.asked = true;
  };
  const show = async (blocks: Block[]): Promise<Composition> => {
    let page: Composition | null = null;
    for (let turn = 0; state.asked && turn < 20; turn++) {
      state.asked = false;
      page = await compose(
        {
          ...{ definition: definitionOf(...blocks), theme, results: new Map(), timeZone: 'Europe/Paris' },
          metadata: { author: 'Amber', date: '2026-01-15T09:00:00.000Z', revision: 1 },
          objects: {
            key: auth,
            tries: state.tries,
            again: ask,
            read: (id) => {
              state.reads++;
              return read ? read(id) : Promise.reject(new Error('none'));
            },
          },
        },
        fakeMeasurer().measurer,
        page,
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return page as Composition;
  };
  const page = await show(blocks);
  const again = (next = blocks, tries = state.tries) => {
    Object.assign(state, { asked: true, tries });
    return show(next);
  };
  return { page, state, again };
}
const contentIn = ({ document: { pages } }: Composition, at = 0) =>
  pages.flatMap(({ blocks }) => blocks)[at]?.content as ComputedBlock['content'];
const drawingIn = (page: Composition, at = 0): SvgNode => {
  const content = contentIn(page, at);
  if (content.kind !== 'drawing') throw new Error(content.kind);
  return content.drawing;
};
const all = (node: SvgNode): SvgNode[] => [
  node,
  ...node.children.flatMap((child) => (typeof child === 'string' ? [] : all(child))),
];
const colorsIn = (node: SvgNode) =>
  new Set(
    all(node).flatMap(({ attributes: { fill, stroke } }) => [fill, stroke].filter((c) => c && c !== 'none')),
  );
const said = ({ problems }: Composition) => problems.map(({ kind, detail }) => [kind, detail]);

describe('an image of the page', () => {
  it('is a file of the document, with no more than its own pixels', async () => {
    const { page, state } = await pageOf(
      [image('a', 'x', { alt: 'Un atelier' })],
      async () => new Blob(['x']),
    );
    const { files } = page.document;
    expect(contentIn(page)).toEqual({ kind: 'image', file: files[0]?.id });
    expect(files).toMatchObject([{ type: 'image/png' }]);
    expect(said(page)).toEqual([]);
    expect(state.reads).toBe(1);
  });
  it('is read once, and drawn again only when its frame, its crop or its tint changes', async () => {
    const read = async () => new Blob(['x']);
    const { state, again } = await pageOf([image('a', 'x')], read);
    await again([image('a', 'x', { alt: 'Autre' })]);
    expect(imageFor).toHaveBeenCalledTimes(1);
    await again([image('a', 'x', { crop: { x: 0, y: 0, width: 0.5, height: 1 } })]);
    await again([image('a', 'x', { tone: 'monochrome' })]);
    expect(imageFor).toHaveBeenCalledTimes(3);
    expect(vi.mocked(imageFor).mock.calls.map((call) => call[3])).toEqual([
      null,
      null,
      DEFAULT_THEME.colors.primary,
    ]);
    expect(state.reads).toBe(1);
  });
  it('is described, unless the author says that it is decorative', async () => {
    const read = async () => new Blob(['x']);
    expect(said((await pageOf([image('a', 'x')], read)).page)).toEqual([['missing-alt', '']]);
    expect(said((await pageOf([image('a', 'x', { mode: 'auto' })], read)).page)).toEqual([]);
  });
  it('says why it is not there, and another try may bring it', async () => {
    const answers = [Promise.reject(Object.assign(new Error(), { code: 'offline' })), new Blob(['x'])];
    const { page, state, again } = await pageOf(
      [image('a', 'x', { alt: 'b' })],
      async () => answers.shift() as Blob,
    );
    expect(page.problems).toEqual([
      { block: 'a', kind: 'error', detail: 'l’image n’a pas pu être chargée.' },
    ]);
    // Composing the page again is not another try.
    await again();
    expect(state.reads).toBe(1);
    expect(said(await again(undefined, 1))).toEqual([]);
    const gone = await pageOf([image('a', 'x', { alt: 'b' })], () =>
      Promise.reject(Object.assign(new Error(), { code: 'not-found' })),
    );
    expect(gone.page.problems).toMatchObject([{ kind: 'error', isLasting: true }]);
    expect((await pageOf([image('a', null)])).page.problems).toMatchObject([
      { kind: 'error', detail: expect.stringContaining('aucune image'), isLasting: true },
    ]);
  });
  it('says that it has too few pixels', async () => {
    vi.mocked(imageFor).mockResolvedValueOnce({
      ...{ width: 600, height: 400, type: 'image/jpeg', base64: 'AAAA', density: 101.6 },
    });
    const { page } = await pageOf([image('a', 'x', { alt: 'b' })], async () => new Blob(['x']));
    expect(said(page)).toEqual([['annotation', expect.stringContaining('101 points par pouce')]]);
  });
  it('of more than twenty, the last ones say that they are too many', async () => {
    const many = Array.from({ length: 22 }, (_, i) => image(`i${i}`, `asset-${i}`, { alt: 'b' }));
    const { page, state } = await pageOf(many, async () => new Blob(['x']));
    expect(page.document.files).toHaveLength(20);
    expect(page.problems).toHaveLength(2);
    expect(state.reads).toBe(20);
  });
  it('a drawing stays a drawing: cut by its box, in one tint', async () => {
    const logo: SvgNode = {
      tag: 'svg',
      attributes: { viewBox: '10 0 100 50' },
      children: [
        { tag: 'rect', attributes: { x: 10, y: 0, width: 100, height: 50, fill: '#c81e1e' }, children: [] },
      ],
    };
    const crop = { x: 0.5, y: 0, width: 0.5, height: 1 };
    const { page } = await pageOf(
      [image('a', 'x', { alt: 'b', crop, tone: 'monochrome' })],
      async () => logo,
    );
    expect(drawingIn(page).attributes.viewBox).toBe('60 0 50 50');
    expect([...colorsIn(drawingIn(page))]).not.toContain('#c81e1e');
    expect(page.document.files).toEqual([]);
    expect(contentIn(page)).toMatchObject({ drawingRect: { x: 10, y: 0, width: 40, height: 40 } });
    // Another skin, another tint.
    const colors = { ...DEFAULT_THEME.colors, primary: '#b4470f' };
    const other = await pageOf([image('a', 'x', { alt: 'b', crop, tone: 'monochrome' })], async () => logo, {
      ...DEFAULT_THEME,
      colors,
    });
    expect([...colorsIn(drawingIn(other.page))]).not.toEqual([...colorsIn(drawingIn(page))]);
  });
});
describe('a cropped drawing', () => {
  const node = (
    tag: SvgNode['tag'],
    attributes: SvgNode['attributes'],
    children: SvgNode[] = [],
  ): SvgNode => ({ tag, attributes, children });
  const left = { x: 0, y: 0, width: 0.5, height: 1 };
  const cropped = async (crop: object, ...children: SvgNode[]) => {
    const { page } = await pageOf([image('a', 'x', { alt: 'b', crop })], async () =>
      node('svg', { viewBox: '0 0 100 100' }, children),
    );
    return { drawing: drawingIn(page), said: said(page) };
  };
  it('leaves nothing of what is outside, however it is placed', async () => {
    const secret = [
      node('path', { d: 'M60 10L90 90L70 77z', fill: '#112233' }),
      node('circle', { cx: 80, cy: 20, r: 10 }),
      node('g', { transform: 'translate(60 0)' }, [node('rect', { x: 0, y: 0, width: 9, height: 9 })]),
      node('path', { d: 'M70 10c5 5 5 10 0 20', stroke: '#112233', 'stroke-width': 2 }),
    ];
    const kept = node('rect', { x: 5, y: 5, width: 20, height: 20, fill: '#445566' });
    const { drawing, said } = await cropped(left, kept, ...secret);
    expect(drawing.children).toEqual([kept]);
    expect(said).toEqual([]);
    // Never seen, even before a crop.
    const far = node('rect', { x: 200, y: 0, width: 10, height: 10 });
    expect((await cropped(WHOLE, kept, far)).drawing.children).toEqual([kept]);
  });
  it('cuts the rectangles at its edge', async () => {
    const { drawing, said } = await cropped(
      left,
      node('rect', { x: 0, y: 0, width: 100, height: 100, fill: '#112233' }),
      node('g', { transform: 'scale(2)' }, [node('rect', { x: 10, y: 0, width: 40, height: 10 })]),
    );
    expect(all(drawing).flatMap(({ tag, attributes }) => (tag === 'rect' ? [attributes] : []))).toEqual([
      { x: 0, y: 0, width: 50, height: 100, fill: '#112233' },
      { x: 10, y: 0, width: 15, height: 10 },
    ]);
    expect(said).toEqual([]);
  });
  it('keeps the border of a rectangle that it cuts out of sight', async () => {
    const { drawing } = await cropped(
      left,
      node('rect', { x: 0, y: 0, width: 100, height: 100, stroke: '#112233', 'stroke-width': 4 }),
    );
    const { width = 0 } = drawing.children[0] as unknown as { width?: number } & SvgNode;
    const cut = (drawing.children[0] as SvgNode).attributes.width ?? width;
    expect(cut).toBeGreaterThanOrEqual(52);
    expect(cut).toBeLessThan(60);
  });
  it('says that a shape goes beyond, which it cannot cut', async () => {
    const over = node('circle', { cx: 50, cy: 50, r: 20 });
    const { drawing, said } = await cropped(left, over);
    expect(drawing.children).toEqual([over]);
    expect(said).toEqual([['annotation', expect.stringContaining('reste dans le fichier')]]);
    // Nothing was cut by anyone.
    expect((await cropped(WHOLE, node('circle', { cx: 100, cy: 50, r: 20 }))).said).toEqual([]);
  });
});
describe('a pictogram', () => {
  it('is in the tint of the skin, which it follows', async () => {
    for (const theme of [
      DEFAULT_THEME,
      ...SKINS.map(({ id, version }) => themeOf(`${id}@${version}`, SKINS)),
    ]) {
      if (!theme) throw new Error('no skin');
      const { page } = await pageOf([pictogram('house', 'accent')], undefined, theme);
      expect([...colorsIn(drawingIn(page))]).toEqual([theme.colors.accent]);
      expect(said(page)).toEqual([]);
    }
  });
  it('that is gone says so', async () => {
    const { page } = await pageOf([pictogram('never', 'text')]);
    expect(page.problems).toMatchObject([{ kind: 'error', isLasting: true }]);
  });
});
describe('a shape', () => {
  const solid = { kind: 'solid', color: null };
  const gradient = { kind: 'gradient', from: '#112233', to: '#ddeeff', direction: 'down' };
  it('a plain rectangle stays an area of one colour', async () => {
    expect(contentIn((await pageOf([shape('rectangle', solid)])).page)).toMatchObject({ kind: 'shape' });
  });
  it('a gradient goes from one colour to the other, without any picture', async () => {
    const { page } = await pageOf([shape('rectangle', gradient)]);
    const fills = [...colorsIn(drawingIn(page))];
    expect([fills[0], fills.at(-1)]).toEqual(['#112233', '#ddeeff']);
    expect(said(page)).toEqual([]);
  });
  it('a frame leaves its middle empty, whatever its paint', async () => {
    for (const paint of [solid, gradient]) {
      const { page } = await pageOf([shape('frame', paint)]);
      const rects = all(drawingIn(page)).filter(({ tag }) => tag === 'rect');
      const covers = (px: number, py: number) =>
        rects.some(({ attributes: { x = 0, y = 0, width = 0, height = 0 } }) => {
          return px >= x && px <= x + Number(width) && py >= y && py <= y + Number(height);
        });
      expect(covers(30, 20)).toBe(false);
      for (const [x, y] of [
        [0.3, 20],
        [59.7, 20],
        [30, 0.3],
        [30, 39.7],
      ] as const)
        expect(covers(x, y)).toBe(true);
    }
  });
  it('an arrow has a head, and stays in its frame', async () => {
    const { page } = await pageOf([shape('arrow', { kind: 'solid', color: '#1f5a96' })]);
    expect([...colorsIn(drawingIn(page))]).toEqual(['#1f5a96']);
    expect(all(drawingIn(page)).filter(({ tag }) => tag === 'path')).toHaveLength(1);
  });
});
describe('a QR code', () => {
  it('says its address below, and to who cannot see it', async () => {
    const url = 'https://atelier.example/bilan';
    const { page } = await pageOf([qr(url)]);
    const content = contentIn(page);
    expect(content.kind === 'drawing' && content.caption[0]?.lines[0]?.runs[0]?.text).toBe(url);
    expect(page.document.pages[0]?.blocks[0]?.alt).toBe(`QR code vers ${url}`);
    const hidden = contentIn((await pageOf([qr(url, { mode: 'locked' })])).page);
    expect(hidden).toMatchObject({ caption: [] });
  });
  it('is dark on light, whatever the skin', async () => {
    const dark = {
      ...DEFAULT_THEME,
      colors: { ...DEFAULT_THEME.colors, background: '#101010', text: '#ffffff' },
    };
    const { page } = await pageOf([qr('https://atelier.example', { mode: 'locked' })], undefined, dark);
    expect([...colorsIn(drawingIn(page))]).toEqual(['#ffffff', '#000000']);
  });
  it('says that its squares are too small to be read', async () => {
    const small = { ...qr(`https://atelier.example/${'a'.repeat(300)}`) };
    const { page } = await pageOf([small]);
    expect(said(page)).toEqual([['annotation', expect.stringContaining('trop petit')]]);
  });
});
