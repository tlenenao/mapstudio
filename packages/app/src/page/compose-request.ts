import {
  type ComposeRequest,
  type ComposeResponse,
  type ComputedDocument,
  frozenLayoutOf,
} from '@mapstudio/core';
import { type BlockData, isData } from '../data/bindings.ts';
import { typedOf } from '../data/typed.ts';
import { createMeasurer } from '../text/freeze.ts';
import { ranked } from '../theme.ts';
import type { About } from './auto-text.ts';
import { compose } from './compose.ts';

/** Composes a page as the editor does, without anything of the editor. The renderer adds the thumbnail. */
export async function composeRequest(request: ComposeRequest): Promise<Omit<ComposeResponse, 'thumbnail'>> {
  const { definition: asked, theme, timeZone, metadata, isList = false } = request;
  const { indicators, ...about } = request.about;
  const results = new Map(
    request.results.map(({ block, shapes, ...loaded }): [string, BlockData] => [
      block,
      { status: 'ready', loaded: { ...loaded, ...(shapes && { shapes }) } },
    ]),
  );
  // Those of its own tables are in the definition.
  for (const block of asked.pages.flatMap(({ blocks }) => blocks)) {
    const loaded = isData(block) ? typedOf(block, asked) : null;
    if (!loaded) continue;
    // The page of a list does not say that its lines were typed by someone.
    const { typed: _, ...result } = loaded.result;
    results.set(block.id, { status: 'ready', loaded: isList ? { ...loaded, result } : loaded });
  }
  const versions: About['versions'] = new Map(
    indicators.map(({ ref, ...indicator }) => [
      ref,
      { status: 'ready', indicator: { ...indicator, id: ref.split('@')[0] as string } },
    ]),
  );
  const host = document.body.appendChild(document.createElement('div'));
  // As that of the editor: measured there, never drawn.
  Object.assign(host.style, { position: 'absolute', visibility: 'hidden', contain: 'strict' });
  try {
    const composition = await compose(
      {
        ...{ definition: asked, theme, timeZone, metadata, isList },
        results: ranked(asked, results),
        about: { ...about, versions },
      },
      await createMeasurer(host, request.layout),
      null,
    );
    const { definition, pages, problems } = composition;
    const composed: ComputedDocument = composition.document;
    return {
      definition: { ...definition, pages: [...pages] },
      document: composed,
      layout: frozenLayoutOf(composed, definition),
      problems: problems.map(({ block, kind, detail }) => ({ block, kind, detail })),
    };
  } finally {
    host.remove();
  }
}
