import {
  type ComputedBlock,
  type ComputedDocument,
  computedDocumentSchema,
  DEFAULT_THEME,
} from '@mapstudio/core';
import { createRoot } from 'react-dom/client';
import { PageView } from '../../src/page/PageView.tsx';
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
const blocks: ComputedBlock[] = [
  { id: 'drawing', rect: rect(10, 10, 40, 40), rotation: 0, alt: 'Visites : 240', content: drawing(40, 40) },
  { id: 'ornament', rect: rect(60, 10, 40, 40), rotation: 0, alt: null, content: drawing(40, 40) },
  { id: 'turned', rect: rect(10, 60, 40, 20), rotation: 90, alt: 'Bande', content: shape('rectangle') },
  { id: 'flat', rect: rect(60, 60, 40, 10), rotation: 0, alt: null, content: shape('line') },
  { id: 'upright', rect: rect(110, 60, 10, 40), rotation: 0, alt: null, content: shape('line') },
  {
    id: 'map',
    rect: rect(10, 110, 60, 40),
    rotation: 0,
    alt: 'Carte des zones',
    content: { kind: 'map', files: { pdf: null, svg: null }, background: '#dfeaf6' },
  },
];
const page: ComputedDocument = computedDocumentSchema.parse({
  version: 1,
  title: 'Page',
  language: 'fr',
  bleed: 3,
  theme: DEFAULT_THEME,
  pages: [{ format: 'a4-portrait', blocks }],
  files: [],
  metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 },
});

const root = document.getElementById('root');
const [first] = page.pages;
if (!root || !first) throw new Error('No #root element');
const edges = new URLSearchParams(location.search).get('edges') === 'bleed' ? 'bleed' : 'trim';
createRoot(root).render(
  <main>
    <PageView page={first} document={page} edges={edges} />
  </main>,
);
