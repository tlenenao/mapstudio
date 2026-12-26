import {
  type ChartKind,
  type ComputedBlock,
  type ComputedDocument,
  computedDocumentSchema,
  type DataResult,
  DEFAULT_THEME,
  describeChart,
  describeKpi,
  FORMATS,
  folioBlock,
  inputOf,
  type PageTheme,
  type Paragraph,
  prepareCharts,
  renderChart,
  renderKpi,
  SUMMARY_HEADING,
  summaryText,
} from '@mapstudio/core';
import { byMonth, resultOf, ZONES } from '../../../core/src/charts/testing/index.ts';
import '../../src/fonts.css';
import { createMeasurer, type Measurer, type TextInput } from '../../src/text/freeze.ts';
import { variedPages } from './varied.ts';

// Reference documents of the `pdf` job, all invented: lines frozen by a browser, as in the editor, but laid out here,
// so that they stay the same when the layout changes.

const par = (
  kind: Paragraph['kind'],
  align: Paragraph['align'],
  ...runs: (string | Paragraph['runs'][number])[]
): Paragraph => ({ kind, align, runs: runs.map((run) => (typeof run === 'string' ? { text: run } : run)) });
const TEXT = [
  par('heading', 'left', 'Où l’été a mûri : cœur, naïf, Œuvre'),
  par(
    'body',
    'justify',
    'Les réparations de l’atelier ont progressé de 12,5 % en un an, soit 1 234 567 interventions supplémentaires ; cette augmentation exceptionnelle s’explique principalement par l’élargissement des horaires, la réorganisation administrative et l’accompagnement personnalisé des bénéficiaires. Est-ce anticonstitutionnellement durable ? « Oui », répond l’équipe : 45 000 € d’économies !',
  ),
  par(
    'body',
    'justify',
    ...[
      'Du ',
      { text: 'gras justifié', bold: true },
      ' et de l’',
      { text: 'italique', italic: true },
      ', des m',
    ],
    ...[{ text: '2', position: 'super' as const }, ' et du CO', { text: '2', position: 'sub' as const }],
    ' dans une phrase assez longue pour tenir sur plusieurs lignes, afin de vérifier les espaces élargis entre des passages de styles différents.',
  ),
  par(
    'bullet',
    'left',
    'Premier point de la liste, assez long pour passer à la ligne et montrer le retrait de la seconde ligne sous la première, quelle que soit la largeur.',
  ),
  par(
    'bullet',
    'justify',
    'Deuxième point, justifié lui aussi, assez long pour passer à la ligne et montrer le retrait de la seconde ligne sous la première : 98,7 %.',
  ),
  par('body', 'right', 'Aligné à droite : 12 345,6 km²'),
  par('body', 'center', 'Centré, Ł ő ž … € − × ½'),
];
const MONTHS = byMonth([3, 5, 4, 8, 9, 7, 11, 12, 10, 14, 13, 16], {
  ...{ period: { from: '2020-01-01', to: '2020-12-31' }, total: 112 },
});
// One of the zones is protected: it shares its number with its neighbour.
const PROTECTED = resultOf({
  points: [
    { key: 'Z02', label: 'Cobalt et Émeraude ensemble', members: ['Z02', 'Z03'], value: 45 + 37 },
    ...ZONES.filter(({ key }) => !['Z02', 'Z03'].includes(key)),
  ],
});
const REPAIRS = resultOf({ total: 1_234_567 });

type Rect = ComputedBlock['rect'];
const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const shape = (
  id: string,
  rect: Rect,
  shape: 'line' | 'rectangle',
  fill: string,
  rotation = 0,
): ComputedBlock => ({ id, rect, rotation, alt: null, content: { kind: 'shape', shape, fill } });
// The job gives a file to each map: scripts/pdf-checks/overlay.mjs.
const map = (id: string, rect: Rect, alt: string, rotation = 0): ComputedBlock => ({
  ...{ id, rect, rotation, alt },
  content: { kind: 'map', files: { pdf: null, svg: null }, background: '#dfe7ec' },
});

