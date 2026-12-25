import {
  type Block,
  type ComposeRequest,
  checkPage,
  computedDocumentSchema,
  type DataResult,
  dataResultSchema,
  exportOutputSchema,
  GRID_TEMPLATE,
  pageOf,
  parseDefinition,
  SKINS,
  type TypedTable,
  themeOf,
} from '@mapstudio/core';
import { createRoot } from 'react-dom/client';
import { EXAMPLES } from '../../src/examples/index.ts';
import { preflight } from '../../src/export/preflight.ts';
import { compose } from '../../src/page/compose.ts';
import { PageView } from '../../src/page/PageView.tsx';
import { createMeasurer } from '../../src/text/freeze.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

// ponytail: stands for the conversion of a typed table until the application has its own. Then delete it and call that.
function resultOf(block: Block, tables: readonly TypedTable[]): DataResult | null {
  if ((block.type !== 'kpi' && block.type !== 'chart') || block.data.from !== 'table') return null;
  const { table: id, label, value, previous } = block.data;
  const table = tables.find((one) => one.id === id);
  if (!table) throw new Error(`No table ${id}`);
  const cell = (row: TypedTable['rows'][number], column: number) => row[column] as number | null;
  const points = table.rows.map((row, i) => ({
    key: `rang-${i + 1}`,
    label: String(row[label]),
    value: cell(row, value),
    ...(previous === null ? {} : { previous: cell(row, previous) }),
  }));
  const numbers = points.flatMap((point) => [
    point.value ?? 0,
    'previous' in point ? (point.previous ?? 0) : 0,
  ]);
  // Only the parts of a whole are added up; a single row is its own total.
  const isWhole = points.length === 1 || (block.type === 'chart' && ['donut', 'waffle'].includes(block.kind));
  const sum = (values: (number | null | undefined)[]) =>
    isWhole ? values.reduce<number>((total, one) => total + (one ?? 0), 0) : null;
  const day = `${table.date}T12:00:00.000Z`;
  return dataResultSchema.parse({
    ...{ indicator: 'typed@1', name: table.name, unit: '', typed: true },
    decimals: numbers.every(Number.isInteger) ? 0 : 1,
    ...{ additivity: isWhole ? 'sum' : 'none', direction: 'neutral', period: null },
    grouping:
      points.length === 1
        ? { kind: 'none' }
        : { kind: 'dimension', dimension: 'label', name: table.columns[label]?.name },
    compare: previous === null ? 'none' : 'previous-period',
    points,
    total: sum(points.map((point) => point.value)),
    ...(previous === null ? {} : { previousTotal: sum(points.map((point) => point.previous)) }),
    source: { label: table.source, updatedAt: day, queriedAt: day },
  });
}

const root = document.getElementById('root');
const host = document.body.appendChild(document.createElement('div'));
const example = EXAMPLES.find(({ id }) => id === new URLSearchParams(location.search).get('id'));
if (!root || !example) throw new Error('No #root element, or no such example');
const definition = parseDefinition(await example.load());
const theme = themeOf(definition.parameters.theme, SKINS);
if (!theme) throw new Error('No such theme');
const results = new Map(
  pageOf(definition).blocks.flatMap((block) => {
    const result = resultOf(block, definition.tables);
    return result ? [[block.id, result] as const] : [];
  }),
);
const metadata = { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 };
const composition = await compose(
  {
    ...{ definition, theme, metadata, timeZone: 'UTC' },
    results: new Map(
      [...results].map(([id, result]) => [
        id,
        { status: 'ready', loaded: { result, others: [], reference: null } },
      ]),
    ),
  },
  await createMeasurer(host, null),
  null,
);
const document_ = computedDocumentSchema.parse(composition.document);
const { layout, problems } = composition;
// What the service would send to have the same page.
const request: ComposeRequest = {
  ...{ definition, theme, metadata, timeZone: 'UTC', layout: null },
  results: [...results].map(([block, result]) => ({
    ...{ block, result, others: [], reference: null, shapes: null },
  })),
  about: { indicators: [], subjects: [], entityName: null, licences: [], defaultLicence: null },
};
const found = {
  problems,
  ...{ request, document: document_ },
  // Whatever the file asked for.
  exports: exportOutputSchema.options.flatMap((output) => {
    const { blocking, warnings } = preflight(composition, output);
    return [...blocking, ...warnings].map((problem) => ({ output, ...problem }));
  }),
  findings: checkPage({
    ...{ definition, document: document_, layout, results },
    ...{ template: GRID_TEMPLATE, images: new Map() },
  }),
  // The sentences that take the place of a drawing.
  drawn: document_.pages[0]?.blocks.flatMap(({ id, content }) =>
    content.kind === 'drawing' ? [`${id} ${JSON.stringify(content.drawing)}`] : [],
  ),
};
Object.assign(window, { found });
export type Found = typeof found;
const [page] = document_.pages;
if (!page) throw new Error('No page');
createRoot(root).render(<PageView page={page} document={document_} edges="trim" />);
