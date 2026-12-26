import {
  type ComposeRequest,
  checkPage,
  computedDocumentSchema,
  exportOutputSchema,
  parseDefinition,
  SKINS,
  templateIn,
  themeOf,
} from '@mapstudio/core';
import { createRoot } from 'react-dom/client';
import { typedOf } from '../../src/data/typed.ts';
import { EXAMPLES } from '../../src/examples/index.ts';
import { preflight } from '../../src/export/preflight.ts';
import { compose } from '../../src/page/compose.ts';
import { PageView } from '../../src/page/PageView.tsx';
import { createMeasurer } from '../../src/text/freeze.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

const root = document.getElementById('root');
const host = document.body.appendChild(document.createElement('div'));
const example = EXAMPLES.find(({ id }) => id === new URLSearchParams(location.search).get('id'));
if (!root || !example) throw new Error('No #root element, or no such example');
// Not an `await` of the module: with one, the build of the tests cuts the SDK of the maps in hundreds of files.
const start = async () => {
  const definition = parseDefinition(await example.load());
  const theme = themeOf(definition.parameters.theme, SKINS);
  if (!theme) throw new Error('No such theme');
  const loaded = new Map(
    definition.pages.flatMap(({ blocks }) =>
      blocks.flatMap((block) => {
        const own = 'data' in block ? typedOf(block, definition) : null;
        return own ? [[block.id, own] as const] : [];
      }),
    ),
  );
  const metadata = { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 };
  const composition = await compose(
    {
      ...{ definition, theme, metadata, timeZone: 'UTC' },
      results: new Map([...loaded].map(([id, own]) => [id, { status: 'ready', loaded: own }])),
    },
    await createMeasurer(host, null),
    null,
  );
  const document_ = computedDocumentSchema.parse(composition.document);
  const { layouts, problems } = composition;
  const template = templateIn(definition);
  if (!template) throw new Error('No such template');
  // What the service would send to have the same page.
  const request: ComposeRequest = {
    ...{ definition, theme, metadata, timeZone: 'UTC', layout: null },
    // The tables are in the definition.
    results: [],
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
    findings: layouts.flatMap((layout, page) =>
      checkPage({
        ...{ definition, document: document_, layout, page, template, images: new Map() },
        results: new Map([...loaded].map(([id, { result }]) => [id, result])),
      }),
    ),
    // The sentences that take the place of a drawing.
    drawn: document_.pages
      .flatMap(({ blocks }) => blocks)
      .flatMap(({ id, content }) =>
        content.kind === 'drawing' ? [`${id} ${JSON.stringify(content.drawing)}`] : [],
      ),
  };
  Object.assign(window, { found });
  createRoot(root).render(
    document_.pages.map((page) => (
      <PageView key={page.title} page={page} document={document_} edges="trim" />
    )),
  );
  return found;
};
export type Found = Awaited<ReturnType<typeof start>>;
start();