let measurer: Measurer;
function draughtsman(theme: PageTheme, body: number) {
  const freeze = async (text: Paragraph[], role: TextInput['role'], width: number) => [
    ...(await measurer.freeze({ text, role, width, theme, body })),
  ];
  const context = (width: number, height: number) => ({
    ...{ size: { width, height }, theme, body },
    measureText: measurer.measureText,
  });
  return {
    text: async (
      id: string,
      rect: Rect,
      role: TextInput['role'],
      text: Paragraph[],
    ): Promise<ComputedBlock> => ({
      ...{ id, rect, rotation: 0, alt: null },
      content: { kind: 'text', paragraphs: await freeze(text, role, rect.width) },
    }),
    chart: async (id: string, rect: Rect, kind: ChartKind, title: string, result: DataResult) => {
      const { width, height } = rect;
      const caption = await freeze([par('body', 'left', { text: title, bold: true })], 'body', width);
      const drawing = renderChart(kind, inputOf(result), context(width, height - 7));
      const content = {
        kind: 'drawing' as const,
        caption,
        drawing,
        drawingRect: at(0, 7, width, height - 7),
      };
      return {
        id,
        rect,
        rotation: 0,
        alt: describeChart(kind, inputOf(result)),
        content,
      } satisfies ComputedBlock;
    },
    kpi: (id: string, rect: Rect, label = 'Réparations', result = REPAIRS): ComputedBlock => ({
      ...{ id, rect, rotation: 0, alt: describeKpi(label, result) },
      content: {
        ...{ kind: 'drawing', caption: [], drawingRect: at(0, 0, rect.width, rect.height) },
        drawing: renderKpi(label, result, context(rect.width, rect.height)),
      },
    }),
  };
}
const documentOf = (
  format: ComputedDocument['pages'][0]['format'],
  blocks: ComputedBlock[],
  theme: PageTheme = DEFAULT_THEME,
): ComputedDocument =>
  computedDocumentSchema.parse({
    ...{ version: 2, title: 'Été (1) <à l’atelier> & co', language: 'fr', bleed: 0, theme, files: [] },
    pages: [{ title: 'Page 1', format, blocks }],
    metadata: {
      author: 'Zoé Exemple',
      date: '2025-01-15T10:20:30.000Z',
      revision: 1,
      sources: [],
      dataDate: null,
    },
  });

async function portrait() {
  const { text, chart, kpi } = draughtsman(DEFAULT_THEME, 10);
  return documentOf('a4-portrait', [
    await text('title', at(12, 10, 186, 16), 'title', [
      par('body', 'left', 'Réparations à l’atelier : +12,5 %'),
    ]),
    await text('subtitle', at(12, 20, 170, 8), 'subtitle', [
      par('body', 'left', 'Une année d’ateliers « sans rendez-vous »'),
    ]),
    shape('rule', at(12, 27, 186, 4), 'line', '#b4470f'),
    await text('text', at(12, 34, 87, 160), 'body', TEXT),
    kpi('kpi', at(111, 34, 87, 17)),
    kpi('kpi-2', at(111, 53, 42, 15), 'Ateliers', resultOf({ total: 1_204 })),
    kpi('kpi-3', at(156, 53, 42, 15), 'Bénévoles', resultOf({ total: 98 })),
    await chart('bars', at(111, 72, 87, 60), 'bar', 'Par zone, en 2024', resultOf()),
    await chart('line', at(12, 200, 87, 60), 'line', 'Par mois', MONTHS),
    await chart(
      'donut',
      at(111, 136, 87, 60),
      'donut',
      'Part de chaque zone',
      resultOf({ points: ZONES.slice(0, 4), total: 170 }),
    ),
    map('map', at(111, 200, 87, 60), 'Ateliers ouverts cette année'),
    await text('sources', at(12, 278, 186, 10), 'sources', [
      par('body', 'left', 'Sources : registre des ateliers, 2024 ; données inventées.'),
    ]),
    shape('turned', at(188, 12, 8, 8), 'rectangle', '#7a4fa3', 30),
    // Thinner than the point of a line. The first one is where a line cut by its block was lost.
    shape('thin-1', at(12, 274.5069, 186, 0.1), 'line', '#000000'),
    shape('thin-2', at(12, 269.17, 186, 0.2), 'line', '#000000'),
    shape('thin-3', at(105.11, 34, 0.1, 226), 'line', '#000000'),
  ]);
}
async function landscape() {
  const { text, chart, kpi } = draughtsman(DEFAULT_THEME, 12);
  return documentOf('a3-landscape', [
    await text('title', at(15, 12, 390, 20), 'title', [par('body', 'left', 'L’année de l’atelier')]),
    await text('left', at(15, 40, 120, 240), 'body', TEXT),
    await text('right', at(285, 40, 120, 240), 'body', TEXT),
    kpi('kpi', at(145, 40, 130, 40)),
    await chart('bars', at(145, 90, 130, 90), 'bar', 'Par zone, en 2024', PROTECTED),
    await chart('line', at(145, 190, 130, 90), 'line', 'Par mois', MONTHS),
  ]);
}
async function square() {
  const colors = { ...DEFAULT_THEME.colors, background: '#143d5c', text: '#ffffff', muted: '#d5dfe7' };
  const theme = { ...DEFAULT_THEME, colors };
  const { text } = draughtsman(theme, 24);
  const { width } = FORMATS.square;
  return documentOf(
    'square',
    [
      await text('title', at(15, 20, width - 30, 60), 'title', [par('body', 'left', 'L’été à l’atelier')]),
      await text('text', at(15, 90, width - 30, 150), 'body', [
        par('body', 'left', 'Douze ateliers ouverts, « sans rendez-vous », jusqu’à la fin de l’été.'),
      ]),
      shape('rule', at(15, 82, width - 30, 2), 'line', '#ffffff'),
    ],
    theme,
  );
}

