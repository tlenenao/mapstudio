import { readFile } from '../../src/import/read.ts';

const kit = { readFile };
export type Kit = typeof kit;
Object.assign(window, { kit });
