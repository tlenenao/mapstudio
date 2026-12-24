import { DataError } from '../planner/plan.ts';
import { type ComputeInput, compute, type Table } from './compute.ts';

/** The rows first, in slices of the table of this rank, then everything else, whose tables are empty. */
export type WorkerMessage = { table: number; rows: Table } | { input: ComputeInput };

const received: Table[number][][] = [];

// Everything comes with the messages: this file and its imports never use the network, which a test checks.
globalThis.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
  try {
    if ('rows' in data) {
      received[data.table] ??= [];
      for (const row of data.rows) received[data.table]?.push(row);
      return;
    }
    const tables = data.input.plan.queries.map((_, rank) => received[rank] ?? []);
    postMessage({ result: compute({ ...data.input, tables }) });
  } catch (error) {
    const { code, reason } = error instanceof DataError ? error : new DataError('unexpected');
    postMessage({ code, reason });
  }
};
