import type { Zoning } from '@mapstudio/core/schema';
import { DataError } from '../planner/plan.ts';
import { entitiesOf } from '../zoning/entities.ts';
import { type ComputeInput, compute, type Table } from './compute.ts';

/**
 * The rows first, in slices of the table of this rank, then what to do with them: a computation, whose tables are
 * empty, or the entities of a zoning.
 */
export type WorkerMessage = { table: number; rows: Table } | { input: ComputeInput } | { zoning: Zoning };

// Reading 40,000 entities at once would hold the page.
const SLICE_ENTITIES = 5000;
const received: Table[number][][] = [];

// Everything comes with the messages: this file and its imports never use the network, which a test checks.
globalThis.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
  try {
    if ('rows' in data) {
      received[data.table] ??= [];
      for (const row of data.rows) received[data.table]?.push(row);
      return;
    }
    if ('zoning' in data) {
      const entities = entitiesOf(data.zoning, received[0] ?? []);
      for (let from = 0; from < entities.length; from += SLICE_ENTITIES)
        postMessage({ entities: entities.slice(from, from + SLICE_ENTITIES) });
      postMessage({ result: null });
      return;
    }
    const tables = data.input.plan.queries.map((_, rank) => received[rank] ?? []);
    postMessage({ result: compute({ ...data.input, tables }) });
  } catch (error) {
    const { code, reason } = error instanceof DataError ? error : new DataError('unexpected');
    postMessage({ code, reason });
  }
};