// Two maps, one of them turned, with a block under one, and a shape and a text over it.
async function maps() {
  const { text } = draughtsman(DEFAULT_THEME, 10);
  return documentOf('a4-portrait', [
    await text('title', at(12, 10, 186, 16), 'title', [par('body', 'left', 'Deux cartes de l’atelier')]),
    shape('under', at(10, 85, 20, 15), 'rectangle', '#7a4fa3'),
    map('plain', at(20, 30, 90, 60), 'Ateliers du centre'),
    shape('over', at(33, 43, 30, 10), 'rectangle', '#ffd966'),
    await text('note', at(35, 45, 27, 6), 'body', [par('body', 'left', 'L’été, ici')]),
    map('turned', at(100, 150, 80, 110), 'Ateliers des quartiers', 30),
    await text('text', at(12, 110, 60, 80), 'body', TEXT.slice(1, 2)),
  ]);
}
// The heaviest page: what its maps weigh is up to the job.
const heavy = () =>
  documentOf('a3-landscape', [
    map('one', at(15, 15, 190, 267), 'Pièces livrées'),
    map('two', at(215, 15, 190, 267), 'Pièces posées'),
  ]);

// Three pages, as `composePages` puts them together. Not among the references, which the exports take one page of.
async function report(): Promise<ComputedDocument> {
  const { text, chart, kpi } = draughtsman(DEFAULT_THEME, 10);
  const titles = ['Le rapport de l’atelier', 'Les réparations', 'Notes et sources'];
  const pages = [
    [
      kpi('kpi', at(12, 40, 87, 17)),
      await text('summary', at(111, 40, 87, 60), 'summary', [
        ...SUMMARY_HEADING,
        ...summaryText(titles.map((title, i) => ({ title, page: i + 1 })).slice(1)),
      ]),
    ],
    [
      await chart('bars', at(12, 40, 87, 60), 'bar', 'Par zone, en 2024', resultOf()),
      await chart('line', at(111, 40, 87, 60), 'line', 'Par mois', MONTHS),
      map('map', at(12, 110, 186, 150), 'Ateliers ouverts cette année'),
    ],
    [await text('notes', at(12, 40, 186, 200), 'body', TEXT)],
  ];
  const drawn = await Promise.all(
    pages.map(async (blocks, i) => {
      const title = titles[i] as string;
      const folio = folioBlock({ pages: [] }, i + 1, pages.length);
      return {
        ...{ title, format: 'a4-portrait' as const },
        blocks: [
          await text(`title-${i}`, at(12, 12, 186, 16), 'title', [par('body', 'left', title)]),
          ...blocks,
          await text(folio.id, at(12, 289, 186, 5), folio.role, folio.text),
        ],
      };
    }),
  );
  return computedDocumentSchema.parse({ ...documentOf('a4-portrait', []), pages: drawn });
}

// Not an `await` of the module: with one, the build of the tests cuts the SDK of the maps in hundreds of files.
const start = async () => {
  await prepareCharts(['bar', 'line', 'donut']);
  measurer = await createMeasurer(document.body, null);
  const references = {
    ...{ a4: await portrait(), a3: await landscape(), square: await square(), maps: await maps() },
    heavy: heavy(),
  };
  Object.assign(window, {
    references,
    report: await report(),
    variedPages: (seed: number, count: number) => variedPages(seed, count, measurer),
  });
  return references;
};
export type References = Awaited<ReturnType<typeof start>>;
start();
