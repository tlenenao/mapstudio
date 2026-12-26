import {
  type Definition,
  type DefinitionRecord,
  type EditionResults,
  formatRange,
  type Indicator,
  type JsonPatch,
  type Period,
  type Refresh,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import type { DataClient, Dated } from '@mapstudio/data';
import { type BlockData, isData } from '../data/bindings.ts';
import { type ApiClient, ApiFailure, mayBeCreated } from '../persistence/api.ts';

export type Every = Refresh['every'] | null;

/** All or a part of its data did not come: a second column, for example. */
export const isBroken = (data: BlockData): boolean =>
  data.status === 'error' || (data.status === 'ready' && !!data.failed?.length);

/** Of a draft whose data are asked for. `failed`: one of them at least did not come, and the others did. */
export function statusOf(results: ReadonlyMap<string, BlockData>): 'computing' | 'ready' | 'failed' {
  const all = [...results.values()];
  if (all.some(({ status }) => status === 'loading')) return 'computing';
  return all.some(isBroken) ? 'failed' : 'ready';
}

/** What an edition keeps of the data: the figures of each block, already masked. */
export function figuresOf(definition: Definition, results: ReadonlyMap<string, BlockData>): EditionResults {
  return definition.pages
    .flatMap(({ blocks }) => blocks)
    .flatMap((block) => {
      const data = isData(block) ? results.get(block.id) : undefined;
      if (data?.status !== 'ready') return [];
      const { result, others, reference } = data.loaded;
      const kept = { ...(others?.length && { others: [...others] }), ...(reference && { reference }) };
      return [{ block: block.id, result, ...kept }];
    });
}

/** Every layer that gives a figure of the page. */
export const layersOf = (indicators: readonly Indicator[]): Dated[] =>
  indicators.flatMap(({ source, date, references }) => [
    { source, date },
    ...references.flatMap((one) => (one.source ? [{ source: one.source, date }] : [])),
  ]);

// The clock of the service of the layer is not that of the browser which asked.
const CLOCKS_MS = 5 * 60_000;
/** True only when each layer says that nothing was written in it since the figures of the edition were asked for. */
export async function isUntouched(
  layers: readonly Dated[],
  before: EditionResults,
  fingerprint: (layer: Dated) => ReturnType<DataClient['fingerprint']>,
): Promise<boolean> {
  const asked = before
    .filter(({ result }) => !result.typed)
    .map(({ result }) => Date.parse(result.source.queriedAt));
  if (layers.length === 0 || asked.length === 0) return false;
  const since = Math.min(...asked) - CLOCKS_MS;
  const prints = await Promise.all(layers.map(fingerprint));
  // Without the date of its last change, a layer only counts its rows: they may be others.
  return prints.every((print) => {
    const [, edited] = /^edited (\d+)$/.exec(print) ?? [];
    return edited !== undefined && Number(edited) < since;
  });
}

const DAY = { day: 'numeric', month: 'long', year: 'numeric' } as const;
const MAX_NAME = 120;
/** The period of the figures and the day: « Année 2025, au 15 janvier 2026 ». */
export function nameFor(figures: EditionResults, now: Date, timeZone: string): string {
  const day = now.toLocaleDateString('fr-FR', { ...DAY, timeZone }).replace(/^1 /, '1er ');
  const period = figures.find(({ result }) => result.period)?.result.period;
  if (!period) return `Au ${day}`;
  const range = formatRange(period);
  return `${range.charAt(0).toUpperCase()}${range.slice(1)}, au ${day}`.slice(0, MAX_NAME);
}

export type Setting =
  { path: '/refresh/every'; value: Every } | { path: '/parameters/period'; value: Period };
/**
 * One setting of an infographic, written outside its editor. Rejects with `locked` before anything is written when it is
 * open elsewhere. When the answer is lost, reads what the service holds.
 */
export async function setIn(
  api: Pick<ApiClient, 'lock' | 'unlock' | 'read' | 'change'>,
  id: string,
  label: string,
  { path, value }: Setting,
): Promise<DefinitionRecord> {
  const { holder } = await api.lock(id);
  if (holder !== 'you') throw new ApiFailure('locked');
  try {
    const { revision } = await api.read(id);
    const patches: JsonPatch[] = [{ op: 'replace', path, value }];
    const change = { changeId: crypto.randomUUID(), baseRevision: revision, label, patches, layout: null };
    const send = () => api.change(id, { ...change, schemaVersion: SCHEMA_VERSION, assistant: false });
    // The same change has the same answer: sent twice, it is written once.
    await send().catch((error) => {
      if (mayBeCreated(error)) return send();
      throw error;
    });
    return await api.read(id);
  } finally {
    // It ends by itself after a while.
    await api.unlock(id).catch(() => {});
  }
}
