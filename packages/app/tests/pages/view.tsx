import {
  type ComputedBlock,
  type ComputedDocument,
  computedDocumentSchema,
  convert,
  DEFAULT_THEME,
  inputOf,
  prepareCharts,
  renderChart,
  renderKpi,
  type SvgAttributes,
  type SvgNode,
} from '@mapstudio/core';
import { createRoot } from 'react-dom/client';
import { contextOf, resultOf } from '../../../core/src/charts/testing/index.ts';
import { PageView } from '../../src/page/PageView.tsx';
import { createMeasureText, loadFonts } from '../../src/text/measure.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const drawing = (width: number, height: number): ComputedBlock['content'] => ({
  kind: 'drawing',
  caption: [],
  drawingRect: rect(5, 2, width - 5, height - 2),
  drawing: {
    tag: 'svg',
    attributes: { viewBox: '0 0 10 10' },
    children: [
      {
        tag: 'g',
        attributes: { 'stroke-width': 2, stroke: '#1f5a96' },
        children: [{ tag: 'path', attributes: { d: 'M1 1L9 9' }, children: [] }],
      },
      { tag: 'text', attributes: { x: 5, y: 5, 'text-anchor': 'end' }, children: ['240'] },
    ],
  },
});
const shape = (kind: 'rectangle' | 'line'): ComputedBlock['content'] => ({
  kind: 'shape',
  shape: kind,
  fill: '#b4470f',
});
// Not the black of a browser: a drawing that lost its colour would look right.
const theme = { ...DEFAULT_THEME, colors: { ...DEFAULT_THEME.colors, text: '#24356b' } };
export type Label = { text: string; size: number; weight: number; fill: string; width: number };
// Not an `await` of the module: with one, the build of the tests cuts the SDK of the maps in hundreds of files.
const start = async () => {
  await loadFonts();
  const measureText = createMeasureText();
  const context = { ...contextOf(80, 50), theme, measureText };
  await prepareCharts(['bar']);
  // As core really draws them: the font, the size and the colour of the labels are on the root.
  const made = {
    bar: renderChart('bar', inputOf(resultOf()), context),
    figure: renderKpi('Réparations terminées', resultOf(), context),
  };
  // Each label with the attributes it has or inherits, and its width in millimetres.
  const labelsOf = ({ tag, attributes, children }: SvgNode, inherited: SvgAttributes = {}): Label[] => {
    const own = { ...inherited, ...attributes };
    if (tag !== 'text')
      return children.flatMap((child) => (typeof child === 'string' ? [] : labelsOf(child, own)));
    const [text, size, weight] = [children.join(''), own['font-size'] ?? 0, own['font-weight'] ?? 400];
    const font = { family: DEFAULT_THEME.fonts.body, size: convert(size, 'mm', 'pt'), weight };
    return [{ text, size, weight, fill: own.fill ?? '', width: measureText(text, font) }];
  };
  Object.assign(window, { labels: { bar: labelsOf(made.bar), figure: labelsOf(made.figure) } });
  const coreBlock = (id: keyof typeof made, x: number): ComputedBlock => ({
    id,
    rect: rect(x, 160, 80, 50),
    rotation: 0,
    alt: id,
    content: { kind: 'drawing', caption: [], drawingRect: rect(0, 0, 80, 50), drawing: made[id] },
  });
  const blocks: ComputedBlock[] = [
    coreBlock('bar', 10),
    coreBlock('figure', 110),
    {
      id: 'drawing',
      rect: rect(10, 10, 40, 40),
      rotation: 0,
      alt: 'Visites : 240',
      content: drawing(40, 40),
    },
    { id: 'ornament', rect: rect(60, 10, 40, 40), rotation: 0, alt: null, content: drawing(40, 40) },
    { id: 'turned', rect: rect(10, 60, 40, 20), rotation: 90, alt: 'Bande', content: shape('rectangle') },
    { id: 'flat', rect: rect(60, 60, 40, 10), rotation: 0, alt: null, content: shape('line') },
    { id: 'upright', rect: rect(110, 60, 10, 40), rotation: 0, alt: null, content: shape('line') },
    {
      id: 'wide',
      rect: rect(120, 110, 20, 10),
      rotation: 0,
      alt: null,
      content: {
        kind: 'text',
        paragraphs: [
          {
            tag: 'p',
            style: { family: 'Source Sans 3', size: 12, lineHeight: 1.4, weight: 400, color: '#1b232b' },
            y: 0,
            height: 6,
            lines: [
              {
                runs: [{ text: 'Mot-plus-large-que-sa-colonne' }],
                x: 0,
                width: 55,
                baseline: 4,
                wordSpacing: 0,
              },
            ],
            key: 'wide',
          },
        ],
      },
    },
    {
      id: 'map',
      rect: rect(10, 110, 60, 40),
      rotation: 0,
      alt: 'Carte des zones',
      content: { kind: 'map', files: { pdf: null, svg: null }, background: '#dfeaf6' },
    },
  ];
  const page: ComputedDocument = computedDocumentSchema.parse({
    version: 2,
    title: 'Page',
    language: 'fr',
    bleed: 3,
    theme,
    pages: [{ title: 'Page 1', format: 'a4-portrait', blocks }],
    files: [],
    metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1, sources: [], dataDate: null },
  });

  const root = document.getElementById('root');
  const [first] = page.pages;
  if (!root || !first) throw new Error('No #root element');
  const edges = new URLSearchParams(location.search).get('edges') === 'bleed' ? 'bleed' : 'trim';
  createRoot(root).render(
    // Nothing of the page around may reach a drawing.
    <main style={{ font: 'italic 700 30px monospace', letterSpacing: 3, wordSpacing: 5, color: '#ff0000' }}>
      <PageView page={first} document={page} edges={edges} />
    </main>,
  );
};
start();
